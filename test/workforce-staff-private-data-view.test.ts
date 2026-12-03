import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { encryptStaffRegistrationPii } from "../src/app/staff-registration-pii";
import { StaffPrivateDataService } from "../src/app/staff-private-data-service";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, AccessScopeType } from "../src/modules/access-control/domain/types";
import { StaffRecordsService } from "../src/modules/workforce/application/staff-records-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import { dispatchStaffOnboardingTransport } from "../src/transport/bo/staff-onboarding-transport";

const db = env.DB;
const KEY = "test-registration-pii-key-that-is-at-least-thirty-two-characters";
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "spv-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
});

describe("Workforce Staff private data view", () => {
  it("keeps ordinary staff.record.view redacted and private permission deny-by-default", async () => {
    const staffId = await staff("redacted", { governmentId: "079111222333", issueDate: "2025-01-02", issuePlace: "Can Tho" });
    const ordinary = await actor("ordinary", ["team.bo.access", "staff.record.view"], "GLOBAL");
    const direct = await new StaffRecordsService(db, { authorize: access.authorize.bind(access), authorizeInternalDirectoryRead: async () => Promise.reject(new Error("not used")) }).get(ordinary, staffId);
    for (const key of ["governmentId", "governmentIdIssueDate", "governmentIdIssuePlace"]) expect(direct).not.toHaveProperty(key);

    const read = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}` }, ordinary);
    expect(read.status).toBe(200);
    const operational = (read.body as { data: Record<string, unknown> }).data;
    for (const key of ["governmentId", "governmentIdIssueDate", "governmentIdIssuePlace", "bank", "documents"]) expect(operational).not.toHaveProperty(key);

    const denied = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}/private` }, ordinary);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
  });

  it("reveals legacy government ID with GLOBAL authority and never invents Bank data", async () => {
    const staffId = await staff("legacy", { governmentId: "079444555666", issueDate: "2024-03-04", issuePlace: "Can Tho" });
    const reader = await actor("global-private", ["team.bo.access", "staff.record.private.view"], "GLOBAL");
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}/private` }, reader);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: {
      staffMemberId: staffId,
      governmentId: { number: "079444555666", issueDate: "2024-03-04", issuePlace: "Can Tho" },
      bank: null,
      documents: [],
      source: "STAFF_RECORD",
    } });
  });

  it("decrypts approved registration PII, audits without sensitive values, and protects document bytes", async () => {
    const staffId = await staff("registered");
    const targetUserId = await linkedTargetUser(staffId);
    const registration = await approvedRegistration(staffId, targetUserId, {
      governmentIdNumber: "079123456789",
      bankName: "Vietcombank",
      bankAccountNumber: "1234567890",
      bankAccountHolder: "REGISTERED STAFF",
      bankBranch: "Can Tho",
    });
    const document = await registrationDocument(registration.requestId, "front", new TextEncoder().encode("cccd-front-private"));
    const reader = await actor("global-sensitive", ["team.bo.access", "staff.record.private.view"], "GLOBAL");

    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}/private` }, reader);
    expect(response.status).toBe(200);
    const data = (response.body as { data: Record<string, unknown> & { documents: Array<Record<string, unknown>> } }).data;
    expect(data).toMatchObject({
      staffMemberId: staffId,
      governmentId: { number: "079123456789" },
      bank: { name: "Vietcombank", accountNumber: "1234567890", accountHolder: "REGISTERED STAFF", branch: "Can Tho" },
      source: "APPROVED_REGISTRATION",
    });
    expect(data.documents).toEqual([expect.objectContaining({ id: document.id, side: "front", mimeType: "image/png" })]);
    expect(JSON.stringify(data)).not.toContain(document.objectKey);
    expect(JSON.stringify(data)).not.toContain(registration.ciphertext);

    const audit = await db.prepare(`SELECT payload_json FROM audit_events WHERE action='WORKFORCE_STAFF_PRIVATE_DATA_VIEWED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1`).bind(staffId).first<{ payload_json: string }>();
    expect(audit).not.toBeNull();
    for (const secret of ["079123456789", "1234567890", "REGISTERED STAFF", document.objectKey, registration.ciphertext]) expect(audit!.payload_json).not.toContain(secret);

    const file = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}/private/documents/${document.id}` }, reader);
    expect(file.status).toBe(200);
    const fileData = (file.body as { data: { bytes: ArrayBuffer; [key: string]: unknown } }).data;
    expect(new TextDecoder().decode(fileData.bytes)).toBe("cccd-front-private");
    expect(fileData).not.toHaveProperty("objectKey");

    const otherStaff = await staff("wrong-target");
    const wrongTarget = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${otherStaff}/private/documents/${document.id}` }, reader);
    expect(wrongTarget.status).toBe(404);
    expect(wrongTarget.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_DOCUMENT_NOT_FOUND" } });
  });

  it("PAP-2444 exact original approved dossier is independent of current profile and omits unavailable evidence", async () => {
    const centerA = await center("original-evidence");
    const centerB = await center("foreign-evidence");
    const staffId = await staff("Current corrected name");
    const target = await linkedTargetUser(staffId, centerA);
    const registration = await approvedRegistration(staffId, target, {
      governmentIdNumber: "000000000001", bankName: "Vietcombank",
      bankAccountNumber: "0000000001", bankAccountHolder: "SYNTHETIC ORIGINAL", bankBranch: null,
    }, centerA);
    const document = await registrationDocument(registration.requestId, "front", new TextEncoder().encode("synthetic-original-document"));
    const reader = await actor("original-reader", ["team.bo.access", "staff.record.view", "staff.record.private.view"], "CENTER", centerA);
    await assignExistingActorRole(reader, "original-reader", centerB);
    const service = new StaffPrivateDataService(db, access, KEY, env.STAFF_DOCUMENTS);
    const context = createRequestContext("development");
    const evidence = await service.getApprovedRegistrationEvidence(context, reader, staffId, registration.requestId, centerA);
    expect(evidence).toMatchObject({
      registrationId: registration.requestId, staffMemberId: staffId, selectedCenterId: centerA,
      registrationVersion: 1, consentAccepted: null, documentMetadataAuthorized: true,
      original: { legalName: "Registered Staff", gender: null, dateOfBirth: "1990-01-01",
        currentAddress: "Private address", governmentIdNumber: "000000000001",
        bankName: "Vietcombank", bankAccountNumber: "0000000001", bankAccountHolder: "SYNTHETIC ORIGINAL", bankBranch: null },
      documents: [expect.objectContaining({ id: document.id, side: "front", mimeType: "image/png" })],
    });
    expect(JSON.stringify(evidence)).not.toContain(document.objectKey);
    expect(JSON.stringify(evidence)).not.toMatch(/password|ciphertext|objectKey|sha256/);
    const audit = await db.prepare("SELECT payload_json FROM audit_events WHERE action='WORKFORCE_STAFF_REGISTRATION_EVIDENCE_VIEWED' AND subject_id=?")
      .bind(staffId).first<{ payload_json: string }>();
    expect(audit?.payload_json).toContain(registration.requestId);
    expect(audit?.payload_json).not.toContain("SYNTHETIC ORIGINAL");
    expect(audit?.payload_json).not.toContain("000000000001");
    await expect(service.getApprovedRegistrationEvidence(context, reader, staffId, registration.requestId, centerB)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(service.getApprovedRegistrationEvidence(context, reader, staffId, createCanonicalId<"workforce_staff_registration_request">(), centerA)).rejects.toMatchObject({ httpStatus: 404 });
    const ordinary = await actor("original-ordinary", ["team.bo.access", "staff.record.view"], "CENTER", centerA);
    const scalar = await service.getApprovedRegistrationEvidence(context, ordinary, staffId, registration.requestId, centerA);
    expect(scalar).toMatchObject({ original: evidence.original, documentMetadataAuthorized: false, documents: [] });
    expect(JSON.stringify(scalar)).not.toContain(document.id);
    // A late loss of document authority must not remove otherwise authorized scalar evidence.
    const realAuthorize = access.authorize.bind(access);
    let documentChecks = 0;
    const spy = vi.spyOn(access, "authorize").mockImplementation(async (...args) => {
      if (args[1] === "staff.record.private.view" && ++documentChecks > 1)
        throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "synthetic revoked document grant", category: "forbidden", httpStatus: 403 });
      return realAuthorize(...args);
    });
    try {
      const revoked = await service.getApprovedRegistrationEvidence(context, reader, staffId, registration.requestId, centerA);
      expect(revoked).toMatchObject({ original: evidence.original, documentMetadataAuthorized: false, documents: [] });
      expect(JSON.stringify(revoked)).not.toContain(document.id);
    } finally { spy.mockRestore(); }
    const deniedDocument = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}/private/documents/${document.id}`, body: { centerId: centerA } }, ordinary);
    expect(deniedDocument.status).toBe(403);
    await expect(service.getApprovedRegistrationEvidence(context, ordinary, staffId, registration.requestId, centerB)).rejects.toMatchObject({ httpStatus: 403 });
  });
  it("PAP-2444 original dossier rejects missing registration Center and late authorization loss", async () => {
    const centerId = await center("original-recheck");
    const staffId = await staff("Recheck synthetic Staff");
    const userId = await linkedTargetUser(staffId, centerId);
    const input = { governmentIdNumber: "000000000002", bankName: "Vietcombank",
      bankAccountNumber: "0000000002", bankAccountHolder: "SYNTHETIC", bankBranch: null };
    const legacy = await approvedRegistration(staffId, userId, input);
    const registration = await approvedRegistration(staffId, userId, input, centerId);
    const reader = await actor("original-recheck-reader", ["team.bo.access", "staff.record.view", "staff.record.private.view"], "CENTER", centerId);
    const scopedAccess = new AccessService(db);
    const service = new StaffPrivateDataService(db, scopedAccess, KEY, env.STAFF_DOCUMENTS);
    const context = createRequestContext("development");
    await expect(service.getApprovedRegistrationEvidence(context, reader, staffId, legacy.requestId, centerId)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(service.getApprovedRegistrationEvidence(context, { ...reader, externalProvider: "support" }, staffId, registration.requestId, centerId)).rejects.toMatchObject({ httpStatus: 403 });
    const realSurface = scopedAccess.authorizeSurface.bind(scopedAccess);
    const surface = vi.spyOn(scopedAccess, "authorizeSurface")
      .mockImplementationOnce(realSurface)
      .mockRejectedValueOnce(new Error("synthetic late authorization loss"));
    try {
      await expect(service.getApprovedRegistrationEvidence(context, reader, staffId, registration.requestId, centerId)).rejects.toThrow("synthetic late authorization loss");
      expect(surface).toHaveBeenCalledTimes(2);
    } finally {
      surface.mockRestore();
    }
    const audit = await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='WORKFORCE_STAFF_REGISTRATION_EVIDENCE_VIEWED' AND subject_id=?")
      .bind(staffId).first<{ n: number }>();
    expect(audit?.n).toBe(0);
  });
  it("PAP-2536 rejects exact original dossier or link drift and ordinary authority loss during audit", async () => {
    const centerId = await center("post-audit-fence");
    const staffId = await staff("Synthetic post-audit Staff");
    const target = await linkedTargetUser(staffId, centerId);
    const input = { governmentIdNumber: "000000000008", bankName: "Vietcombank",
      bankAccountNumber: "0000000008", bankAccountHolder: "SYNTHETIC POST AUDIT", bankBranch: null };
    const registration = await approvedRegistration(staffId, target, input, centerId);
    const reader = await actor("post-audit-reader", ["team.bo.access", "staff.record.view"], "CENTER", centerId);
    const context = createRequestContext("development");
    const scopedAccess = new AccessService(db);
    const service = new StaffPrivateDataService(db, scopedAccess, KEY, env.STAFF_DOCUMENTS);
    const auditRepository = new AuditRepository(db); const realAppend = auditRepository.prepareAppend.bind(auditRepository);
    const afterAudit = (action: string, callback: () => Promise<void>) =>
      vi.spyOn(AuditRepository.prototype, "prepareAppend").mockImplementation(event => {
        const statement = realAppend(event);
        if (event.action !== action || event.subjectId !== staffId) return statement;
        return { run: async () => { const result = await statement.run(); await callback(); return result; } } as D1PreparedStatement;
      });
    const drift = () => db.prepare("UPDATE workforce_staff_registration_requests SET version=version+1 WHERE id=?")
      .bind(registration.requestId).run().then(() => undefined);
    let spy = afterAudit("WORKFORCE_STAFF_REGISTRATION_LINK_VIEWED", drift);
    try {
      await expect(service.resolveApprovedRegistrationLink(context, reader, staffId, centerId)).rejects.toMatchObject({ httpStatus: 409 });
    } finally { spy.mockRestore(); }
    spy = afterAudit("WORKFORCE_STAFF_REGISTRATION_EVIDENCE_VIEWED", drift);
    try {
      await expect(service.getApprovedRegistrationEvidence(context, reader, staffId, registration.requestId, centerId)).rejects.toMatchObject({ httpStatus: 409 });
    } finally { spy.mockRestore(); }
    const realAuthorize = scopedAccess.authorize.bind(scopedAccess);
    let revoked = false;
    const authority = vi.spyOn(scopedAccess, "authorize").mockImplementation(async (...args) => {
      if (revoked && args[1] === "staff.record.view")
        throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "synthetic ordinary grant revoked during audit", category: "forbidden", httpStatus: 403 });
      return realAuthorize(...args);
    });
    try {
      for (const [action, read] of [
        ["WORKFORCE_STAFF_REGISTRATION_LINK_VIEWED", () => service.resolveApprovedRegistrationLink(context, reader, staffId, centerId)],
        ["WORKFORCE_STAFF_REGISTRATION_EVIDENCE_VIEWED", () => service.getApprovedRegistrationEvidence(context, reader, staffId, registration.requestId, centerId)],
      ] as const) {
        revoked = false;
        spy = afterAudit(action, () => { revoked = true; return Promise.resolve(); });
        try { await expect(read()).rejects.toMatchObject({ httpStatus: 403 }); }
        finally { spy.mockRestore(); }
      }
    } finally { authority.mockRestore(); }
  });

  it("PAP-2444 original registration RPC requires exact record and Center, requires ordinary record authority, separates documents and rejects Production", async () => {
    const centerA = await center("evidence-route");
    const centerB = await center("evidence-route-other");
    const staffId = await staff("Synthetic selected record");
    const target = await linkedTargetUser(staffId, centerA);
    const registration = await approvedRegistration(staffId, target, {
      governmentIdNumber: "000000000003", bankName: "Vietcombank", bankAccountNumber: "0000000003",
      bankAccountHolder: "SYNTHETIC ROUTE", bankBranch: null,
    }, centerA);
    const reader = await actor("evidence-route-reader", ["team.bo.access", "staff.record.view", "staff.record.private.view"], "CENTER", centerA);
    await assignExistingActorRole(reader, "evidence-route-reader", centerB);
    const path = "workforce/staff-records/" + staffId + "/private/registrations/" + registration.requestId;
    const request = { method: "GET", path, resource: { centerId: centerA } };
    const response = await executeBoAccessAsPrincipal(env, request, reader);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: { staffMemberId: staffId, registrationId: registration.requestId,
      selectedCenterId: centerA, original: { legalName: "Registered Staff", bankAccountHolder: "SYNTHETIC ROUTE" } } });
    expect(JSON.stringify(response.body)).not.toMatch(/password|ciphertext|objectKey|sha256/);
    for (const invalid of [
      { method: "POST", path, resource: { centerId: centerA } },
      { method: "GET", path },
      { ...request, body: { centerId: centerA } },
      { ...request, idempotencyKey: "synthetic-invalid" },
      { ...request, resource: { centerId: centerA, pathId: createCanonicalId<"path">() } },
    ]) expect((await executeBoAccessAsPrincipal(env, invalid, reader)).status).toBe(400);
    expect((await executeBoAccessAsPrincipal(env, { ...request, resource: { centerId: centerB } }, reader)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env, { ...request, path: path.replace(registration.requestId, createCanonicalId<"workforce_staff_registration_request">()) }, reader)).status).toBe(404);
    const privateOnly = await actor("evidence-route-private", ["team.bo.access", "staff.record.private.view"], "CENTER", centerA);
    const ordinaryOnly = await actor("evidence-route-ordinary", ["team.bo.access", "staff.record.view"], "CENTER", centerA);
    expect((await executeBoAccessAsPrincipal(env, request, privateOnly)).status).toBe(403);
    const ordinaryResponse = await executeBoAccessAsPrincipal(env, request, ordinaryOnly);
    expect(ordinaryResponse.status).toBe(200);
    expect(ordinaryResponse.body).toMatchObject({ data: { original: { governmentIdNumber: "000000000003", bankAccountNumber: "0000000003" }, documentMetadataAuthorized: false, documents: [] } });
    expect(JSON.stringify(ordinaryResponse.body)).not.toMatch(/password|ciphertext|objectKey|sha256/);
    await expect(dispatchStaffOnboardingTransport(env, createRequestContext("production"), reader, request)).rejects.toMatchObject({ httpStatus: 404 });
  });
  it("PAP-2444 exact selected Staff registration link never guesses missing or ambiguous history", async () => {
    const centerA = await center("registration-link");
    const centerB = await center("registration-link-other");
    const staffId = await staff("Synthetic link");
    const target = await linkedTargetUser(staffId, centerA);
    const reader = await actor("link-reader", ["team.bo.access", "staff.record.view", "staff.record.private.view"], "CENTER", centerA);
    await assignExistingActorRole(reader, "link-reader", centerB);
    const request = { method: "GET", path: "workforce/staff-records/" + staffId + "/private/registration-link", resource: { centerId: centerA } };
    const expected = { staffMemberId: staffId, selectedCenterId: centerA };
    const read = async () => {
      const response = await executeBoAccessAsPrincipal(env, request, reader);
      expect(response.status).toBe(200);
      return response.body;
    };
    expect(await read()).toEqual({ data: { ...expected, status: "UNAVAILABLE", registrationId: null, registrationVersion: null } });
    const input = { governmentIdNumber: "000000000004", bankName: "Vietcombank", bankAccountNumber: "0000000004",
      bankAccountHolder: "SYNTHETIC LINK", bankBranch: null };
    await approvedRegistration(staffId, target, input);
    expect(await read()).toEqual({ data: { ...expected, status: "UNAVAILABLE", registrationId: null, registrationVersion: null } });
    const match = await approvedRegistration(staffId, target, input, centerA);
    expect(await read()).toEqual({ data: { ...expected, status: "AVAILABLE", registrationId: match.requestId, registrationVersion: 1 } });
    await approvedRegistration(staffId, target, input, centerB);
    expect(await read()).toEqual({ data: { ...expected, status: "AVAILABLE", registrationId: match.requestId, registrationVersion: 1 } });
    await approvedRegistration(staffId, target, input, centerA);
    expect(await read()).toEqual({ data: { ...expected, status: "AMBIGUOUS", registrationId: null, registrationVersion: null } });
    expect((await executeBoAccessAsPrincipal(env, { ...request, resource: { centerId: centerB } }, reader)).status).toBe(403);
    for (const invalid of [{ ...request, method: "POST" }, { method: "GET", path: request.path }, { ...request, body: {} }])
      expect((await executeBoAccessAsPrincipal(env, invalid, reader)).status).toBe(400);
    const ordinaryOnly = await actor("link-ordinary", ["team.bo.access", "staff.record.view"], "CENTER", centerA);
    const privateOnly = await actor("link-private", ["team.bo.access", "staff.record.private.view"], "CENTER", centerA);
    expect((await executeBoAccessAsPrincipal(env, request, privateOnly)).status).toBe(403);
    const ordinaryLink = await executeBoAccessAsPrincipal(env, request, ordinaryOnly);
    expect(ordinaryLink.status).toBe(200);
    expect(ordinaryLink.body).toEqual({ data: { ...expected, status: "AMBIGUOUS", registrationId: null, registrationVersion: null } });
    expect((await executeBoAccessAsPrincipal(env, { ...request, resource: { centerId: centerB } }, ordinaryOnly)).status).toBe(403);
    await expect(dispatchStaffOnboardingTransport(env, createRequestContext("production"), reader, request)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(dispatchStaffOnboardingTransport(env, createRequestContext("development"), { ...reader, externalProvider: "support" }, request)).rejects.toMatchObject({ httpStatus: 403 });
  });
  it("PAP-2488 reads current canonical Staff profile only for an authorized active membership and selected Center", async () => {
    const centerA = await center("current-profile");
    const centerB = await center("current-profile-other");
    const staffId = await staff("Synthetic directory label");
    const personId = createCanonicalId<"person">();
    const membershipId = createCanonicalId<"staff_center_membership">();
    const at = new Date().toISOString();
    await db.batch([
      db.prepare("UPDATE workforce_staff_members SET email=?,legal_address=?,date_of_birth=?,gender=?,updated_at=? WHERE id=?")
        .bind("staff@example.invalid", "Synthetic address", "1991-01-01", "Male", at, staffId),
      db.prepare("INSERT INTO persons(id,full_name,mobile,gender,birth_year,birth_precision,created_at,updated_at,version) VALUES(?,?,?,'FEMALE',2000,'YEAR_ONLY',?,?,1)")
        .bind(personId, "Synthetic canonical name", "+84900000000", at, at),
      db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)")
        .bind(staffId, personId, at),
      db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','HO_MANUAL_CREATE',?,?,?,?,?)")
        .bind(membershipId, staffId, centerA, membershipId, at, founder.userId, at, founder.userId),
    ]);
    const reader = await actor("current-profile-reader", ["team.bo.access", "staff.record.view"], "CENTER", centerA);
    await assignExistingActorRole(reader, "current-profile-reader", centerB);
    const privateOnly = await actor("current-profile-private", ["team.bo.access", "staff.record.private.view"], "CENTER", centerA);
    const path = "workforce/staff-records/" + staffId + "/current-profile";
    const request = { method: "GET", path, resource: { centerId: centerA } };
    const response = await executeBoAccessAsPrincipal(env, request, reader);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: {
      staffMemberId: staffId, selectedCenterId: centerA, status: "active",
      directoryLabel: "Synthetic directory label", email: "staff@example.invalid", currentAddress: "Synthetic address",
      staffUpdatedAt: at, person: { personId, fullName: "Synthetic canonical name", mobile: "+84900000000",
        gender: "FEMALE", birthPrecision: "YEAR_ONLY", birthYear: 2000, birthMonth: null, birthDay: null, version: 1 },
    } });
    expect(JSON.stringify(response.body)).not.toMatch(/governmentId|bankAccount|document|password|pinHash|1991-01-01/);
    for (const invalid of [{ ...request, method: "POST" }, { method: "GET", path },
      { ...request, body: {} }, { ...request, idempotencyKey: "invalid" },
      { ...request, resource: { centerId: centerA, pathId: centerB } }])
      expect((await executeBoAccessAsPrincipal(env, invalid, reader)).status).toBe(400);
    expect((await executeBoAccessAsPrincipal(env, { ...request, resource: { centerId: centerB } }, reader)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(env, request, privateOnly)).status).toBe(403);
    await expect(dispatchStaffOnboardingTransport(env, createRequestContext("production"), reader, request)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(dispatchStaffOnboardingTransport(env, createRequestContext("development"), { ...reader, externalProvider: "support" }, request)).rejects.toMatchObject({ httpStatus: 403 });
    const audit = await db.prepare("SELECT payload_json FROM audit_events WHERE action='WORKFORCE_STAFF_CURRENT_PROFILE_VIEWED' AND subject_id=?")
      .bind(staffId).all<{ payload_json: string }>();
    expect(audit.results).toHaveLength(1);
    expect(JSON.parse(audit.results[0]!.payload_json)).toEqual({ centerId: centerA, personLinked: true, actorSubject: reader.externalSubject, actorEmail: reader.email,
      categories: ["staff_record", "canonical_person_demographics"] });
  });

  it("requires exact direct target CENTER assignment for CENTER-scoped private read", async () => {
    const centerA = await center("spv-a");
    const centerB = await center("spv-b");
    const staffId = await staff("center-target", { governmentId: "079000111222" });
    await linkedTargetUser(staffId, centerA);
    const reader = await actor("center-private", ["team.bo.access", "staff.record.private.view"], "CENTER", centerA);
    await assignExistingActorRole(reader, "center-private", centerB);

    const allowed = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}/private`, body: { centerId: centerA } }, reader);
    expect(allowed.status).toBe(200);

    const wrongCenter = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}/private`, body: { centerId: centerB } }, reader);
    expect(wrongCenter.status).toBe(403);
    expect(wrongCenter.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });

    const missingCenter = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffId}/private` }, reader);
    expect(missingCenter.status).toBe(403);
  });
});

