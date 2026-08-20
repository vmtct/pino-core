import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { NotionStaffImporter, type NotionStaffSourceRecord } from "../src/modules/workforce/application/notion-staff-import";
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
import { StaffRecordsService } from "../src/modules/workforce/application/staff-records-service";
import { executeWorkforceStaffPrivateRequest } from "../src/transport/private/workforce-staff-transport";
import { R2PrivateStaffDocumentStorage } from "../src/modules/workforce/infrastructure/r2/r2-private-staff-document-storage";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";

const db = env.DB;

function staff(pageId: string, name: string, employmentStatus: string, overrides: Partial<NotionStaffSourceRecord> = {}): NotionStaffSourceRecord {
  return {
    pageId, name, employmentStatus, userId: `user-${pageId}`, email: "", mobile: "", department: "",
    functions: [], programs: [], appAccess: "Staff", companionAccess: false, dateOfBirth: "", gender: "",
    governmentId: "", governmentIdIssueDate: "", governmentIdIssuePlace: "", legalAddress: "", documents: [],
    employmentType: "", startDate: "", role: "", ...overrides,
  };
}

describe("Workforce Identity Foundation", () => {
  it("keeps new staff self-service permissions TOS-only and self-targeted", () => {
    for (const key of ["staff.schedule.view_self", "staff.profile.view_self", "staff.profile.update_self", "staff.timekeeping.view_self", "staff.timekeeping.record_self"]) {
      expect(getPermissionDefinition(key)).toMatchObject({ surfaceApplicability: "TOS", contextualPolicy: "SELF_STAFF_ONLY" });
    }
  });
  it("builds private staff document keys only from canonical identities", () => {
    const staffId = createCanonicalId<"staff_member">();
    const documentId = createCanonicalId<"staff_document">();
    expect(staffDocumentObjectKey(staffId, documentId, "front", "JPG"))
      .toBe(`staff/${staffId}/government-id/${documentId}-front.jpg`);
    expect(() => staffDocumentObjectKey("not-a-staff-id", documentId, "front", "jpg")).toThrow("Invalid canonical document identity");
  });
  it("writes private R2 objects with no-store metadata and canonical-only keys", async () => {
    const key = staffDocumentObjectKey(createCanonicalId<"staff_member">(), createCanonicalId<"staff_document">(), "front", "jpg");
    let options: R2PutOptions | undefined;
    const bucket = { put(_key: string, _body: unknown, supplied: R2PutOptions) { options = supplied; return Promise.resolve({ size: 3, httpEtag: "etag" }); } } as unknown as R2Bucket;
    const storage = new R2PrivateStaffDocumentStorage(bucket);
    await expect(storage.put({ objectKey: key, body: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg", sha256: "c".repeat(64) })).resolves.toEqual({ byteSize: 3, etag: "etag" });
    expect(options).toMatchObject({ httpMetadata: { contentType: "image/jpeg", cacheControl: "private, no-store" }, customMetadata: { sha256: "c".repeat(64) } });
    await expect(storage.put({ objectKey: "staff/not-canonical", body: new Uint8Array([1]), mimeType: "image/jpeg", sha256: "c".repeat(64) })).rejects.toThrow("Invalid private staff object key");
  });
  it("imports exact Notion identity fields with new UUIDv7 IDs and is idempotent", async () => {
    const importer = new NotionStaffImporter(db);
    const source = [staff("notion-staff-active-1", "Nguyen An", "Active")];
    const plan = await importer.plan("staff-db-test", source);
    expect(plan.items[0]?.canonicalId).toMatch(/^[0-9a-f-]{36}$/);
    expect(plan.items[0]?.canonicalId[14]).toBe("7");
    await expect(importer.apply(plan)).resolves.toEqual({ created: 1, unchanged: 0, sourceValues: 1, documents: 0 });
    const retry = await importer.plan("staff-db-test", source);
    expect(retry.items[0]).toMatchObject({ action: "unchanged", canonicalId: plan.items[0]?.canonicalId });
    await expect(importer.apply(retry)).resolves.toEqual({ created: 0, unchanged: 1, sourceValues: 0, documents: 0 });
    await expect(importer.verify(retry)).resolves.toMatchObject({ ok: true, verifiedRecords: 1 });
  });

  it("maps the complete Staff/Profile inventory with provenance and document metadata only", async () => {
    const importer = new NotionStaffImporter(db);
    const source = staff("full-record", "Tran Binh", "Active", {
      userId: "notion-user-42", email: "binh@example.com", mobile: "0901234567", department: "Academy",
      functions: [{ label: "Teacher" }, { label: "Mentor" }], programs: [{ label: "Path 1", legacyId: "program-page-1" }],
      appAccess: "Staff", companionAccess: true, dateOfBirth: "1990-02-03", gender: "Male", governmentId: "012345678901",
      governmentIdIssueDate: "2021-04-05", governmentIdIssuePlace: "HCMC", legalAddress: "Private address",
      employmentType: "Full-time", startDate: "2022-06-07", role: "Teacher",
      documents: [{ sourceLegacyId: "notion-file-front", name: "front.jpg", side: "front", mimeType: "image/jpeg", byteSize: 1234, sha256: "a".repeat(64), extension: "jpg" }],
    });
    const inventory = importer.inventory("staff-db-full", [source]);
    expect(inventory).toMatchObject({ recordCount: 1, documentCount: 1 });
    expect(inventory.exactSourceFields).toContain("ID Documents");
    const plan = await importer.plan("staff-db-full", [source]);
    expect(importer.dryRun(plan)).toEqual(plan);
    await expect(importer.apply(plan)).resolves.toEqual({ created: 1, unchanged: 0, sourceValues: 4, documents: 1 });
    await expect(importer.verify(plan)).resolves.toMatchObject({ ok: true, verifiedRecords: 1, verifiedDocuments: 1 });
    const row = await db.prepare(`SELECT display_label,email,mobile,employment_type,department,role_label,date_of_birth,gender,government_id,government_id_issue_date,government_id_issue_place,legal_address,start_date,app_access,companion_access,source_checksum FROM workforce_staff_members WHERE id=?`).bind(plan.items[0]!.canonicalId).first<Record<string, unknown>>();
    expect(row).toMatchObject({ display_label: "Tran Binh", email: "binh@example.com", mobile: "0901234567", employment_type: "Full-time", department: "Academy", role_label: "Teacher", date_of_birth: "1990-02-03", gender: "Male", government_id: "012345678901", government_id_issue_date: "2021-04-05", government_id_issue_place: "HCMC", legal_address: "Private address", start_date: "2022-06-07", app_access: "Staff", companion_access: 1 });
    expect(row?.source_checksum).toMatch(/^[0-9a-f]{64}$/);
    const document = await db.prepare(`SELECT object_key,sha256,mime_type,byte_size,provenance_json FROM workforce_staff_documents WHERE staff_member_id=?`).bind(plan.items[0]!.canonicalId).first<Record<string, unknown>>();
    expect(document).toMatchObject({ sha256: "a".repeat(64), mime_type: "image/jpeg", byte_size: 1234 });
    expect(String(document?.object_key)).not.toContain("notion");
    const columns = await db.prepare(`PRAGMA table_info(workforce_staff_documents)`).all<{ name: string }>();
    expect(columns.results.map((column) => column.name)).not.toContain("binary");
    expect(columns.results.map((column) => column.name)).not.toContain("body");
    const principal: AccessPrincipal = { userId: createCanonicalId<"access_user">(), staffMemberId: plan.items[0]!.canonicalId, externalProvider: "cloudflare_access", externalSubject: "full", email: "full@pino.invalid" };
    const authorizer = { authorize(candidate: AccessPrincipal, permission: string, resource: { targetStaffMemberId?: string }) { expect(candidate).toBe(principal); expect(permission).toBe("staff.profile.view_self"); expect(resource.targetStaffMemberId).toBe(principal.staffMemberId); return Promise.resolve(); } };
    const records = new StaffRecordsService(db, authorizer);
    const broad = await records.listBroad();
    const broadJson = JSON.stringify(broad.find((item) => item.id === principal.staffMemberId));
    for (const secret of ["binh@example.com", "0901234567", "012345678901", "Private address"]) expect(broadJson).not.toContain(secret);
    await expect(records.getSelfProfile(principal)).resolves.toMatchObject({ governmentId: "012345678901", legalAddress: "Private address" });
    const metadata = await records.listSelfDocuments(principal);
    expect(metadata[0]).toMatchObject({ mimeType: "image/jpeg", byteSize: 1234, sha256: "a".repeat(64) });
    expect(JSON.stringify(metadata)).not.toContain("objectKey");
    const profileTransport = await executeWorkforceStaffPrivateRequest(records, principal, { operation: "profile.get_self" });
    expect(profileTransport.headers["Cache-Control"]).toBe("private, no-store");
    const fakeObject = { size: 1234, customMetadata: { sha256: "a".repeat(64) }, httpMetadata: { contentType: "image/jpeg" } } as unknown as R2ObjectBody;
    const recordsWithStorage = new StaffRecordsService(db, authorizer, { put: () => Promise.reject(new Error("not used")), head: () => Promise.resolve(null), get: () => Promise.resolve(fakeObject) });
    const delivery = await recordsWithStorage.getSelfDocument(principal, metadata[0]!.id);
    expect(delivery.headers).toMatchObject({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  });

  it("fails closed on malformed dates and conflicting document inventory", () => {
    const importer = new NotionStaffImporter(db);
    expect(() => importer.inventory("bad-date", [staff("bad-date", "Bad Date", "Active", { startDate: "2025-02-30" })])).toThrow("NOTION_STAFF_DATE_MALFORMED");
    const document = { sourceLegacyId: "same", name: "front.jpg", side: "front" as const, mimeType: "image/jpeg", byteSize: 1, sha256: "b".repeat(64), extension: "jpg" };
    expect(() => importer.inventory("bad-doc", [staff("bad-doc", "Bad Doc", "Active", { documents: [document, { ...document, sourceLegacyId: "other" }] })])).toThrow("NOTION_STAFF_DOCUMENT_SIDE_CONFLICT");
    expect(() => importer.inventory("duplicate-email", [staff("email-1", "One", "Active", { email: "same@example.com" }), staff("email-2", "Two", "Active", { email: "SAME@example.com" })])).toThrow("NOTION_STAFF_SOURCE_AMBIGUOUS_IDENTITY");
  });

  it("returns stable active, inactive and not-found outcomes", async () => {
    const importer = new NotionStaffImporter(db);
    const plan = await importer.plan("staff-db-lifecycle", [
      staff("active", "Active Staff", "Active"),
      staff("inactive", "Inactive Staff", "Inactive"),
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
      staff("duplicate", "A", "Active"),
      staff("duplicate", "B", "Active"),
    ])).rejects.toThrow("NOTION_STAFF_SOURCE_DUPLICATE_ID");
    await expect(importer.plan("staff-db-unknown-status", [staff("x", "X", "On leave")])).rejects.toThrow("NOTION_STAFF_STATUS_UNSUPPORTED");
    const plan = await importer.plan("staff-db-conflict", [staff("same", "Original", "Active")]);
    await importer.apply(plan);
    await expect(importer.plan("staff-db-conflict", [staff("same", "Similar but not proof", "Active")])).rejects.toThrow("NOTION_STAFF_MAPPING_CONFLICT");
  });

  it("does not infer User links from equal or similar labels", async () => {
    const importer = new NotionStaffImporter(db);
    const plan = await importer.plan("staff-db-no-similarity", [staff("same-name", "Same Person", "Active")]);
    await importer.apply(plan);
    const row = await db.prepare(`SELECT count(*) count FROM access_users WHERE staff_member_id=?`).bind(plan.items[0]!.canonicalId).first<{ count: number }>();
    expect(row?.count).toBe(0);
  });

  it("supplies authoritative proof without Access-to-Workforce persistence coupling", async () => {
    const importer = new NotionStaffImporter(db);
    const plan = await importer.plan("staff-db-provider", [staff("provider", "Provider Staff", "Active")]);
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
      staff("linked-active", "Linked Active", "Active"),
      staff("unlinked-active", "Unlinked Active", "Active"),
      staff("linked-inactive", "Linked Inactive", "Inactive"),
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
