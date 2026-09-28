import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PancakeCustomerJourneyBridge } from "../src/app/pancake-customer-journey-bridge";
import { AcquisitionLeadService } from "../src/modules/acquisition/application/acquisition-lead-service";
import { PancakeExternalIdentityService } from "../src/modules/acquisition/application/pancake-external-identity-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;

describe("PLT-LEAD Pancake conversation binding + deep-link projection", () => {
  it("binds conversations idempotently, permits multiples, and never stores guessed or credential-bearing URLs", async () => {
    const external = new PancakeExternalIdentityService(db);
    const context = createRequestContext("development");
    const identity = await external.resolve({ pageId: `page-${crypto.randomUUID()}`, customerId: `customer-${crypto.randomUUID()}`, channel: "ZALO" });
    const url = "https://pancake.vn/pzl_house/conversations/conv-a";

    const [left, right] = await Promise.all([
      external.bindConversation(context, identity.id, { conversationId: "conv-a", webUrl: url }),
      external.bindConversation(context, identity.id, { conversationId: "conv-a", webUrl: url }),
    ]);
    expect(left.conversations).toHaveLength(1);
    expect(right.conversations).toHaveLength(1);
    expect(left.conversations[0]).toMatchObject({ conversationId: "conv-a", webUrl: url });
    await external.bindConversation(context, identity.id, { conversationId: "conv-b" });
    expect((await external.get(identity.id)).conversations.map((item) => item.conversationId).sort()).toEqual(["conv-a", "conv-b"]);
    expect(await countWhere("acquisition_external_identity_conversations", "external_identity_id", identity.id)).toBe(2);
    expect(await auditCount("ACQUISITION_EXTERNAL_CONVERSATION_LINKED", identity.id)).toBe(2);

    await expect(external.bindConversation(context, identity.id, { conversationId: "conv-x", webUrl: "http://pancake.vn/conversations/x" })).rejects.toMatchObject({ httpStatus: 400 });
    await expect(external.bindConversation(context, identity.id, { conversationId: "conv-x", webUrl: "https://evil.example/conversations/x" })).rejects.toMatchObject({ httpStatus: 400 });
    await expect(external.bindConversation(context, identity.id, { conversationId: "conv-x", webUrl: "https://pages.fm/conversations/x?page_access_token=secret" })).rejects.toMatchObject({ httpStatus: 400 });
  });

  it("binds one active Parent explicitly and projects conversations to Lead and Guardian Parent only", async () => {
    const external = new PancakeExternalIdentityService(db);
    const bridge = new PancakeCustomerJourneyBridge(db);
    const context = createRequestContext("development");
    const identity = await external.resolve({ pageId: `page-${crypto.randomUUID()}`, customerId: `customer-${crypto.randomUUID()}`, channel: "FACEBOOK" });
    const leadId = await createLead();
    await external.bindLead(context, identity.id, leadId);
    await external.bindConversation(context, identity.id, { conversationId: "conv-parent", webUrl: "https://pages.fm/inbox/conv-parent" });
    const parentId = createCanonicalId<"parent_user">();
    const otherParentId = createCanonicalId<"parent_user">();
    const at = new Date().toISOString();
    await db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)").bind(parentId,"Parent A",at,at).run();
    await db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)").bind(otherParentId,"Parent B",at,at).run();

    const [a, b] = await Promise.all([bridge.bindParent(context, identity.id, parentId), bridge.bindParent(context, identity.id, parentId)]);
    expect(a.parentUserId).toBe(parentId);
    expect(b.parentUserId).toBe(parentId);
    expect(await countWhere("acquisition_external_identity_parents", "external_identity_id", identity.id)).toBe(1);
    expect(await auditCount("ACQUISITION_EXTERNAL_IDENTITY_PARENT_LINKED", identity.id)).toBe(1);
    await expect(bridge.bindParent(context, identity.id, otherParentId)).rejects.toMatchObject({ httpStatus: 409 });

    const intent = await bridge.decorateIntent({ leadId, marker: "lead" });
    expect(intent.pancakeConversations).toEqual([expect.objectContaining({ conversationId: "conv-parent", webUrl: "https://pages.fm/inbox/conv-parent" })]);
    expect(intent.pancakeConversations[0]).not.toHaveProperty("pageId");
    expect(intent.pancakeConversations[0]).not.toHaveProperty("customerId");
    const lifecycle = await bridge.decorateLearnerLifecycle({ guardians: [{ relationshipId: "g", parent: { id: parentId, displayName: "Parent A", status: "ACTIVE" } }] });
    expect((lifecycle.guardians[0]!.parent as { pancakeConversations?: unknown[] }).pancakeConversations).toEqual([expect.objectContaining({ conversationId: "conv-parent" })]);
    const unrelated = await bridge.decorateLearnerLifecycle({ guardians: [{ relationshipId: "g2", parent: { id: otherParentId, displayName: "Parent B", status: "ACTIVE" } }] });
    expect((unrelated.guardians[0]!.parent as { pancakeConversations?: unknown[] }).pancakeConversations).toEqual([]);
    const archivedParent = await bridge.decorateLearnerLifecycle({ guardians: [{ relationshipId: "g3", parent: { id: parentId, displayName: "Parent A", status: "ARCHIVED" } }] });
    expect((archivedParent.guardians[0]!.parent as { pancakeConversations?: unknown[] }).pancakeConversations).toEqual([]);
    await db.prepare("UPDATE acquisition_external_identity_conversations SET web_url='https://evil.example/hijack' WHERE external_identity_id=? AND provider_conversation_id='conv-parent'").bind(identity.id).run();
    const corrupted = await bridge.decorateIntent({ leadId });
    expect(corrupted.pancakeConversations[0]!.webUrl).toBeNull();
    const studentColumns = (await db.prepare("PRAGMA table_info(student_profiles)").all<{ name: string }>()).results.map((row) => row.name);
    expect(studentColumns.some((name) => /pancake|conversation/i.test(name))).toBe(false);
  });
});

async function createLead() {
  const service = new AcquisitionLeadService(db);
  const result = await service.submit(createRequestContext("development"), {
    idempotencyKeyHash: hex64(), requestFingerprint: hex64(), phone: `09${Math.floor(Math.random() * 100_000_000).toString().padStart(8, "0")}`,
    sourceBrand: "PINO_HOUSE", sourceSurface: "PINO_HOUSE_WEB", intentKind: "GENERAL_INQUIRY",
  });
  return result.leadId;
}
function hex64(){return crypto.randomUUID().replaceAll("-", "").repeat(2);}
async function countWhere(table:string,column:string,value:string){const row=await db.prepare(`SELECT count(*) total FROM ${table} WHERE ${column}=?`).bind(value).first<{total:number}>();return Number(row?.total??0);}
async function auditCount(action:string,subjectId:string){const row=await db.prepare("SELECT count(*) total FROM audit_events WHERE action=? AND subject_id=?").bind(action,subjectId).first<{total:number}>();return Number(row?.total??0);}
