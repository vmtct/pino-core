import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { asPublicAnonymousRequestContext, createRequestContext, type RequestContext } from "../src/app/request-context";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
import { decryptStaffRegistrationPii, encryptStaffRegistrationPii } from "../src/app/staff-registration-pii";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";

const db = env.DB;
const TEST_STAFF_PIN_PEPPER = "test-staff-pin-pepper-that-is-at-least-thirty-two-characters";
const TEST_REGISTRATION_PII_KEY = "test-registration-pii-key-that-is-at-least-thirty-two-characters";
let access: AccessService;
let founder: AccessPrincipal;
let roleId: Awaited<ReturnType<AccessService["createRole"]>>;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, actorContext(), "registration-founder@pino.invalid");
  access = new AccessService(db);
  founder = await access.resolvePrincipal(identity("registration-founder-subject", bootstrap.normalizedEmail));
  roleId = await access.createRole(actorContext(), founder, {
    roleKey: `registration-staff-${suffix()}`,
    displayName: "Registration Staff",
    permissionKeys: ["workforce.availability.submit"],
  });
  await registration().setIntakeEnabled(actorContext(), founder, true);
});

describe("WFM-ONB staff self-registration", () => {
  it("fails closed when the BO intake toggle is OFF and can be reopened", async () => {
    const service = registration();
    await service.setIntakeEnabled(actorContext(), founder, false);
    try {
      await expect(service.intakeState()).resolves.toMatchObject({ enabled: false });
      await expect(service.submitPublic(publicContext(), submission("Closed Staff", uniqueEmail("closed"))))
        .rejects.toMatchObject({ code: "WORKFORCE_STAFF_REGISTRATION_CLOSED" });
    } finally {
      await service.setIntakeEnabled(actorContext(), founder, true);
    }
    await expect(service.intakeState()).resolves.toMatchObject({ enabled: true });
    expect(await service.publicIntakeState()).toEqual({ enabled: true });
    expect(Object.keys(await service.publicIntakeState())).toEqual(["enabled"]);
  });
  it("denies intake toggle mutation without both required BO permissions", async () => {
    const limitedRoleId = await access.createRole(actorContext(), founder, {
      roleKey: `registration-reader-${suffix()}`,
      displayName: "Registration Reader",
      permissionKeys: ["team.bo.access", "staff.record.view"],
    });
    const limitedEmail = uniqueEmail("registration-reader");
    const limitedUserId = await access.createUser(actorContext(), founder, { email: limitedEmail });
    await access.assignRole(actorContext(), founder, { userId: limitedUserId, roleId: limitedRoleId, scopeType: "GLOBAL", scopeId: null });
    const limited = await access.resolvePrincipal(identity(`registration-reader-${suffix()}`, limitedEmail));
    const before = await registration().intakeState();
    await expect(registration().setIntakeEnabled(contextFor(limited), limited, !before.enabled)).rejects.toMatchObject({ category: "forbidden" });
    await expect(registration().intakeState()).resolves.toEqual(before);
  });

  it("stores only a PENDING intake and dedupes a repeated public email without identity disclosure", async () => {
    const service = registration();
    const email = uniqueEmail("public");
    const before = await graphCounts();
    await expect(service.submitPublic(publicContext(), submission("New Staff", email, "0900000000")))
      .resolves.toEqual({ status: "PENDING" });
    await expect(service.submitPublic(publicContext(), submission("Different Label", email.toUpperCase())))
      .resolves.toEqual({ status: "PENDING" });

    const after = await graphCounts();
    expect(after.staff).toBe(before.staff);
    expect(after.users).toBe(before.users);
    expect(after.identities).toBe(before.identities);
    expect(after.assignments).toBe(before.assignments);
    expect(after.pending).toBe(before.pending + 1);
    const pending = (await service.listPending(founder)).filter((request) => request.email === email);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ status: "PENDING", displayLabel: "New Staff", mobile: "0900000000", governmentIdLast4: "6789", bankAccountLast4: "7890", documents: { front: true, back: true } });
    const secure = await db.prepare(`SELECT id,pii_ciphertext,government_id_last4,bank_account_last4 FROM workforce_staff_registration_requests WHERE email_normalized=?`).bind(email).first<{ id: string; pii_ciphertext: string; government_id_last4: string; bank_account_last4: string }>();
    expect(secure).toMatchObject({ government_id_last4: "6789", bank_account_last4: "7890" });
    expect(secure!.pii_ciphertext).not.toContain("079123456789");
    expect(secure!.pii_ciphertext).not.toContain("1234567890");
    const docs = await db.prepare(`SELECT object_key FROM workforce_staff_registration_documents WHERE registration_request_id=? ORDER BY side`).bind(secure!.id).all<{ object_key: string }>();
    expect(docs.results).toHaveLength(2);
    for (const document of docs.results) expect(await env.STAFF_DOCUMENTS.head(document.object_key)).not.toBeNull();
    const documentColumns = await db.prepare(`SELECT name FROM pragma_table_info('workforce_staff_registration_documents')`).all<{ name: string }>();
    expect(documentColumns.results.map((column) => column.name)).not.toContain("original_file_name");
    const reservation = await db.prepare(`SELECT status FROM workforce_staff_registration_upload_reservations WHERE registration_request_id=?`).bind(secure!.id).first<{ status: string }>();
    expect(reservation?.status).toBe("FINALIZED");
  });

  it("fails CLOSED when a duplicate-email retry races an OFF transition", async () => {
    const email = uniqueEmail("duplicate-off-race");
    await registration().submitPublic(publicContext(), submission("Duplicate OFF Race", email));
    const service = new StaffRegistrationService(turnOffBeforeFirstBatch(db), TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, env.STAFF_DOCUMENTS);
    try {
      await expect(service.submitPublic(publicContext(), submission("Duplicate Retry", email)))
        .rejects.toMatchObject({ code: "WORKFORCE_STAFF_REGISTRATION_CLOSED" });
    } finally {
      await registration().setIntakeEnabled(actorContext(), founder, true);
    }
  });

  it("does not enumerate a pending email when secure document storage is unavailable", async () => {
    const existingEmail = uniqueEmail("dependency-existing");
    await registration().submitPublic(publicContext(), submission("Dependency Existing", existingEmail));
    const unavailableBucket = { head() { return Promise.reject(new Error("simulated R2 outage")); } } as unknown as R2Bucket;
    const service = new StaffRegistrationService(db, TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, unavailableBucket);
    await expect(service.submitPublic(publicContext(), submission("Existing Retry", existingEmail))).rejects.toMatchObject({ code: "PLATFORM_DATABASE_UNAVAILABLE" });
    await expect(service.submitPublic(publicContext(), submission("New Retry", uniqueEmail("dependency-new")))).rejects.toMatchObject({ code: "PLATFORM_DATABASE_UNAVAILABLE" });
  });

  it("rolls back toggle state and audit when the atomic batch fails", async () => {
    const before = await registration().intakeState();
    const beforeAudit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_STAFF_REGISTRATION_INTAKE_TOGGLED'`).first<{ count: number }>();
    const failingDb = failFinalBatch(db);
    const service = new StaffRegistrationService(failingDb, TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, env.STAFF_DOCUMENTS);
    await expect(service.setIntakeEnabled(actorContext(), founder, !before.enabled)).rejects.toBeDefined();
    await expect(registration().intakeState()).resolves.toEqual(before);
    const afterAudit = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_STAFF_REGISTRATION_INTAKE_TOGGLED'`).first<{ count: number }>();
    expect(Number(afterAudit!.count)).toBe(Number(beforeAudit!.count));
  });

  it("fails closed when intake is turned OFF while private documents are uploading", async () => {
    let putCount = 0;
    const objectKeys: string[] = [];
    const racingBucket = {
      head(key: string) { return env.STAFF_DOCUMENTS.head(key); },
      async put(key: string, body: ArrayBuffer, options?: R2PutOptions) {
        const result = await env.STAFF_DOCUMENTS.put(key, body, options);
        objectKeys.push(key);
        putCount += 1;
        if (putCount === 2) await registration().setIntakeEnabled(actorContext(), founder, false);
        return result;
      },
      delete(key: string) { return env.STAFF_DOCUMENTS.delete(key); },
    } as unknown as R2Bucket;
    const service = new StaffRegistrationService(db, TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, racingBucket);
    const email = uniqueEmail("toggle-race");
    const before = await graphCounts();
    try {
      await expect(service.submitPublic(publicContext(), submission("Toggle Race", email)))
        .rejects.toMatchObject({ code: "WORKFORCE_STAFF_REGISTRATION_CLOSED" });
      expect(await graphCounts()).toEqual(before);
      expect(await db.prepare(`SELECT id FROM workforce_staff_registration_requests WHERE email_normalized=?`).bind(email).first()).toBeNull();
      expect(objectKeys).toHaveLength(2);
      for (const objectKey of objectKeys) expect(await env.STAFF_DOCUMENTS.head(objectKey)).toBeNull();
    } finally {
      await registration().setIntakeEnabled(actorContext(), founder, true);
    }
  });

  it("cleans up a partial CCCD upload when the second private object write fails", async () => {
    let putCount = 0;
    let firstObjectKey = "";
    const failingBucket = {
      head(key: string) { return env.STAFF_DOCUMENTS.head(key); },
      async put(key: string, body: ArrayBuffer, options?: R2PutOptions) {
        putCount += 1;
        if (putCount === 2) throw new Error("simulated second document failure");
        firstObjectKey = key;
        return env.STAFF_DOCUMENTS.put(key, body, options);
      },
      delete(key: string) { return env.STAFF_DOCUMENTS.delete(key); },
    } as unknown as R2Bucket;
    const service = new StaffRegistrationService(db, TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, failingBucket);
    const email = uniqueEmail("partial-r2");
    const before = await graphCounts();
    await expect(service.submitPublic(publicContext(), submission("Partial Upload", email))).rejects.toMatchObject({ code: "PLATFORM_DATABASE_UNAVAILABLE" });
    expect(firstObjectKey).not.toBe("");
    expect(await env.STAFF_DOCUMENTS.head(firstObjectKey)).toBeNull();
    expect(await graphCounts()).toEqual(before);
  });

  it("tracks exact reserved object keys as CLEANUP_REQUIRED when private-object deletion fails", async () => {
    let putCount = 0;
    let firstObjectKey = "";
    const bucket = {
      head(key: string) { return env.STAFF_DOCUMENTS.head(key); },
      async put(key: string, body: ArrayBuffer, options?: R2PutOptions) {
        putCount += 1;
        if (putCount === 2) throw new Error("simulated second upload failure");
        firstObjectKey = key;
        return env.STAFF_DOCUMENTS.put(key, body, options);
      },
      delete() { return Promise.reject(new Error("simulated cleanup failure")); },
    } as unknown as R2Bucket;
    const service = new StaffRegistrationService(db, TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, bucket);
    await expect(service.submitPublic(publicContext(), submission("Cleanup Required", uniqueEmail("cleanup-required"))))
      .rejects.toMatchObject({ code: "PLATFORM_DATABASE_UNAVAILABLE" });
    const reservation = await db.prepare(`SELECT status,front_object_key,back_object_key FROM workforce_staff_registration_upload_reservations WHERE front_object_key=?`).bind(firstObjectKey).first<{ status: string; front_object_key: string; back_object_key: string }>();
    expect(reservation).toMatchObject({ status: "CLEANUP_REQUIRED", front_object_key: firstObjectKey });
    expect(reservation!.back_object_key).not.toBe(firstObjectKey);
    expect(await env.STAFF_DOCUMENTS.head(firstObjectKey)).not.toBeNull();
    const retried = await registration().retryUploadCleanup(founder, 20);
    expect(retried.examined).toBeGreaterThanOrEqual(1);
    const after = await db.prepare(`SELECT status FROM workforce_staff_registration_upload_reservations WHERE front_object_key=?`).bind(firstObjectKey).first<{ status: string }>();
    expect(after?.status).toBe("ABORTED");
    expect(await env.STAFF_DOCUMENTS.head(firstObjectKey)).toBeNull();
  });

  it("preserves committed CCCD objects when finalization commits but the client observes an exception", async () => {
    const email = uniqueEmail("ambiguous-finalize");
    const service = new StaffRegistrationService(commitThenThrowOnBatch(db, 2), TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, env.STAFF_DOCUMENTS);
    await expect(service.submitPublic(publicContext(), submission("Ambiguous Finalize", email))).resolves.toEqual({ status: "PENDING" });
    const row = await db.prepare(`SELECT id FROM workforce_staff_registration_requests WHERE email_normalized=?`).bind(email).first<{ id: string }>();
    expect(row).not.toBeNull();
    const reservation = await db.prepare(`SELECT status,front_object_key,back_object_key FROM workforce_staff_registration_upload_reservations WHERE registration_request_id=?`).bind(row!.id).first<{ status: string; front_object_key: string; back_object_key: string }>();
    expect(reservation?.status).toBe("FINALIZED");
    expect(await env.STAFF_DOCUMENTS.head(reservation!.front_object_key)).not.toBeNull();
    expect(await env.STAFF_DOCUMENTS.head(reservation!.back_object_key)).not.toBeNull();
  });

  it("approves a pending request into Staff + Access + role + temporary PIN atomically", async () => {
    const service = registration();
    const email = uniqueEmail("approve");
    await service.submitPublic(publicContext(), submission("Approved Staff", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();    const idempotencyKey = key();
    const approved = await service.approve(actorContext(), founder, request.id, {
      idempotencyKey,
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
    });
    expect(approved).toMatchObject({
      status: "APPROVED",
      registrationRequestId: request.id,
      accessState: "PROVISIONED_AWAITING_LOGIN",
      staffPinState: "ROTATION_REQUIRED",
    });
    expect(approved.initialPin).toMatch(/^\d{6}$/);
    const after = await graphCounts();
    expect(after.staff).toBe(before.staff + 1);
    expect(after.users).toBe(before.users + 1);
    expect(after.identities).toBe(before.identities + 1);
    expect(after.assignments).toBe(before.assignments + 1);
    expect(after.pending).toBe(before.pending - 1);

    const replay = await service.approve(actorContext(), founder, request.id, {
      idempotencyKey,
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
    });
    expect(replay).not.toHaveProperty("initialPin");
    expect(replay).toMatchObject({ status: "APPROVED", userId: approved.userId, staffMemberId: approved.staffMemberId });
    expect(await graphCounts()).toEqual(after);
  });
  it("rolls back approval graph, transition, audit, and replay receipt when the atomic batch fails", async () => {
    const email = uniqueEmail("approval-rollback");
    await registration().submitPublic(publicContext(), submission("Approval Rollback", email));
    const request = (await registration().listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();
    const beforeAudits = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_STAFF_REGISTRATION_APPROVED' AND subject_id=?`).bind(request.id).first<{ count: number }>();
    const service = new StaffRegistrationService(failFinalBatch(db), TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, env.STAFF_DOCUMENTS);
    await expect(service.approve(actorContext(), founder, request.id, { idempotencyKey: key(), assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }] })).rejects.toBeDefined();
    expect(await graphCounts()).toEqual(before);
    const row = await db.prepare(`SELECT status FROM workforce_staff_registration_requests WHERE id=?`).bind(request.id).first<{ status: string }>();
    expect(row?.status).toBe("PENDING");
    const receipts = await db.prepare(`SELECT count(*) count FROM workforce_staff_registration_review_commands WHERE registration_request_id=?`).bind(request.id).first<{ count: number }>();
    expect(Number(receipts!.count)).toBe(0);
    const afterAudits = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_STAFF_REGISTRATION_APPROVED' AND subject_id=?`).bind(request.id).first<{ count: number }>();
    expect(Number(afterAudits!.count)).toBe(Number(beforeAudits!.count));
  });

  it("denies rejection without access.user.manage and leaves the request pending", async () => {
    const email = uniqueEmail("reject-auth");
    await registration().submitPublic(publicContext(), submission("Reject Auth", email));
    const request = (await registration().listPending(founder)).find((item) => item.email === email)!;
    const limitedRoleId = await access.createRole(actorContext(), founder, {
      roleKey: `registration-rejector-${suffix()}`,
      displayName: "Registration Rejector",
      permissionKeys: ["team.bo.access", "staff.record.create"],
    });
    const limitedEmail = uniqueEmail("registration-rejector");
    const limitedUserId = await access.createUser(actorContext(), founder, { email: limitedEmail });
    await access.assignRole(actorContext(), founder, { userId: limitedUserId, roleId: limitedRoleId, scopeType: "GLOBAL", scopeId: null });
    const limited = await access.resolvePrincipal(identity(`registration-rejector-${suffix()}`, limitedEmail));
    await expect(registration().reject(contextFor(limited), limited, request.id, { idempotencyKey: key(), reason: "No access" })).rejects.toMatchObject({ category: "forbidden" });
    const row = await db.prepare(`SELECT status FROM workforce_staff_registration_requests WHERE id=?`).bind(request.id).first<{ status: string }>();
    expect(row?.status).toBe("PENDING");
  });

  it("rejects a request without creating canonical Staff or Access state", async () => {
    const service = registration();
    const email = uniqueEmail("reject");
    await service.submitPublic(publicContext(), submission("Rejected Staff", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();
    const sensitiveMarker = "079123456789 1234567890";
    await expect(service.reject(actorContext(), founder, request.id, { idempotencyKey: key(), reason: sensitiveMarker }))
      .resolves.toEqual({ registrationRequestId: request.id, status: "REJECTED" });
    const stored = await db.prepare(`SELECT rejection_reason FROM workforce_staff_registration_requests WHERE id=?`).bind(request.id).first<{ rejection_reason: string }>();
    expect(stored?.rejection_reason).toBe("REJECTED_BY_AUTHORIZED_REVIEWER");
    const audit = await db.prepare(`SELECT payload_json FROM audit_events WHERE action='WORKFORCE_STAFF_REGISTRATION_REJECTED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1`).bind(request.id).first<{ payload_json: string }>();
    expect(audit?.payload_json).not.toContain(sensitiveMarker);
    expect(audit?.payload_json).not.toContain("079123456789");
    const after = await graphCounts();
    expect(after.staff).toBe(before.staff);
    expect(after.users).toBe(before.users);
    expect(after.identities).toBe(before.identities);
    expect(after.assignments).toBe(before.assignments);
    expect(after.pending).toBe(before.pending - 1);
  });

  it("binds AES-GCM ciphertext to a fresh nonce and exact registration AAD", async () => {
    const requestId = createCanonicalId<"workforce_staff_registration_request">();
    const profile = { dateOfBirth: "1995-05-15", currentAddress: "Can Tho", governmentIdNumber: "079123456789", bankName: "Vietcombank", bankAccountNumber: "1234567890", bankAccountHolder: "PINO STAFF", bankBranch: null };
    const first = await encryptStaffRegistrationPii(profile, TEST_REGISTRATION_PII_KEY, requestId);
    const second = await encryptStaffRegistrationPii(profile, TEST_REGISTRATION_PII_KEY, requestId);
    expect(first).not.toBe(second);
    expect(first.split(".")[1]).not.toBe(second.split(".")[1]);
    await expect(decryptStaffRegistrationPii(first, TEST_REGISTRATION_PII_KEY, requestId)).resolves.toEqual(profile);
    await expect(decryptStaffRegistrationPii(first, TEST_REGISTRATION_PII_KEY, createCanonicalId<"workforce_staff_registration_request">())).rejects.toThrow();
    const [version, iv, cipher] = first.split(".");
    await expect(decryptStaffRegistrationPii(`${first}.extra`, TEST_REGISTRATION_PII_KEY, requestId)).rejects.toThrow(/envelope/);
    await expect(decryptStaffRegistrationPii(`${version}.${iv}=.${cipher}`, TEST_REGISTRATION_PII_KEY, requestId)).rejects.toThrow(/base64url/);
    await expect(decryptStaffRegistrationPii(`${version}.${iv}.${cipher}=`, TEST_REGISTRATION_PII_KEY, requestId)).rejects.toThrow(/base64url/);
    await expect(decryptStaffRegistrationPii(`${version}.A.${cipher}`, TEST_REGISTRATION_PII_KEY, requestId)).rejects.toThrow(/base64url/);
    await expect(encryptStaffRegistrationPii(profile, "too-short", requestId)).rejects.toThrow(/32 bytes/);
  });

  it("fails closed when a reviewed request is reused with a fresh review command", async () => {
    const service = registration();
    const email = uniqueEmail("stale");
    await service.submitPublic(publicContext(), submission("Stale Review", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    await service.reject(actorContext(), founder, request.id, { idempotencyKey: key(), reason: "Duplicate candidate" });
    const before = await graphCounts();
    await expect(service.approve(actorContext(), founder, request.id, {
      idempotencyKey: key(), assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
    })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect(await graphCounts()).toEqual(before);
  });
});
function submission(displayLabel: string, email: string, mobile = "0900000000") {
  const front = new Uint8Array([1, 2, 3, 4]).buffer;
  const back = new Uint8Array([5, 6, 7, 8]).buffer;
  return {
    displayLabel, email, mobile, dateOfBirth: "1995-05-15", currentAddress: "Can Tho, Viet Nam",
    governmentIdNumber: "079123456789", bankName: "Vietcombank", bankAccountNumber: "1234567890",
    bankAccountHolder: displayLabel.toUpperCase(), bankBranch: null,
    governmentIdFront: { fileName: "cccd-front.jpg", mimeType: "image/jpeg" as const, byteSize: front.byteLength, body: front },
    governmentIdBack: { fileName: "cccd-back.jpg", mimeType: "image/jpeg" as const, byteSize: back.byteLength, body: back },
  };
}
function registration() { return new StaffRegistrationService(db, TEST_STAFF_PIN_PEPPER, TEST_REGISTRATION_PII_KEY, env.STAFF_DOCUMENTS); }
function publicContext() { return asPublicAnonymousRequestContext(createRequestContext("development")); }
function contextFor(principal: AccessPrincipal): RequestContext {
  return { ...createRequestContext("development"), actor: { actorType: "user", actorId: principal.userId, subject: principal.externalSubject, email: principal.email } };
}
function turnOffBeforeFirstBatch(database: D1Database): D1Database {
  let intercepted = false;
  return {
    prepare: database.prepare.bind(database),
    batch: async (statements: D1PreparedStatement[]) => {
      if (!intercepted) {
        intercepted = true;
        await registration().setIntakeEnabled(actorContext(), founder, false);
      }
      return database.batch(statements);
    },
  } as unknown as D1Database;
}
function commitThenThrowOnBatch(database: D1Database, throwOnCall: number): D1Database {
  let calls = 0;
  return {
    prepare: database.prepare.bind(database),
    batch: async (statements: D1PreparedStatement[]) => {
      calls += 1;
      const result = await database.batch(statements);
      if (calls === throwOnCall) throw new Error("simulated ambiguous post-commit failure");
      return result;
    },
  } as unknown as D1Database;
}
function failFinalBatch(database: D1Database): D1Database {
  return {
    prepare: database.prepare.bind(database),
    batch: async (statements: D1PreparedStatement[]) => database.batch([
      ...statements,
      database.prepare(`INSERT INTO workforce_staff_registration_intake_settings(singleton_key,enabled,updated_at,version) VALUES('invalid_atomic_guard',0,'',1)`),
    ]),
  } as unknown as D1Database;
}
function actorContext(): RequestContext {
  return {
    ...createRequestContext("development"),
    actor: founder ? { actorType: "user", actorId: founder.userId, subject: founder.externalSubject, email: founder.email } : undefined,
  } as RequestContext;
}
function identity(subject: string, email: string): VerifiedAccessIdentity {
  return { provider: "cloudflare_access", subject, email, issuer: "https://pino.cloudflareaccess.com", audience: ["bo"], expiresAt: 4_102_444_800 };
}
function suffix(): string { return crypto.randomUUID().replaceAll("-", "").slice(0, 12); }
function key(): string { return `registration-idem-${crypto.randomUUID()}`; }
function uniqueEmail(prefix: string): string { return `${prefix}-${suffix()}@pino.invalid`; }

async function graphCounts() {
  const row = await db.prepare(`SELECT
    (SELECT count(*) FROM workforce_staff_members) staff,
    (SELECT count(*) FROM access_users) users,
    (SELECT count(*) FROM access_user_external_identities) identities,
    (SELECT count(*) FROM access_role_assignments) assignments,
    (SELECT count(*) FROM workforce_staff_registration_requests WHERE status='PENDING') pending`)
    .first<{ staff: number; users: number; identities: number; assignments: number; pending: number }>();  return {
    staff: Number(row!.staff),
    users: Number(row!.users),
    identities: Number(row!.identities),
    assignments: Number(row!.assignments),
    pending: Number(row!.pending),
  };
}
