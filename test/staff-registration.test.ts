import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { asPublicAnonymousRequestContext, createRequestContext, type RequestContext } from "../src/app/request-context";
import { StaffRegistrationService, type StaffRegistrationSubmissionInput } from "../src/app/staff-registration-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { PinoriaSelfService } from "../src/modules/pinoria/application/pinoria-self-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { commandReplayEvidence } from "../src/transport/command-replay-evidence";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import staffRegistrationReviewSchema from "../ops/pap2444-staff-registration-review-candidate.sql?raw";

const db = env.DB;
const TEST_STAFF_PASSWORD_PEPPER = "test-staff-password-pepper-that-is-at-least-thirty-two-characters";
const TEST_REGISTRATION_PII_KEY = "test-registration-pii-key-that-is-at-least-thirty-two-characters";
let access: AccessService;
let founder: AccessPrincipal;
let roleId: Awaited<ReturnType<AccessService["createRole"]>>;
const selectedCenterId=createCanonicalId<"center">();
const historicalRequestId=createCanonicalId<"workforce_staff_registration_request">();

beforeAll(async () => {
  const historicalAt=new Date().toISOString();
  await db.prepare("INSERT INTO workforce_staff_registration_requests(id,status,display_label,email_normalized,pending_email_key,submitted_at) VALUES(?,'PENDING','Historical Registration','historical-registration@pino.invalid','historical-registration@pino.invalid',?)")
    .bind(historicalRequestId,historicalAt).run();
  const candidateStatements = staffRegistrationReviewSchema
    .replace(/^\s*--.*$/gm, "")
    .split(/;(?=\s*(?:ALTER TABLE|CREATE (?:TABLE|INDEX|TRIGGER))\b)/i)
    .map((statement) => statement.trim())
    .filter(Boolean)
    .map((statement) => statement.endsWith(";") ? statement : statement + ";");
  for (const statement of candidateStatements) await db.prepare(statement).run();
  const bootstrap = await ensureFounderBootstrap(db, actorContext(), "registration-founder@pino.invalid");
  access = new AccessService(db);
  founder = await access.validatePrincipal({ userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail });
  roleId = await access.createRole(actorContext(), founder, {
    roleKey: `registration-staff-${suffix()}`,
    displayName: "Registration Staff",
    permissionKeys: ["workforce.availability.submit"],
  });
  const at=new Date().toISOString();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(selectedCenterId,"registration-qa-"+suffix(),"Registration QA",at,at).run();
  await registration().setIntakeEnabled(actorContext(), founder, true);
});

