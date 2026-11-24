import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { asParentRequestContext, createRequestContext } from "../src/app/request-context";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { deriveParentOtpVerifier, ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import type { ParentOtpDeliveryPort } from "../src/modules/identity/application/parent-otp-delivery-port";
import { ParentStudentAccessService } from "../src/modules/identity/application/parent-student-access-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { PARENT_OTP_MAX_ATTEMPTS, PARENT_OTP_PBKDF2_ITERATIONS } from "../src/modules/identity/domain/parent-auth";
import { LocalParentOtpDeliveryAdapter } from "../src/modules/identity/infrastructure/otp/local-parent-otp-delivery-adapter";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-08-24T00:00:00.000Z";
const context = () => createRequestContext("development");

describe("F1C2A Parent OTP challenge", () => {
  it("matches the standard PBKDF2-HMAC-SHA-256 vector at 100000 iterations", async () => {
    const salt = Uint8Array.from({ length: 16 }, (_, index) => index);
    const verifier = await deriveParentOtpVerifier("123456", salt, PARENT_OTP_PBKDF2_ITERATIONS);
    expect(hex(verifier)).toBe("3e3d2422f00f2cc1d1bad045819bfb8360117d59c588035c4294f3403ac097a5");
    expect(verifier).toHaveLength(32);
  });

  it("persists a salted expensive verifier, delivers only through the port, and supersedes the prior challenge", async () => {
    const f = await fixture("challenge");
    const first = await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: `0${f.contact.slice(3)}`, effectiveAt: at });
    const firstDelivery = f.delivery.latest()!;
    const row = await db.prepare("SELECT * FROM parent_auth_challenges WHERE id=?").bind(first.challengeId).first<Record<string, unknown>>();
    expect(first.expiresAt).toBe("2026-08-24T00:15:00.000Z");
    expect(firstDelivery.otpCode).toMatch(/^\d{6}$/);
    expect(row).toMatchObject({ attempt_count: 0, max_attempts: 5, verifier_algorithm: "PBKDF2-HMAC-SHA-256", verifier_iterations: PARENT_OTP_PBKDF2_ITERATIONS });
    expect(String(row?.otp_verifier)).toHaveLength(43);
    expect(String(row?.otp_salt)).toHaveLength(22);
    expect(row?.otp_verifier).not.toBe(firstDelivery.otpCode);
    expect(JSON.stringify(row)).not.toContain(firstDelivery.otpCode);

    const second = await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: f.contact, effectiveAt: "2026-08-24T00:01:00.000Z" });
    expect(second.challengeId).not.toBe(first.challengeId);
    expect(await db.prepare("SELECT cancelled_at,cancellation_reason FROM parent_auth_challenges WHERE id=?").bind(first.challengeId).first())
      .toEqual({ cancelled_at: "2026-08-24T00:01:00.000Z", cancellation_reason: "SUPERSEDED" });
    expect(await db.prepare("SELECT count(*) count FROM parent_auth_challenges WHERE parent_contact_identifier_id=? AND consumed_at IS NULL AND cancelled_at IS NULL").bind(f.contactId).first())
      .toEqual({ count: 1 });
  });

  it("returns the same bounded handle shape for unknown, retired, and inactive contacts without creating identity", async () => {
    const delivery = new LocalParentOtpDeliveryAdapter("development");
    const auth = new ParentAuthService(db, delivery);
    const before = await identityCounts();
    const challengesBefore = await count("parent_auth_challenges");
    const unknown = await auth.startParentAuthChallenge(context(), { identifierType: "EMAIL", contactValue: "unknown@example.com", effectiveAt: at });
    expect(unknown.challengeId).toMatch(/-7/);
    expect(unknown.expiresAt).toBe("2026-08-24T00:15:00.000Z");
    expect(delivery.deliveries).toHaveLength(0);
    expect(await count("parent_auth_challenges")).toBe(challengesBefore);
    expect(await identityCounts()).toEqual(before);

    const f = await fixture("retired", "EMAIL", "retired@example.com");
    await f.parents.retireContact(context(), f.contactId);
    const retired = await f.auth.startParentAuthChallenge(context(), { identifierType: "EMAIL", contactValue: "retired@example.com", effectiveAt: at });
    expect(Object.keys(retired).sort()).toEqual(Object.keys(unknown).sort());
    expect(f.delivery.deliveries).toHaveLength(0);
    await f.parents.update(context(), f.parent.id, { status: "INACTIVE", displayName: f.parent.displayName, expectedVersion: 1 });
    expect((await f.auth.startParentAuthChallenge(context(), { identifierType: "EMAIL", contactValue: "retired@example.com", effectiveAt: at })))
      .toEqual(expect.objectContaining({ expiresAt: unknown.expiresAt }));
  });

  it("cancels a persisted challenge when delivery fails", async () => {
    const parents = new ParentUserService(db, () => new Date(at));
    const parent = await parents.create(context(), { contacts: [{ identifierType: "EMAIL", value: "delivery-fail@example.com" }] });
    const contactId = (await parents.listContacts(parent.id))[0]!.id;
    const sessionsBefore = await count("parent_auth_sessions");
    const auth = new ParentAuthService(db, new FailingDelivery());
    await expect(auth.startParentAuthChallenge(context(), { identifierType: "EMAIL", contactValue: "delivery-fail@example.com", effectiveAt: at }))
      .rejects.toMatchObject({ code: "PARENT_AUTH_DELIVERY_FAILED" });
    expect(await db.prepare("SELECT cancelled_at,cancellation_reason FROM parent_auth_challenges WHERE parent_contact_identifier_id=?").bind(contactId).first())
      .toEqual({ cancelled_at: at, cancellation_reason: "DELIVERY_FAILED" });
    expect(await count("parent_auth_sessions")).toBe(sessionsBefore);
  });

  it("increments each failed attempt atomically, exhausts at five, and rejects expired or superseded challenges", async () => {
    const f = await fixture("failures");
    const challenge = await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: f.contact, effectiveAt: at });
    const wrongOtp = f.delivery.latest()!.otpCode === "999999" ? "000000" : "999999";
    for (let attempt = 1; attempt < PARENT_OTP_MAX_ATTEMPTS; attempt += 1) {
      await expect(f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: wrongOtp, effectiveAt: at }))
        .rejects.toMatchObject({ code: "PARENT_AUTH_CHALLENGE_INVALID" });
      expect(await db.prepare("SELECT attempt_count FROM parent_auth_challenges WHERE id=?").bind(challenge.challengeId).first()).toEqual({ attempt_count: attempt });
    }
    await expect(f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: wrongOtp, effectiveAt: at }))
      .rejects.toMatchObject({ code: "PARENT_AUTH_CHALLENGE_ATTEMPTS_EXCEEDED" });
    expect(await db.prepare("SELECT attempt_count,cancellation_reason FROM parent_auth_challenges WHERE id=?").bind(challenge.challengeId).first())
      .toEqual({ attempt_count: 5, cancellation_reason: "ATTEMPTS_EXCEEDED" });
    expect(await count("parent_auth_sessions")).toBe(0);

    const expired = await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: f.contact, effectiveAt: "2026-08-24T01:00:00.000Z" });
    await expect(f.auth.verifyParentAuthChallenge(context(), { challengeId: expired.challengeId, otpCode: f.delivery.latest()!.otpCode, effectiveAt: "2026-08-24T01:15:00.000Z" }))
      .rejects.toMatchObject({ code: "PARENT_AUTH_CHALLENGE_EXPIRED" });
    const superseded = await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: f.contact, effectiveAt: "2026-08-24T02:00:00.000Z" });
    const oldOtp = f.delivery.latest()!.otpCode;
    await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: f.contact, effectiveAt: "2026-08-24T02:01:00.000Z" });
    await expect(f.auth.verifyParentAuthChallenge(context(), { challengeId: superseded.challengeId, otpCode: oldOtp, effectiveAt: "2026-08-24T02:02:00.000Z" }))
      .rejects.toMatchObject({ code: "PARENT_AUTH_CHALLENGE_INVALID" });
  });

  it("accepts just before the fifteen-minute boundary and expires at equality", async () => {
    const before = await fixture("ttl-before");
    const valid = await before.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: before.contact, effectiveAt: "2026-08-24T03:00:00.000Z" });
    await expect(before.auth.verifyParentAuthChallenge(context(), {
      challengeId: valid.challengeId,
      otpCode: before.delivery.latest()!.otpCode,
      effectiveAt: "2026-08-24T03:14:59.999Z",
    })).resolves.toMatchObject({ principal: { principalType: "PARENT_USER" } });

    const equality = await fixture("ttl-equality");
    const expired = await equality.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: equality.contact, effectiveAt: "2026-08-24T04:00:00.000Z" });
    await expect(equality.auth.verifyParentAuthChallenge(context(), {
      challengeId: expired.challengeId,
      otpCode: equality.delivery.latest()!.otpCode,
      effectiveAt: "2026-08-24T04:15:00.000Z",
    })).rejects.toMatchObject({ code: "PARENT_AUTH_CHALLENGE_EXPIRED" });
  });

  it("requires a new challenge for a preserved 210000-iteration verifier without invoking PBKDF2", async () => {
    const f = await fixture("legacy-iterations");
    const challengeId = createCanonicalId<"parent_auth_challenge">(Date.parse(at));
    await db.prepare(`INSERT INTO parent_auth_challenges(
      id,parent_user_id,parent_contact_identifier_id,otp_verifier,otp_salt,verifier_algorithm,verifier_iterations,
      attempt_count,max_attempts,issued_at,expires_at,created_at,version
    ) VALUES(?,?,?,?,?,'PBKDF2-HMAC-SHA-256',210000,0,5,?,?,?,1)`).bind(
      challengeId, f.parent.id, f.contactId, "A".repeat(43), "B".repeat(22), at, "2026-08-24T00:15:00.000Z", at,
    ).run();
    const before = await db.prepare("SELECT * FROM parent_auth_challenges WHERE id=?").bind(challengeId).first();
    await expect(f.auth.verifyParentAuthChallenge(context(), { challengeId, otpCode: "123456", effectiveAt: at }))
      .rejects.toMatchObject({ code: "PARENT_AUTH_RETRY_REQUIRES_NEW_CHALLENGE" });
    expect(await db.prepare("SELECT * FROM parent_auth_challenges WHERE id=?").bind(challengeId).first()).toEqual(before);
  });
});

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("F1C2A Parent session", () => {
  it("consumes once, verifies only the exact contact, returns a 256-bit token once, and stores only its hash", async () => {
    const f = await fixture("success", "EMAIL", "success@example.com");
    const challenge = await f.auth.startParentAuthChallenge(context(), { identifierType: "EMAIL", contactValue: f.contact, effectiveAt: at });
    const otp = f.delivery.latest()!.otpCode;
    const issued = await f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: otp, effectiveAt: "2026-08-24T00:02:00.000Z" });
    expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.expiresAt).toBe("2026-11-22T00:02:00.000Z");
    expect(issued.principal).toMatchObject({ principalType: "PARENT_USER", parentUserId: f.parent.id });
    const session = await db.prepare("SELECT token_hash,issued_at,expires_at FROM parent_auth_sessions WHERE id=?").bind(issued.principal.sessionId).first<{ token_hash: string; issued_at: string; expires_at: string }>();
    expect(session?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(session?.token_hash).not.toBe(issued.token);
    expect(JSON.stringify(session)).not.toContain(issued.token);
    expect(await db.prepare("SELECT consumed_at FROM parent_auth_challenges WHERE id=?").bind(challenge.challengeId).first()).toEqual({ consumed_at: "2026-08-24T00:02:00.000Z" });
    expect((await f.parents.listContacts(f.parent.id))[0]?.verifiedAt).toBe("2026-08-24T00:02:00.000Z");
    await expect(f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: otp, effectiveAt: "2026-08-24T00:03:00.000Z" }))
      .rejects.toMatchObject({ code: "PARENT_AUTH_RETRY_REQUIRES_NEW_CHALLENGE" });
    expect(await countWhere("parent_auth_sessions", "source_auth_challenge_id", challenge.challengeId)).toBe(1);
    const audit = await db.prepare("SELECT actor_type,actor_id,payload_json FROM audit_events WHERE action='identity.parent_session_issued' AND subject_id=?").bind(issued.principal.sessionId).first<{ actor_type: string; actor_id: string | null; payload_json: string }>();
    expect(audit).toMatchObject({ actor_type: "system", actor_id: null });
    expect(audit?.payload_json).not.toContain(otp);
    expect(audit?.payload_json).not.toContain(issued.token);
    expect(audit?.payload_json).not.toContain(session!.token_hash);
  });

  it("allows multiple sessions, validates without sliding mutation, and revokes only the authenticated session with replay", async () => {
    const f = await fixture("multi");
    const first = await login(f, "2026-08-24T00:01:00.000Z");
    const second = await login(f, "2026-08-24T00:03:00.000Z");
    expect(first.token).not.toBe(second.token);
    expect(await countWhere("parent_auth_sessions", "parent_user_id", f.parent.id)).toBe(2);
    const before = await db.prepare("SELECT expires_at,version FROM parent_auth_sessions WHERE id=?").bind(first.principal.sessionId).first();
    expect(await f.auth.validateParentSession(first.token, "2026-08-25T00:00:00.000Z")).toEqual(first.principal);
    expect(await db.prepare("SELECT expires_at,version FROM parent_auth_sessions WHERE id=?").bind(first.principal.sessionId).first()).toEqual(before);

    const parentContext = asParentRequestContext(context(), { actorId: first.principal.parentUserId, sessionId: first.principal.sessionId });
    const replay = replayEvidence("logout");
    const revoked = await f.auth.revokeParentSession(parentContext, first.principal, { ...replay, effectiveAt: "2026-08-25T00:00:00.000Z", reason: "Parent logout" });
    expect(await f.auth.revokeParentSession(parentContext, first.principal, { ...replay, effectiveAt: "2026-08-25T00:00:00.000Z", reason: "Parent logout" })).toEqual(revoked);
    await expect(f.auth.validateParentSession(first.token, "2026-08-25T00:00:00.001Z")).rejects.toMatchObject({ code: "PARENT_AUTH_SESSION_REVOKED" });
    expect(await f.auth.validateParentSession(second.token, "2026-08-25T00:00:00.001Z")).toEqual(second.principal);
    expect(await db.prepare("SELECT actor_type,actor_id FROM audit_events WHERE action='identity.parent_session_revoked' AND subject_id=?").bind(first.principal.sessionId).first())
      .toEqual({ actor_type: "parent_user", actor_id: f.parent.id });
  });

  it("rejects unknown, expired, revoked, and inactive-Parent sessions while contact retirement does not move an established session", async () => {
    const f = await fixture("validation");
    const issued = await login(f, "2026-08-24T00:01:00.000Z");
    await expect(f.auth.validateParentSession("x".repeat(43), at)).rejects.toMatchObject({ code: "PARENT_AUTH_SESSION_INVALID" });
    await expect(f.auth.validateParentSession(issued.token, issued.expiresAt)).rejects.toMatchObject({ code: "PARENT_AUTH_SESSION_EXPIRED" });
    await f.parents.retireContact(context(), f.contactId);
    const replacement = await f.parents.create(context(), { contacts: [{ identifierType: "PHONE", value: f.contact }] });
    expect((await f.auth.validateParentSession(issued.token, "2026-08-25T00:00:00.000Z")).parentUserId).toBe(f.parent.id);
    const challenge = await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: f.contact, effectiveAt: "2026-08-25T00:00:00.000Z" });
    const replacementSession = await f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: f.delivery.latest()!.otpCode, effectiveAt: "2026-08-25T00:01:00.000Z" });
    expect(replacementSession.principal.parentUserId).toBe(replacement.id);
    await f.parents.update(context(), f.parent.id, { displayName: f.parent.displayName, status: "INACTIVE", expectedVersion: 1 });
    await expect(f.auth.validateParentSession(issued.token, "2026-08-25T00:02:00.000Z")).rejects.toMatchObject({ code: "PARENT_AUTH_SESSION_INVALID" });
  });

  it("allows only one successful concurrent verification for a challenge", async () => {
    const f = await fixture("concurrent");
    const challenge = await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: f.contact, effectiveAt: at });
    const otp = f.delivery.latest()!.otpCode;
    const results = await Promise.allSettled([
      f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: otp, effectiveAt: "2026-08-24T00:01:00.000Z" }),
      f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: otp, effectiveAt: "2026-08-24T00:01:00.000Z" }),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(await countWhere("parent_auth_sessions", "source_auth_challenge_id", challenge.challengeId)).toBe(1);
  });

  it("serializes concurrent failed attempts without losing increments", async () => {
    const f = await fixture("concurrent-failures");
    const challenge = await f.auth.startParentAuthChallenge(context(), { identifierType: "PHONE", contactValue: f.contact, effectiveAt: at });
    const wrongOtp = f.delivery.latest()!.otpCode === "999999" ? "000000" : "999999";
    const results = await Promise.allSettled(Array.from({ length: PARENT_OTP_MAX_ATTEMPTS }, () =>
      f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: wrongOtp, effectiveAt: at })));
    expect(results).toHaveLength(PARENT_OTP_MAX_ATTEMPTS);
    expect(results.every(({ status }) => status === "rejected")).toBe(true);
    expect(await db.prepare("SELECT attempt_count,cancellation_reason FROM parent_auth_challenges WHERE id=?").bind(challenge.challengeId).first())
      .toEqual({ attempt_count: PARENT_OTP_MAX_ATTEMPTS, cancellation_reason: "ATTEMPTS_EXCEEDED" });
    expect(await countWhere("parent_auth_sessions", "source_auth_challenge_id", challenge.challengeId)).toBe(0);
  });
});

