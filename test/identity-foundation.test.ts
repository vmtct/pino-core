import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { GuardianService } from "../src/modules/identity/application/guardian-service";
import { ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import { PromotionService } from "../src/modules/identity/application/promotion-service";
import { TrialService } from "../src/modules/identity/application/trial-service";
import type { AttendanceEvidencePort } from "../src/modules/identity/application/attendance-evidence";
import { SubmitPublicRegistration } from "../src/modules/intake/application/submit-public-registration";
import { PublicRegistrationRepository } from "../src/modules/intake/infrastructure/d1/public-registration-repository";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { RegistrationService } from "../src/modules/delivery/application/registration-service";
import { RegistrationLifecycleService } from "../src/modules/delivery/application/lifecycle-service";
import { AttendanceService } from "../src/modules/delivery/application/attendance-service";

const db = env.DB;
const context = () => createRequestContext("development");
const evidencePort: AttendanceEvidencePort = {
  get(reference, studentId) {
    if (reference.startsWith("pre-")) return Promise.resolve({ reference, type: "registration", provenance: "test", studentId, occurredAt: "2026-08-13T16:30:00.000Z", attended: false, onPremise: true, trialEligible: true });
    return Promise.resolve({ reference, type: "attendance_confirmation", provenance: "test-fixture", studentId, occurredAt: "2026-08-13T17:30:00.000Z", attended: true, onPremise: true, trialEligible: true });
  },
};

async function registration(phone = "0912345678") {
  return new SubmitPublicRegistration(new PublicRegistrationRepository(db), new AuditRepository(db), new D1AtomicWriter(db)).execute({ contactName: "Synthetic Guardian", contactPhone: phone, childName: "Synthetic Child", childDateOfBirth: "2018-04-05" }, context());
}

async function promoted(phone = "0912345678") {
  const now = new Date("2031-01-01T00:00:00.000Z");
  const sessionId = await new SessionService(db).createSession(context(), { startsAt: "2031-01-03T00:00:00.000Z", endsAt: "2031-01-03T01:00:00.000Z", bookingOpensAt: "2030-12-31T00:00:00.000Z", bookingClosesAt: "2031-01-02T23:00:00.000Z", capacity: 1, status: "open" }, now);
  const lead = await new RegistrationService(db).submit(context(), { sessionId, contactName: "Synthetic Guardian", phone, childName: "Synthetic Child", childDateOfBirth: "2018-04-05" }, `identity-${phone}-${sessionId}`, now);
  await new RegistrationLifecycleService(db).execute(context(), lead.id, "confirm", `confirm-${lead.id}`, new Date("2031-01-01T01:00:00.000Z"));
  const result = await new AttendanceService(db).record(context(), { registrationId: lead.id, status: "attended", occurredAt: "2031-01-03T00:00:00.000Z", onPremise: true, provenanceType: "test-fixture", provenanceReference: `attended-${lead.id}`, parent: { kind: "create" }, student: { kind: "create" }, guardian: { kind: "create", relationshipKind: "mother" } }, `attendance-${lead.id}`, new Date("2031-01-03T00:00:00.000Z"));
  return { parentId: parseCanonicalId<"parent">((await db.prepare(`SELECT parent_id FROM identity_promotions WHERE id=?`).bind(result.promotionId).first<{parent_id:string}>())!.parent_id), studentId: result.studentId!, relationshipId: parseCanonicalId<"guardian_relationship">((await db.prepare(`SELECT guardian_relationship_id FROM identity_promotions WHERE id=?`).bind(result.promotionId).first<{guardian_relationship_id:string}>())!.guardian_relationship_id), promotionId: result.promotionId! };
}

describe("identity foundation", () => {
  it("keeps public registrations pre-canonical and audits submission", async () => {
    const lead = await registration("0901234567");
    expect(lead.status).toBe("submitted");
    expect(isCanonicalId(lead.id)).toBe(true);
    expect(lead.id).not.toContain("0901234567");
    const counts = await db.prepare(`SELECT (SELECT count(*) FROM parents) parents, (SELECT count(*) FROM students) students, (SELECT count(*) FROM audit_events WHERE subject_id = ?) audits`).bind(lead.id).first<{ parents: number; students: number; audits: number }>();
    expect(counts?.audits).toBe(1);
  });

  it("promotes atomically, preserves linkage, and permits multiple guardians", async () => {
    const identity = await promoted("0934567890");
    const secondParent = createCanonicalId<"parent">();
    const now = new Date().toISOString();
    await db.prepare(`INSERT INTO parents(id,display_name,created_at,updated_at) VALUES(?,?,?,?)`).bind(secondParent, "Second Guardian", now, now).run();
    await new GuardianService(db).add(context(), secondParent, identity.studentId, "father");
    const row = await db.prepare(`SELECT count(*) count FROM guardian_relationships WHERE student_id = ? AND revoked_at IS NULL`).bind(identity.studentId).first<{ count: number }>();
    const link = await db.prepare(`SELECT public_registration_id FROM identity_promotions WHERE id = ?`).bind(identity.promotionId).first<{ public_registration_id: string }>();
    expect(row?.count).toBe(2);
    expect(link?.public_registration_id).toBeTruthy();
  });

  it("rolls back every promotion write when identity resolution is invalid", async () => {
    const lead = await registration("0976543210");
    const invalidParent = createCanonicalId<"parent">();
    await expect(new PromotionService(db, evidencePort).promote(context(), { registrationId: lead.id, parent: { kind: "reuse", id: invalidParent }, student: { kind: "create" }, relationshipKind: "other", attendanceEvidenceReference: "attended-rollback" })).rejects.toThrow();
    const state = await db.prepare(`SELECT status, promotion_claim_id FROM lead_public_registrations WHERE id = ?`).bind(lead.id).first<{ status: string; promotion_claim_id: string | null }>();
    expect(state).toEqual({ status: "submitted", promotion_claim_id: null });
  });

  it("authenticates only a related parent, uses opaque sessions, and revokes them", async () => {
    const a = await promoted("0987654321");
    await promoted("0987654322");
    const service = new ParentAuthService(db);
    await expect(service.create(context(), { phone: "0987654322", childDateOfBirth: "2017-01-01" })).rejects.toMatchObject({ code: "IDENTITY_AUTHENTICATION_FAILED" });
    const created = await service.create(context(), { phone: "0987654321", childDateOfBirth: "2018-04-05" });
    expect(created.token).not.toContain("0987654321");
    const authenticated = await service.authenticate(created.token);
    expect(authenticated.parentId).toBe(a.parentId);
    await service.revoke(context(), authenticated);
    await expect(service.authenticate(created.token)).rejects.toMatchObject({ code: "IDENTITY_UNAUTHORIZED" });
  });

  it("activates one 14-calendar-day trial only from eligible attendance", async () => {
    const studentId = createCanonicalId<"student">();
    const now = new Date().toISOString();
    await db.prepare(`INSERT INTO students(id,display_name,date_of_birth,created_at,updated_at) VALUES(?,?,?,?,?)`).bind(studentId,"Trial Student","2018-04-05",now,now).run();
    const service = new TrialService(db, evidencePort);
    await expect(service.activate(context(), studentId, "pre-booking")).rejects.toMatchObject({ code: "IDENTITY_ATTENDANCE_NOT_ELIGIBLE" });
    const first = await service.activate(context(), studentId, "attended-first");
    const duplicate = await service.activate(context(), studentId, "attended-second");
    expect(first.startsOn).toBe("2026-08-14");
    expect(first.endsOnExclusive).toBe("2026-08-28");
    expect(duplicate.id).toBe(first.id);
    const audits = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action = 'student_trial.activated' AND subject_id = ?`).bind(first.id).first<{ count: number }>();
    expect(audits?.count).toBe(1);
  });
});