describe("WFM-ONB staff self-registration", () => {
  it("requires affirmative consent and leaves historical consent unknown", async () => {
    const historical = await db.prepare("SELECT consent_recorded_at,consent_version FROM workforce_staff_registration_requests WHERE id=?")
      .bind(historicalRequestId).first<{consent_recorded_at:string|null;consent_version:string|null}>();
    expect(historical).toEqual({consent_recorded_at:null,consent_version:null});
    const service = registration();
    const email = uniqueEmail("consent");
    const input = { displayLabel:"Consent Applicant", email, password:"Pino-Staff-2026!", mobile:null, dateOfBirth:null,
      currentAddress:null, governmentIdNumber:null, bankName:null, bankAccountNumber:null, bankAccountHolder:null,
      bankBranch:null, governmentIdFront:null, governmentIdBack:null };
    await expect(service.submitPublic(publicContext(), input)).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
    await expect(service.submitPublic(publicContext(), {...input,consentAccepted:true})).resolves.toEqual({status:"PENDING"});
    const recorded = await db.prepare("SELECT consent_recorded_at,consent_version FROM workforce_staff_registration_requests WHERE email_normalized=?")
      .bind(email).first<{consent_recorded_at:string|null;consent_version:string|null}>();
    expect(recorded?.consent_version).toBe("staff-registration-v1");
    expect(Number.isNaN(Date.parse(recorded?.consent_recorded_at ?? ""))).toBe(false);
  });
  it("fails closed when the BO intake toggle is OFF and can be reopened", async () => {
    const service = registration();
    await service.setIntakeEnabled(actorContext(), founder, false);
    try {
      await expect(service.intakeState()).resolves.toMatchObject({ enabled: false });
      await expect(submitGlobalFixture(service, submission("Closed Staff", uniqueEmail("closed"))))
        .rejects.toMatchObject({ code: "WORKFORCE_STAFF_REGISTRATION_CLOSED" });
    } finally {
      await service.setIntakeEnabled(actorContext(), founder, true);
    }
    await expect(service.intakeState()).resolves.toMatchObject({ enabled: true });
  });
  it("accepts a minimal Staff registration without PII, payroll data, documents, or R2 and preserves approval gate", async () => {
    const service = new StaffRegistrationService(db, TEST_STAFF_PASSWORD_PEPPER);
    const email = uniqueEmail("minimal");
    await expect(submitGlobalFixture(service, {
      selectedCenterId, displayLabel: "Minimal Staff", email, password: "Pino-Staff-2026!",
      mobile: null, dateOfBirth: null, currentAddress: null,
      governmentIdNumber: null, bankName: null, bankAccountNumber: null,
      bankAccountHolder: null, bankBranch: null,
      governmentIdFront: null, governmentIdBack: null,
    })).resolves.toEqual({ status: "PENDING" });
    const pending = (await service.listPending(founder)).find(row => row.email === email);
    expect(pending).toMatchObject({ mobile: null, governmentIdLast4: null, bankAccountLast4: null, documents: { front: false, back: false } });
    const row = await db.prepare(`SELECT pii_ciphertext,government_id_last4,bank_account_last4 FROM workforce_staff_registration_requests WHERE id=?`)
      .bind(pending!.id).first<{pii_ciphertext:string|null;government_id_last4:string|null;bank_account_last4:string|null}>();
    expect(row).toEqual({pii_ciphertext:null,government_id_last4:null,bank_account_last4:null});
    const approved = await service.approve(actorContext(), founder, pending!.id, {
      idempotencyKey:key(),assignments:[{roleId,scopeType:"GLOBAL",scopeId:null}],pinoriaIdentity:staffOnlyIdentity(),
    });
    expect(approved).toMatchObject({status:"APPROVED",authenticationMethod:"LOCAL_PASSWORD"});
  });
  it("rejects incomplete document pairs without requiring either image for minimal registration", async () => {
    const input=submission("One Document",uniqueEmail("one-doc"));
    await expect(submitGlobalFixture(registration(),{...input,governmentIdBack:null}))
      .rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
  });

  it("stores only a PENDING intake and dedupes a repeated public email without identity disclosure", async () => {
    const service = registration();
    const email = uniqueEmail("public");
    const before = await graphCounts();
    await expect(submitGlobalFixture(service, submission("New Staff", email, "0900000000")))
      .resolves.toEqual({ status: "PENDING" });
    await expect(submitGlobalFixture(service, submission("Different Label", email.toUpperCase())))
      .resolves.toEqual({ status: "PENDING" });

    const after = await graphCounts();
    expect(after.staff).toBe(before.staff);
    expect(after.users).toBe(before.users);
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
      head(key: string) { return env.STAFF_DOCUMENTS.head(key); },
    } as unknown as R2Bucket;
    const service = new StaffRegistrationService(db, TEST_STAFF_PASSWORD_PEPPER, TEST_REGISTRATION_PII_KEY, failingBucket);
    const email = uniqueEmail("partial-r2");
    const before = await graphCounts();
    await expect(submitGlobalFixture(service, submission("Partial Upload", email))).rejects.toMatchObject({ code: "PLATFORM_DATABASE_UNAVAILABLE" });
    expect(firstObjectKey).not.toBe("");
    expect(await env.STAFF_DOCUMENTS.head(firstObjectKey)).toBeNull();
    expect(await graphCounts()).toEqual(before);
  });

  it("approves a pending request into Staff + local password Access without Cloudflare identity", async () => {
    const service = registration();
    const email = uniqueEmail("approve");
    await submitGlobalFixture(service, submission("Approved Staff", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();    const idempotencyKey = key();
    const approved = await service.approve(actorContext(), founder, request.id, {
      idempotencyKey,
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
      pinoriaIdentity: staffOnlyIdentity(),
    });
    expect(approved).toMatchObject({
      status: "APPROVED",
      registrationRequestId: request.id,
      accessState: "PROVISIONED_PASSWORD_READY",
      authenticationMethod: "LOCAL_PASSWORD",
    });
    const after = await graphCounts();
    expect(after.staff).toBe(before.staff + 1);
    expect(after.users).toBe(before.users + 1);
    expect(after.assignments).toBe(before.assignments + 1);
    expect(after.pending).toBe(before.pending - 1);
    const login = await new StaffPasswordService(db, TEST_STAFF_PASSWORD_PEPPER).login(actorContext(), {
      loginIdentifier: email,
      password: "Pino-Staff-2026!",
    });
    expect(login.principal).toMatchObject({ userId: approved.userId, externalProvider: "local_password" });
    const identity = await staffIdentity(approved.staffMemberId);
    expect(identity).toMatchObject({ selfStatus: "ACTIVE" });

    const replay = await service.approve(actorContext(), founder, request.id, {
      idempotencyKey,
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
      pinoriaIdentity: staffOnlyIdentity(),
    });
    expect(replay).not.toHaveProperty("initialPin");
    expect(replay).toMatchObject({ status: "APPROVED", userId: approved.userId, staffMemberId: approved.staffMemberId });
    expect(await staffIdentity(approved.staffMemberId)).toEqual(identity);
    expect(await graphCounts()).toEqual(after);
  });
  it("links a newly approved Staff to an existing Student Person when explicitly selected", async () => {
    const service = registration();
    const student = await new StudentProfileService(db).create(actorContext(), {
      displayName: "Staff Learner",
      birthYear: 2016,
      birthMonth: null,
      birthDay: null,
      birthPrecision: "YEAR_ONLY",
    });
    const studentPerson = await new PersonIdentityService(db).ensureForStudent(actorContext(), student.id);
    const studentSelf = await new PinoriaSelfService(db).ensureForPerson(actorContext(), studentPerson.id);
    const email = uniqueEmail("staff-learner");
    await submitGlobalFixture(service, submission("Staff Learner", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const approved = await service.approve(actorContext(), founder, request.id, {
      idempotencyKey: key(),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
      pinoriaIdentity: { mode: "LINK_EXISTING_STUDENT", studentProfileId: student.id },
    });
    expect(await staffIdentity(approved.staffMemberId)).toEqual({
      personId: studentPerson.id,
      pinoriaSelfId: studentSelf.id,
      selfStatus: "ACTIVE",
    });
  });

  it("explicitly links an existing Access user to an existing StaffMember during approval", async () => {
    const service = registration();
    const email = uniqueEmail("existing-link");
    const at = new Date().toISOString();
    const staffMemberId = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, "Existing Staff", "placeholder-"+email, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at),
      db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(createCanonicalId<"access_external_identity">(), userId, `cf-${suffix()}`, email, at, at),
    ]);
    await submitGlobalFixture(service, submission("Existing Access Staff", email, "0909876543"));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();
    const approved = await service.approve(actorContext(), founder, request.id, {
      idempotencyKey: key(),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
      pinoriaIdentity: staffOnlyIdentity(),
      existingStaffMemberId: staffMemberId,
    });
    expect(approved).toMatchObject({ status: "APPROVED", staffMemberId, userId, accessState: "LINKED_EXISTING_ACCESS", authenticationMethod: "EXISTING_ACCESS" });
    const linked = await db.prepare(`SELECT staff_member_id FROM access_users WHERE id=?`).bind(userId).first<{ staff_member_id: string | null }>();
    expect(linked?.staff_member_id).toBe(staffMemberId);
    const after = await graphCounts();
    expect(after.staff).toBe(before.staff);
    expect(after.users).toBe(before.users);
    expect(after.assignments).toBe(before.assignments + 1);
    expect(after.pending).toBe(before.pending - 1);
    expect(await staffIdentity(staffMemberId)).toMatchObject({ selfStatus: "ACTIVE" });
  });

  it("blocks new-user approval when the registration email belongs to an external-only Access user", async () => {
    const service = registration();
    const email = uniqueEmail("external-only");
    const at = new Date().toISOString();
    const userId = createCanonicalId<"access_user">();
    await db.batch([
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at),
      db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(createCanonicalId<"access_external_identity">(), userId, `cf-${suffix()}`, email, at, at),
    ]);
    await submitGlobalFixture(service, submission("External Only", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();
    await expect(service.approve(actorContext(), founder, request.id, {
      idempotencyKey: key(),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
      pinoriaIdentity: staffOnlyIdentity(),
    })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ACCESS_EMAIL_CONFLICT" });
    expect(await graphCounts()).toEqual(before);
  });

  it("binds the explicit Pinoria identity choice into the approval fingerprint", async () => {
    const idempotencyKey = key();
    const requestId = createCanonicalId<"workforce_staff_registration_request">();
    const body = { actorUserId: founder.userId, registrationRequestId: requestId, assignments: [{ roleId, scopeType: "GLOBAL" as const, scopeId: null }] };
    const staffOnly = await commandReplayEvidence({ method: "POST", path: `workforce/staff-registration-requests/${requestId}/approve`, idempotencyKey, body: { ...body, pinoriaIdentity: staffOnlyIdentity() } });
    const learner = await commandReplayEvidence({ method: "POST", path: `workforce/staff-registration-requests/${requestId}/approve`, idempotencyKey, body: { ...body, pinoriaIdentity: { mode: "LINK_EXISTING_STUDENT", studentProfileId: createCanonicalId<"student_profile">() } } });
    expect(learner.requestFingerprint).not.toBe(staffOnly.requestFingerprint);
  });

  it("fails closed when existing Access is already linked to another StaffMember", async () => {
    const service = registration();
    const email = uniqueEmail("linked-access-conflict");
    const at = new Date().toISOString();
    const selectedStaff = createCanonicalId<"staff_member">();
    const otherStaff = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(selectedStaff, "Selected Staff", "selected-"+email, at, at),
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(otherStaff, "Other Staff", "other-"+email, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, otherStaff, at, at),
      db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(createCanonicalId<"access_external_identity">(), userId, `cf-${suffix()}`, email, at, at),
    ]);
    await submitGlobalFixture(service, submission("Conflict Existing Access", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();
    await expect(service.approve(actorContext(), founder, request.id, {
      idempotencyKey: key(),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
      pinoriaIdentity: staffOnlyIdentity(),
      existingStaffMemberId: selectedStaff,
    })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ACCESS_LINK_CONFLICT" });
    expect(await graphCounts()).toEqual(before);
    const pending = (await service.listPending(founder)).find((item) => item.id === request.id);
    expect(pending).toBeTruthy();
  });

  it("fails closed when selected StaffMember is already linked to another Access user", async () => {
    const service = registration();
    const email = uniqueEmail("staff-link-conflict");
    const at = new Date().toISOString();
    const selectedStaff = createCanonicalId<"staff_member">();
    const registrationUser = createCanonicalId<"access_user">();
    const otherUser = createCanonicalId<"access_user">();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(selectedStaff, "Selected Staff", "selected-"+email, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(registrationUser, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(otherUser, selectedStaff, at, at),
      db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(createCanonicalId<"access_external_identity">(), registrationUser, `cf-${suffix()}`, email, at, at),
    ]);
    await submitGlobalFixture(service, submission("Conflict Existing Staff", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();
    await expect(service.approve(actorContext(), founder, request.id, {
      idempotencyKey: key(),
      assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
      pinoriaIdentity: staffOnlyIdentity(),
      existingStaffMemberId: selectedStaff,
    })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ACCESS_LINK_CONFLICT" });
    expect(await graphCounts()).toEqual(before);
    const pending = (await service.listPending(founder)).find((item) => item.id === request.id);
    expect(pending).toBeTruthy();
  });

  it("rejects a request without creating canonical Staff or Access state", async () => {
    const service = registration();
    const email = uniqueEmail("reject");
    await submitGlobalFixture(service, submission("Rejected Staff", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    const before = await graphCounts();
    await expect(service.reject(actorContext(), founder, request.id, { idempotencyKey: key(), reason: "Không còn nhu cầu cấp quyền" }))
      .resolves.toEqual({ registrationRequestId: request.id, status: "REJECTED" });
    const after = await graphCounts();
    expect(after.staff).toBe(before.staff);
    expect(after.users).toBe(before.users);
    expect(after.assignments).toBe(before.assignments);
    expect(after.pending).toBe(before.pending - 1);
  });

  it("fails closed when a reviewed request is reused with a fresh review command", async () => {
    const service = registration();
    const email = uniqueEmail("stale");
    await submitGlobalFixture(service, submission("Stale Review", email));
    const request = (await service.listPending(founder)).find((item) => item.email === email)!;
    await service.reject(actorContext(), founder, request.id, { idempotencyKey: key(), reason: "Duplicate candidate" });
    const before = await graphCounts();
    await expect(service.approve(actorContext(), founder, request.id, {
      idempotencyKey: key(), assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }],
      pinoriaIdentity: staffOnlyIdentity(),
    })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect(await graphCounts()).toEqual(before);
  });
});
function submission(displayLabel: string, email: string, mobile = "0900000000") {
  const front = new Uint8Array([1, 2, 3, 4]).buffer;
  const back = new Uint8Array([5, 6, 7, 8]).buffer;
  return {
    selectedCenterId, displayLabel, email, password: "Pino-Staff-2026!", mobile, dateOfBirth: "1995-05-15", currentAddress: "Can Tho, Viet Nam",
    governmentIdNumber: "079123456789", bankName: "Vietcombank", bankAccountNumber: "1234567890",
    bankAccountHolder: displayLabel.toUpperCase(), bankBranch: null,
    governmentIdFront: { fileName: "cccd-front.jpg", mimeType: "image/jpeg" as const, byteSize: front.byteLength, body: front },
    governmentIdBack: { fileName: "cccd-back.jpg", mimeType: "image/jpeg" as const, byteSize: back.byteLength, body: back },
  };
}
function registration() { return new StaffRegistrationService(db, TEST_STAFF_PASSWORD_PEPPER, TEST_REGISTRATION_PII_KEY, env.STAFF_DOCUMENTS); }
async function submitGlobalFixture(service: StaffRegistrationService, input: StaffRegistrationSubmissionInput) {
  const globalInput = { ...input };
  delete globalInput.selectedCenterId;
  return service.submitPublic(publicContext(), { ...globalInput, consentAccepted: true });
}
function publicContext() { return asPublicAnonymousRequestContext(createRequestContext("development")); }
function actorContext(): RequestContext {
  return {
    ...createRequestContext("development"),
    actor: founder ? { actorType: "user", actorId: founder.userId, subject: founder.externalSubject, email: founder.email } : undefined,
  } as RequestContext;
}
function suffix(): string { return crypto.randomUUID().replaceAll("-", "").slice(0, 12); }
function key(): string { return `registration-idem-${crypto.randomUUID()}`; }
function uniqueEmail(prefix: string): string { return `${prefix}-${suffix()}@pino.invalid`; }
function staffOnlyIdentity() { return { mode: "CREATE_STAFF_ONLY_PERSON" } as const; }

async function staffIdentity(staffMemberId: CanonicalId<"staff_member">) {
  return db.prepare(`SELECT l.person_id personId,s.id pinoriaSelfId,s.status selfStatus\n    FROM person_staff_member_links l\n    JOIN pinoria_selfs s ON s.person_id=l.person_id\n    WHERE l.staff_member_id=?`).bind(staffMemberId)
    .first<{ personId: string; pinoriaSelfId: string; selfStatus: string }>();
}

async function graphCounts() {
  const row = await db.prepare(`SELECT
    (SELECT count(*) FROM workforce_staff_members) staff,
    (SELECT count(*) FROM access_users) users,    (SELECT count(*) FROM access_role_assignments) assignments,
    (SELECT count(*) FROM workforce_staff_registration_requests WHERE status='PENDING') pending`)
    .first<{ staff: number; users: number; assignments: number; pending: number }>();  return {
    staff: Number(row!.staff),
    users: Number(row!.users),    assignments: Number(row!.assignments),
    pending: Number(row!.pending),
  };
}
