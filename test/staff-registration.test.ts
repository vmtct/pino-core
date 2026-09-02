import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { asPublicAnonymousRequestContext, createRequestContext, type RequestContext } from "../src/app/request-context";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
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
  });

  it("cleans up a partial CCCD upload when the second private object write fails", async () => {
    let putCount = 0;
    let firstObjectKey = "";
    const failingBucket = {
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
  it("rejects a request without creating canonical Staff or Access state", async () => {
    const service = registration();
    const email = uniqueEmail("reject");
    await service.submitPublic(publicContext(), submission("Rejected Staff", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();
    await expect(service.reject(actorContext(), founder, request.id, { idempotencyKey: key(), reason: "Không còn nhu cầu cấp quyền" }))
      .resolves.toEqual({ registrationRequestId: request.id, status: "REJECTED" });
    const after = await graphCounts();
    expect(after.staff).toBe(before.staff);
    expect(after.users).toBe(before.users);
    expect(after.identities).toBe(before.identities);
    expect(after.assignments).toBe(before.assignments);
    expect(after.pending).toBe(before.pending - 1);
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
  const front = new Uint8Array([1, 2, 3, 4]).buffer as ArrayBuffer;
  const back = new Uint8Array([5, 6, 7, 8]).buffer as ArrayBuffer;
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