describe("F1C2A Parent to Student authorization", () => {
  it("authorizes every effective Guardian, returns all and only accessible active Students, and honors half-open ends", async () => {
    const students = new StudentProfileService(db, () => new Date(at));
    const parents = new ParentUserService(db, () => new Date(at));
    const guardians = new GuardianRelationshipService(db, () => new Date(at));
    const access = new ParentStudentAccessService(db);
    const primary = await parents.create(context(), { displayName: "Primary" });
    const otherGuardian = await parents.create(context(), { displayName: "Other" });
    const unrelated = await parents.create(context(), { displayName: "Unrelated" });
    const first = await students.create(context(), { displayName: "First", birthYear: 2018, birthMonth: 1, birthDay: null, birthPrecision: "YEAR_MONTH" });
    const second = await students.create(context(), { displayName: "Second", birthYear: 2019, birthMonth: 2, birthDay: null, birthPrecision: "YEAR_MONTH" });
    const future = await students.create(context(), { displayName: "Future", birthYear: 2020, birthMonth: 3, birthDay: null, birthPrecision: "YEAR_MONTH" });
    const hidden = await students.create(context(), { displayName: "Hidden", birthYear: 2021, birthMonth: 4, birthDay: null, birthPrecision: "YEAR_MONTH" });
    await guardians.create(context(), { studentId: first.id, parentUserId: primary.id, relationshipType: "PARENT", isPrimaryGuardian: true, effectiveFrom: "2026-01-01T00:00:00.000Z", effectiveUntilExclusive: "2026-09-01T00:00:00.000Z" });
    await guardians.create(context(), { studentId: first.id, parentUserId: otherGuardian.id, relationshipType: "GUARDIAN", isPrimaryGuardian: false, effectiveFrom: "2026-01-01T00:00:00.000Z" });
    await guardians.create(context(), { studentId: second.id, parentUserId: primary.id, relationshipType: "OTHER", isPrimaryGuardian: false, effectiveFrom: "2026-01-01T00:00:00.000Z" });
    await guardians.create(context(), { studentId: future.id, parentUserId: primary.id, relationshipType: "PARENT", isPrimaryGuardian: false, effectiveFrom: "2027-01-01T00:00:00.000Z" });

    expect(await access.requireParentCanAccessStudent(primary.id, first.id, "2026-08-31T23:59:59.999Z")).toMatchObject({ id: first.id });
    expect(await access.requireParentCanAccessStudent(otherGuardian.id, first.id, at)).toMatchObject({ id: first.id });
    await expect(access.requireParentCanAccessStudent(primary.id, first.id, "2026-09-01T00:00:00.000Z")).rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    await expect(access.requireParentCanAccessStudent(primary.id, future.id, at)).rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    await expect(access.requireParentCanAccessStudent(primary.id, hidden.id, at)).rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    await expect(access.requireParentCanAccessStudent(unrelated.id, second.id, at)).rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    expect((await access.listStudentsAccessibleToParent(primary.id, at)).map(({ id }) => id)).toEqual([first.id, second.id]);
  });

  it("unions only the same-Person active Student with current Guardian access and revalidates protected requests", async () => {
    const students = new StudentProfileService(db, () => new Date(at));
    const parents = new ParentUserService(db, () => new Date(at));
    const guardians = new GuardianRelationshipService(db, () => new Date(at));
    const access = new ParentStudentAccessService(db);
    const parent = await parents.create(context(), { displayName: "Person Student" });
    const person = await db.prepare("SELECT person_id FROM parent_user_identity_view WHERE id=?")
      .bind(parent.id).first<{ person_id: string | null }>();
    expect(person?.person_id).toBeTruthy();

    const personStudentId = createCanonicalId<"student_profile">();
    await db.batch([
      db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)")
        .bind(personStudentId, at, at),
      db.prepare("INSERT INTO person_student_profile_explicit_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)")
        .bind(personStudentId, person!.person_id, at),
    ]);
    const sameNameOtherPerson = await students.create(context(), { displayName: "Person Student", birthYear: 2018, birthMonth: 1, birthDay: null, birthPrecision: "YEAR_MONTH" });
    const guardianOnly = await students.create(context(), { displayName: "Guardian Student", birthYear: 2019, birthMonth: 2, birthDay: null, birthPrecision: "YEAR_MONTH" });
    const inactiveGuardianStudent = await students.create(context(), { displayName: "Inactive Guardian Student", birthYear: 2020, birthMonth: 3, birthDay: null, birthPrecision: "YEAR_MONTH" });

    await guardians.create(context(), { studentId: personStudentId, parentUserId: parent.id, relationshipType: "PARENT", isPrimaryGuardian: false, effectiveFrom: "2026-01-01T00:00:00.000Z" });
    await guardians.create(context(), { studentId: guardianOnly.id, parentUserId: parent.id, relationshipType: "GUARDIAN", isPrimaryGuardian: false, effectiveFrom: "2026-01-01T00:00:00.000Z" });
    const inactiveRelationship = await guardians.create(context(), { studentId: inactiveGuardianStudent.id, parentUserId: parent.id, relationshipType: "GUARDIAN", isPrimaryGuardian: false, effectiveFrom: "2026-01-01T00:00:00.000Z" });
    await db.prepare("UPDATE guardian_relationships SET status='ENDED',effective_until_exclusive='2027-01-01T00:00:00.000Z' WHERE id=?").bind(inactiveRelationship.id).run();

    expect((await access.requireParentCanAccessStudent(parent.id, personStudentId, at)).id).toBe(personStudentId);
    expect((await access.requireParentCanAccessStudent(parent.id, guardianOnly.id, at)).id).toBe(guardianOnly.id);
    await expect(access.requireParentCanAccessStudent(parent.id, sameNameOtherPerson.id, at)).rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    await expect(access.requireParentCanAccessStudent(parent.id, inactiveGuardianStudent.id, at)).rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    expect((await access.listStudentsAccessibleToParent(parent.id, at)).map(({ id }) => id)).toEqual([guardianOnly.id, personStudentId]);

    await db.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").bind(personStudentId).run();
    await expect(access.requireParentCanAccessStudent(parent.id, personStudentId, at)).rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    expect((await access.listStudentsAccessibleToParent(parent.id, at)).map(({ id }) => id)).toEqual([guardianOnly.id]);
  });
});

