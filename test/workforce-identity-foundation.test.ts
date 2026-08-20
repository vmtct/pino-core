import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { NotionStaffImporter } from "../src/modules/workforce/application/notion-staff-import";
import { WorkforceStaffMemberAccessProofProvider } from "../src/modules/workforce/application/staff-member-access-proof-provider";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { createRequestContext } from "../src/app/request-context";
import { StaffMemberLinkProvisioningService } from "../src/app/staff-member-link-provisioning";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { authorizeTeamSurfaceWithWorkforceProof } from "../src/transport/http/routes/team-access";
import { staffDocumentObjectKey } from "../src/modules/workforce/application/private-staff-document-storage";

const db = env.DB;

describe("Workforce Identity Foundation", () => {
  it("builds private staff document keys only from canonical identities", () => {
    const staffId = createCanonicalId<"staff_member">();
    const documentId = createCanonicalId<"staff_document">();
    expect(staffDocumentObjectKey(staffId, documentId, "front", "JPG"))
      .toBe(`staff/${staffId}/government-id/${documentId}-front.jpg`);
    expect(() => staffDocumentObjectKey("not-a-staff-id", documentId, "front", "jpg")).toThrow("Invalid canonical document identity");
  });
  it("imports exact Notion identity fields with new UUIDv7 IDs and is idempotent", async () => {
    const importer = new NotionStaffImporter(db);
    const source = [{ pageId: "notion-staff-active-1", name: "Nguyen An", employmentStatus: "Active" }];
    const plan = await importer.plan("staff-db-test", source);
    expect(plan.items[0]?.canonicalId).toMatch(/^[0-9a-f-]{36}$/);
    expect(plan.items[0]?.canonicalId[14]).toBe("7");
    await expect(importer.apply(plan)).resolves.toEqual({ created: 1, unchanged: 0 });
    const retry = await importer.plan("staff-db-test", source);
    expect(retry.items[0]).toMatchObject({ action: "unchanged", canonicalId: plan.items[0]?.canonicalId });
    await expect(importer.apply(retry)).resolves.toEqual({ created: 0, unchanged: 1 });
  });

  it("returns stable active, inactive and not-found outcomes", async () => {
    const importer = new NotionStaffImporter(db);
    const plan = await importer.plan("staff-db-lifecycle", [
      { pageId: "active", name: "Active Staff", employmentStatus: "Active" },
      { pageId: "inactive", name: "Inactive Staff", employmentStatus: "Inactive" },
    ]);
    await importer.apply(plan);
    const service = new StaffMemberService(db);
    await expect(service.getAccessProof(plan.items[0]!.canonicalId)).resolves.toMatchObject({ active: true });
    await expect(service.getAccessProof(plan.items[1]!.canonicalId)).resolves.toMatchObject({ active: false });
    await expect(service.requireStatus(plan.items[1]!.canonicalId, "active")).rejects.toMatchObject({ code: "WORKFORCE_STAFF_MEMBER_INACTIVE" });
    await expect(service.getAccessProof(createCanonicalId<"staff_member">())).rejects.toMatchObject({ code: "WORKFORCE_STAFF_MEMBER_NOT_FOUND" });
  });

  it("fails closed for ambiguous, conflicting and unsupported source records", async () => {
    const importer = new NotionStaffImporter(db);
    await expect(importer.plan("staff-db-ambiguous", [
      { pageId: "duplicate", name: "A", employmentStatus: "Active" },
      { pageId: "duplicate", name: "B", employmentStatus: "Active" },
    ])).rejects.toThrow("NOTION_STAFF_SOURCE_AMBIGUOUS");
    await expect(importer.plan("staff-db-unknown-status", [{ pageId: "x", name: "X", employmentStatus: "On leave" }])).rejects.toThrow("NOTION_STAFF_STATUS_UNSUPPORTED");
    const plan = await importer.plan("staff-db-conflict", [{ pageId: "same", name: "Original", employmentStatus: "Active" }]);
    await importer.apply(plan);
    await expect(importer.plan("staff-db-conflict", [{ pageId: "same", name: "Similar but not proof", employmentStatus: "Active" }])).rejects.toThrow("NOTION_STAFF_MAPPING_CONFLICT");
  });

  it("does not infer User links from equal or similar labels", async () => {
    const importer = new NotionStaffImporter(db);
    const plan = await importer.plan("staff-db-no-similarity", [{ pageId: "same-name", name: "Same Person", employmentStatus: "Active" }]);
    await importer.apply(plan);
    const row = await db.prepare(`SELECT count(*) count FROM access_users WHERE staff_member_id=?`).bind(plan.items[0]!.canonicalId).first<{ count: number }>();
    expect(row?.count).toBe(0);
  });

  it("supplies authoritative proof without Access-to-Workforce persistence coupling", async () => {
    const importer = new NotionStaffImporter(db);
    const plan = await importer.plan("staff-db-provider", [{ pageId: "provider", name: "Provider Staff", employmentStatus: "Active" }]);
    await importer.apply(plan);
    const provider = new WorkforceStaffMemberAccessProofProvider(db);
    await expect(provider.getProof(plan.items[0]!.canonicalId)).resolves.toEqual({ staffMemberId: plan.items[0]!.canonicalId, active: true });
    await expect(provider.getProof(createCanonicalId<"staff_member">())).resolves.toBeNull();
  });

  it("propagates proof-provider infrastructure failures", async () => {
    const broken = { prepare() { throw new Error("database unavailable"); } } as unknown as D1Database;
    const provider = new WorkforceStaffMemberAccessProofProvider(broken);
    await expect(provider.getProof(createCanonicalId<"staff_member">())).rejects.toThrow("database unavailable");
  });

  it("provisions explicit links from authoritative proof and enforces the real TOS composition path", async () => {
    const ctx = createRequestContext("development");
    const bootstrap = await ensureFounderBootstrap(db, ctx, "workforce-founder@pino.invalid");
    await ensurePermissionRegistry(db, ctx);
    const access = new AccessService(db);
    const founder: AccessPrincipal = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "cloudflare_access", externalSubject: "founder", email: bootstrap.normalizedEmail };
    const userId = createCanonicalId<"access_user">();
    const now = new Date().toISOString();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, now, now).run();
    const importer = new NotionStaffImporter(db);
    const plan = await importer.plan("staff-db-composition", [
      { pageId: "linked-active", name: "Linked Active", employmentStatus: "Active" },
      { pageId: "unlinked-active", name: "Unlinked Active", employmentStatus: "Active" },
      { pageId: "linked-inactive", name: "Linked Inactive", employmentStatus: "Inactive" },
    ]);
    await importer.apply(plan);
    const roleId = await access.createRole(ctx, founder, { roleKey: `tos-composition-${userId.slice(-8)}`, displayName: "TOS composition", permissionKeys: ["workforce.availability.submit"] });
    await access.assignRole(ctx, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
    const linker = new StaffMemberLinkProvisioningService(db);
    await expect(linker.link(ctx, founder, userId, createCanonicalId<"staff_member">())).rejects.toMatchObject({ code: "WORKFORCE_STAFF_MEMBER_NOT_FOUND" });
    await linker.link(ctx, founder, userId, plan.items[0]!.canonicalId);
    await expect(linker.link(ctx, founder, userId, plan.items[1]!.canonicalId)).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    const linked: AccessPrincipal = { userId, staffMemberId: plan.items[0]!.canonicalId, externalProvider: "cloudflare_access", externalSubject: "staff", email: "staff@pino.invalid" };
    await expect(authorizeTeamSurfaceWithWorkforceProof(access, db, linked, "TOS", {})).resolves.toMatchObject({ active: true });
    await expect(authorizeTeamSurfaceWithWorkforceProof(access, db, founder, "TOS", {})).rejects.toMatchObject({ details: { reason: "TOS_STAFF_REQUIRED" } });
    await linker.link(ctx, founder, founder.userId, plan.items[1]!.canonicalId);
    const linkedFounder = { ...founder, staffMemberId: plan.items[1]!.canonicalId };
    await expect(authorizeTeamSurfaceWithWorkforceProof(access, db, linkedFounder, "TOS", {})).resolves.toMatchObject({ active: true });
    await expect(authorizeTeamSurfaceWithWorkforceProof(access, db, linkedFounder, "BO", {})).resolves.toBeNull();
    await expect(authorizeTeamSurfaceWithWorkforceProof(access, db, { ...linkedFounder, staffMemberId: createCanonicalId<"staff_member">() }, "BO", {})).resolves.toBeNull();
    const inactive = { ...linked, staffMemberId: plan.items[2]!.canonicalId };
    await expect(authorizeTeamSurfaceWithWorkforceProof(access, db, inactive, "TOS", {})).rejects.toMatchObject({ details: { reason: "TOS_STAFF_INACTIVE" } });
    const audit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='ACCESS_USER_STAFF_MEMBER_LINKED' AND subject_id=?`).bind(userId).first<{ count: number }>();
    expect(audit?.count).toBe(1);
  });
});