async function center(prefix: string): Promise<CanonicalId<"center">> {
  const id = createCanonicalId<"center">(), at = new Date().toISOString();
  await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id, `${prefix}-${id.slice(-8)}`, prefix, at, at).run();
  return id;
}

async function staff(prefix: string, extra: { governmentId?: string; issueDate?: string; issuePlace?: string } = {}): Promise<CanonicalId<"staff_member">> {
  const id = createCanonicalId<"staff_member">(), at = new Date().toISOString();
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,government_id,government_id_issue_date,government_id_issue_place,created_at,updated_at) VALUES(?,?,'active',?,?,?,?,?)`)
    .bind(id, prefix, extra.governmentId ?? null, extra.issueDate ?? null, extra.issuePlace ?? null, at, at).run();
  return id;
}

async function actor(prefix: string, permissions: string[], scopeType: AccessScopeType, scopeId: CanonicalId | null = null): Promise<AccessPrincipal> {
  const userId = createCanonicalId<"access_user">(), at = new Date().toISOString();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at).run();
  const roleKey = `${prefix}-${userId.slice(-8)}`;
  const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey, displayName: prefix, permissionKeys: permissions });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType, scopeId });
  const principal: AccessPrincipal = { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email: `${prefix}@pino.invalid` };
  Object.assign(principal, { __roleId: roleId });
  return principal;
}

async function assignExistingActorRole(principal: AccessPrincipal, prefix: string, centerId: CanonicalId<"center">) {
  const rows = await db.prepare(`SELECT r.id FROM access_roles r JOIN access_role_assignments a ON a.role_id=r.id WHERE a.user_id=? AND r.role_key LIKE ? LIMIT 1`).bind(principal.userId, `${prefix}-%`).first<{ id: string }>();
  if (!rows) throw new Error("actor role missing");
  await access.assignRole(createRequestContext("development"), founder, { userId: principal.userId, roleId: rows.id as CanonicalId<"access_role">, scopeType: "CENTER", scopeId: centerId });
}

async function linkedTargetUser(staffId: CanonicalId<"staff_member">, centerId?: CanonicalId<"center">) {
  const userId = createCanonicalId<"access_user">(), at = new Date().toISOString();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffId, at, at).run();
  if (centerId) {
    const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: `target-center-${userId.slice(-8)}`, displayName: "Target Center", permissionKeys: ["staff.profile.view_self"] });
    await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "CENTER", scopeId: centerId });
  }
  return userId;
}

async function approvedRegistration(staffId: CanonicalId<"staff_member">, accessUserId: CanonicalId<"access_user">, input: { governmentIdNumber: string; bankName: string; bankAccountNumber: string; bankAccountHolder: string; bankBranch: string | null }, selectedCenterId?: CanonicalId<"center">) {
  const requestId = createCanonicalId<"workforce_staff_registration_request">(), at = new Date().toISOString();
  const ciphertext = await encryptStaffRegistrationPii({
    dateOfBirth: "1990-01-01", currentAddress: "Private address", ...input,
  }, KEY, requestId);
  await db.prepare(`INSERT INTO workforce_staff_registration_requests(
    id,status,display_label,email_normalized,mobile,pii_ciphertext,pii_key_version,government_id_last4,bank_account_last4,pending_email_key,
    submitted_at,reviewed_at,reviewed_by_user_id,approved_staff_member_id,approved_access_user_id,rejection_reason,version,selected_center_id
  ) VALUES(?,'APPROVED',?,?,?,?,1,?,?,NULL,?,?,?,?,?,NULL,1,?)`)
    .bind(requestId, "Registered Staff", `registered-${requestId.slice(-8)}@pino.invalid`, "0900000000", ciphertext, input.governmentIdNumber.slice(-4), input.bankAccountNumber.slice(-4), at, at, founder.userId, staffId, accessUserId, selectedCenterId ?? null).run();
  return { requestId, ciphertext };
}

async function registrationDocument(requestId: CanonicalId<"workforce_staff_registration_request">, side: "front" | "back", bytes: Uint8Array) {
  const id = createCanonicalId<"workforce_staff_registration_document">();
  const objectKey = `staff-registration/${requestId}/government-id/${id}-${side}.png`;
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes).buffer);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const object = await env.STAFF_DOCUMENTS.put(objectKey, bytes, { httpMetadata: { contentType: "image/png", cacheControl: "private, no-store" }, customMetadata: { sha256 } });
  const at = new Date().toISOString();
  await db.prepare(`INSERT INTO workforce_staff_registration_documents(id,registration_request_id,document_kind,side,object_key,mime_type,byte_size,sha256,etag,created_at)
    VALUES(?,?,'government_id',?,?,'image/png',?,?,?,?)`).bind(id, requestId, side, objectKey, bytes.byteLength, sha256, object.httpEtag, at).run();
  return { id, objectKey };
}