describe("F1C2A persistence guards", () => {
  it("preserves active-contact uniqueness and immutable challenge/session history", async () => {
    const f = await fixture("guards");
    const other = await f.parents.create(context(), {});
    await expect(f.parents.addContact(context(), other.id, { identifierType: "PHONE", value: f.contact })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    const issued = await login(f, "2026-08-24T00:01:00.000Z");
    await expect(db.prepare("DELETE FROM parent_auth_challenges WHERE id=?").bind((await db.prepare("SELECT source_auth_challenge_id id FROM parent_auth_sessions WHERE id=?").bind(issued.principal.sessionId).first<{ id: string }>())!.id).run()).rejects.toThrow(/IMMUTABLE/);
    await expect(db.prepare("DELETE FROM parent_auth_sessions WHERE id=?").bind(issued.principal.sessionId).run()).rejects.toThrow(/IMMUTABLE/);
    await expect(db.prepare("UPDATE parent_auth_sessions SET token_hash=? WHERE id=?").bind("a".repeat(64), issued.principal.sessionId).run()).rejects.toThrow(/IMMUTABLE/);
  });
});

interface Fixture {
  auth: ParentAuthService;
  delivery: LocalParentOtpDeliveryAdapter;
  parents: ParentUserService;
  parent: Awaited<ReturnType<ParentUserService["create"]>>;
  contactId: CanonicalId<"parent_contact_identifier">;
  contact: string;
}

async function fixture(seed: string, identifierType: "PHONE" | "EMAIL" = "PHONE", contactValue?: string): Promise<Fixture> {
  const contact = contactValue ?? uniquePhone();
  const parents = new ParentUserService(db, () => new Date(at));
  const parent = await parents.create(context(), { displayName: `Parent ${seed}`, contacts: [{ identifierType, value: contact, isPrimary: true }] });
  const contactId = (await parents.listContacts(parent.id))[0]!.id;
  const delivery = new LocalParentOtpDeliveryAdapter("development");
  return { auth: new ParentAuthService(db, delivery), delivery, parents, parent, contactId, contact };
}

async function login(f: Fixture, verifiedAt: string) {
  const challengeAt = new Date(Date.parse(verifiedAt) - 60_000).toISOString();
  const challenge = await f.auth.startParentAuthChallenge(context(), { identifierType: f.contact.includes("@") ? "EMAIL" : "PHONE", contactValue: f.contact, effectiveAt: challengeAt });
  return f.auth.verifyParentAuthChallenge(context(), { challengeId: challenge.challengeId, otpCode: f.delivery.latest()!.otpCode, effectiveAt: verifiedAt });
}

class FailingDelivery implements ParentOtpDeliveryPort {
  deliver(): Promise<void> { return Promise.reject(new Error("provider unavailable")); }
}

function replayEvidence(seed: string) {
  const value = seed.codePointAt(0)!.toString(16).padStart(2, "0").repeat(32);
  return { idempotencyKeyHash: value, requestFingerprint: value.split("").reverse().join("") };
}

let phoneSequence = 10_000_000;
function uniquePhone(): string { return `+849${phoneSequence++}`; }

async function count(table: string): Promise<number> {
  return Number((await db.prepare(`SELECT count(*) count FROM ${table}`).first<{ count: number }>())?.count ?? 0);
}

async function countWhere(table: string, column: string, value: string): Promise<number> {
  return Number((await db.prepare(`SELECT count(*) count FROM ${table} WHERE ${column}=?`).bind(value).first<{ count: number }>())?.count ?? 0);
}

async function identityCounts() {
  return { parents: await count("parent_users"), students: await count("student_profiles"), guardians: await count("guardian_relationships"), memberships: await count("house_memberships") };
}
