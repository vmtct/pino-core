import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AcquisitionLeadService } from "../src/modules/acquisition/application/acquisition-lead-service";
import { PancakeExternalIdentityService } from "../src/modules/acquisition/application/pancake-external-identity-service";

const db = env.DB;

describe("PLT-LEAD Pancake-first external identity foundation", () => {
  it("resolves one canonical identity by Pancake page/customer/channel and accumulates media", async () => {
    const service = new PancakeExternalIdentityService(db);
    const first = await service.resolve({ providerPageId: "page-a", customerId: "customer-a", channel: "zalo", phone: "+84 901 234 567" });
    const second = await service.resolve({ providerPageId: "page-a", customerId: "customer-a", channel: "ZALO", email: "Parent@Example.COM" });

    expect(second.id).toBe(first.id);
    expect(second.channel).toBe("ZALO");
    expect(second.media).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "PHONE", normalizedValue: "0901234567" }),
      expect.objectContaining({ kind: "EMAIL", normalizedValue: "parent@example.com" }),
    ]));
    expect(await count("acquisition_external_identities")).toBeGreaterThanOrEqual(1);
  });

  it("never deduplicates distinct Pancake identities by phone medium", async () => {
    const service = new PancakeExternalIdentityService(db);
    const phone = `09${Math.floor(Math.random() * 100_000_000).toString().padStart(8, "0")}`;
    const left = await service.resolve({ providerPageId: `page-${crypto.randomUUID()}`, customerId: `customer-${crypto.randomUUID()}`, channel: "ZALO", phone });
    const right = await service.resolve({ providerPageId: `page-${crypto.randomUUID()}`, customerId: `customer-${crypto.randomUUID()}`, channel: "ZALO", phone });

    expect(right.id).not.toBe(left.id);
    const matches = await service.findByContactMedium("PHONE", phone);
    expect(new Set(matches.map((item) => item.id))).toEqual(new Set([left.id, right.id]));
  });

  it("normalizes phone/email as bounded reverse-lookup media rather than identity keys", async () => {
    const service = new PancakeExternalIdentityService(db);
    const customerId = `customer-${crypto.randomUUID()}`;
    const identity = await service.resolve({ providerPageId: "page-media", customerId, channel: "facebook", phone: "+84 912 345 678", email: "  FAMILY@Example.com " });

    const byPhone = await service.findByContactMedium("PHONE", "0912345678", 5);
    const byEmail = await service.findByContactMedium("EMAIL", "family@example.com", 5);
    expect(byPhone.some((item) => item.id === identity.id)).toBe(true);
    expect(byEmail.some((item) => item.id === identity.id)).toBe(true);
    expect(identity.channel).toBe("FACEBOOK");
  });

  it("binds one external identity idempotently to one Lead and rejects rebinding", async () => {
    const service = new PancakeExternalIdentityService(db);
    const identity = await service.resolve({ providerPageId: "page-bind", customerId: `customer-${crypto.randomUUID()}`, channel: "ZALO" });
    const firstLead = await createLead();
    const secondLead = await createLead();

    const context = createRequestContext("development");
    const [left, right] = await Promise.all([
      service.bindLead(context, identity.id, firstLead),
      service.bindLead(context, identity.id, firstLead),
    ]);
    expect(left.leadId).toBe(firstLead);
    expect(right.leadId).toBe(firstLead);
    await expect(service.bindLead(context, identity.id, secondLead)).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    expect(await countWhere("acquisition_external_identity_leads", "external_identity_id", identity.id)).toBe(1);
    const audits = (await db.prepare("SELECT payload_json FROM audit_events WHERE action='ACQUISITION_EXTERNAL_IDENTITY_LINKED' AND subject_id=?").bind(identity.id).all<{ payload_json: string }>()).results;
    expect(audits).toHaveLength(1);
    expect(JSON.parse(audits[0]!.payload_json)).toEqual({ leadId: firstLead });
    expect(audits[0]!.payload_json).not.toContain("page-bind");
  });

  it("allows one Lead to carry multiple Pancake identities across channels", async () => {
    const service = new PancakeExternalIdentityService(db);
    const leadId = await createLead();
    const zalo = await service.resolve({ providerPageId: "page-house", customerId: `z-${crypto.randomUUID()}`, channel: "ZALO" });
    const facebook = await service.resolve({ providerPageId: "page-house", customerId: `fb-${crypto.randomUUID()}`, channel: "FACEBOOK" });

    const context = createRequestContext("development");
    await service.bindLead(context, zalo.id, leadId);
    await service.bindLead(context, facebook.id, leadId);
    expect((await service.get(zalo.id)).leadId).toBe(leadId);
    expect((await service.get(facebook.id)).leadId).toBe(leadId);
    expect(await countWhere("acquisition_external_identity_leads", "lead_id", leadId)).toBe(2);
  });

  it("keeps conversation and Parent/Student ownership out of this foundation schema", async () => {
    const identityColumns = (await db.prepare("PRAGMA table_info(acquisition_external_identities)").all<{ name: string }>()).results.map((row) => row.name);
    const linkForeignKeys = (await db.prepare("PRAGMA foreign_key_list(acquisition_external_identity_leads)").all<{ table: string }>()).results.map((row) => row.table);

    expect(identityColumns).not.toContain("conversation_id");
    expect(identityColumns).not.toContain("parent_user_id");
    expect(identityColumns).not.toContain("student_profile_id");
    expect(new Set(linkForeignKeys)).toEqual(new Set(["acquisition_external_identities", "acquisition_leads"]));
  });
});

async function createLead() {
  const service = new AcquisitionLeadService(db);
  const result = await service.submit(createRequestContext("development"), {
    idempotencyKeyHash: hex64(),
    requestFingerprint: hex64(),
    phone: `09${Math.floor(Math.random() * 100_000_000).toString().padStart(8, "0")}`,
    sourceBrand: "PINO_HOUSE",
    sourceSurface: "PINO_HOUSE_WEB",
    intentKind: "GENERAL_INQUIRY",
  });
  return result.leadId;
}

function hex64(): string {
  return crypto.randomUUID().replaceAll("-", "").repeat(2);
}

async function count(table: string): Promise<number> {
  const row = await db.prepare(`SELECT count(*) total FROM ${table}`).first<{ total: number }>();
  return Number(row?.total ?? 0);
}

async function countWhere(table: string, column: string, value: string): Promise<number> {
  const row = await db.prepare(`SELECT count(*) total FROM ${table} WHERE ${column}=?`).bind(value).first<{ total: number }>();
  return Number(row?.total ?? 0);
}
