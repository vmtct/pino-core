import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import { PinerHandoffService } from "../src/modules/identity/application/piner-handoff-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { LocalParentOtpDeliveryAdapter } from "../src/modules/identity/infrastructure/otp/local-parent-otp-delivery-adapter";
import { handleRequest } from "../src/app/create-app";
import { executeParentMemberHttpRequest } from "../src/transport/member/member-http-transport";

const db = env.DB;
const at = "2026-08-29T12:00:00.000Z";
const context = () => createRequestContext("staging");
const origin = "https://pino-web-piner-f0-preview.minhtri-van42.workers.dev";

describe("Piner Toppi handoff control plane", () => {
  it("issues only an opaque five-minute bearer after canonical Parent-to-Student authorization", async () => {
    const f = await fixture("issue");
    const result = await f.handoff.issueToppiParentHandoff(context(), { parentUserId: f.parent.id, studentProfileId: f.student.id, effectiveAt: at });
    expect(result.expiresAt).toBe("2026-08-29T12:05:00.000Z");
    expect(result.href).toMatch(new RegExp(`^${origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/handoff/[A-Za-z0-9_-]{43}$`));
    const raw = result.href.split("/").at(-1)!;
    const row = await db.prepare("SELECT token_hash,parent_user_id,student_profile_id,redeemed_at FROM piner_handoffs WHERE parent_user_id=? AND student_profile_id=? ORDER BY created_at DESC LIMIT 1")
      .bind(f.parent.id, f.student.id).first<{ token_hash: string; parent_user_id: string; student_profile_id: string; redeemed_at: string | null }>();
    expect(row).toMatchObject({ parent_user_id: f.parent.id, student_profile_id: f.student.id, redeemed_at: null });
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.token_hash).not.toBe(raw);
    expect(JSON.stringify(row)).not.toContain(raw);

    const unrelated = await new StudentProfileService(db).create(context(), { displayName: "Unrelated", birthYear: 2019, birthMonth: null, birthDay: null, birthPrecision: "YEAR_ONLY" });
    await expect(f.handoff.issueToppiParentHandoff(context(), { parentUserId: f.parent.id, studentProfileId: unrelated.id, effectiveAt: at }))
      .rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
  });

  it("redeems once into a normal Parent member session and preserves the exact selected Student", async () => {
    const f = await fixture("redeem");
    // This case calls the real HTTP boundary, which validates against its current clock.
    // Anchor its synthetic session to the current test run, not an expiring calendar date.
    const now = Date.now();
    const issuedAt = new Date(now - 120_000).toISOString();
    const redeemedAt = new Date(now - 60_000).toISOString();
    const issued = await f.handoff.issueToppiParentHandoff(context(), { parentUserId: f.parent.id, studentProfileId: f.student.id, effectiveAt: issuedAt });
    const handoffToken = issued.href.split("/").at(-1)!;
    const redeemed = await f.handoff.redeemPinerHandoff(context(), handoffToken, redeemedAt);
    expect(redeemed.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(redeemed.selectedStudentId).toBe(f.student.id);
    expect(redeemed.parentUserId).toBe(f.parent.id);

    const auth = new ParentAuthService(db, new LocalParentOtpDeliveryAdapter("development"));
    const principal = await auth.validateParentSession(redeemed.token, new Date(now).toISOString());
    await expect(auth.validateParentSession(redeemed.token, redeemed.expiresAt)).rejects.toMatchObject({httpStatus:401});
    const summary = await auth.getParentSessionSummary(principal);
    expect(summary.selectedStudentId).toBe(f.student.id);
    const sessionResponse = await executeParentMemberHttpRequest(env, new Request("https://member-core.internal/v1/member/session", { headers: { authorization: `Bearer ${redeemed.token}` } }));
    expect(sessionResponse.status).toBe(200);
    await expect(sessionResponse.json()).resolves.toMatchObject({ data: { session: { selectedStudentId: f.student.id } } });
    const session = await db.prepare("SELECT auth_method,source_piner_handoff_id,token_hash FROM parent_auth_sessions WHERE id=?")
      .bind(principal.sessionId).first<{ auth_method: string; source_piner_handoff_id: string; token_hash: string }>();
    expect(session).toMatchObject({ auth_method: "HANDOFF" });
    expect(session?.token_hash).not.toBe(redeemed.token);
    await expect(f.handoff.redeemPinerHandoff(context(), handoffToken, new Date(now+1000).toISOString()))
      .rejects.toMatchObject({ code: "PINER_HANDOFF_REPLAYED" });
    expect(Number((await db.prepare("SELECT count(*) count FROM parent_auth_sessions WHERE source_piner_handoff_id=?").bind(session!.source_piner_handoff_id).first<{ count: number }>())?.count)).toBe(1);

    const auditRows = await db.prepare("SELECT action,payload_json FROM audit_events WHERE action IN ('identity.piner_handoff_issued','identity.piner_handoff_redeemed') ORDER BY occurred_at")
      .all<{ action: string; payload_json: string }>();
    expect(auditRows.results.some(({ payload_json }) => payload_json.includes(handoffToken) || payload_json.includes(redeemed.token))).toBe(false);
  });

  it("fails closed on expiry and on Parent-to-Student authority revoked after issue", async () => {
    const expired = await fixture("expired");
    const exp = await expired.handoff.issueToppiParentHandoff(context(), { parentUserId: expired.parent.id, studentProfileId: expired.student.id, effectiveAt: at });
    await expect(expired.handoff.redeemPinerHandoff(context(), exp.href.split("/").at(-1)!, "2026-08-29T12:05:00.000Z"))
      .rejects.toMatchObject({ code: "PINER_HANDOFF_EXPIRED" });

    const revoked = await fixture("revoked");
    const active = await revoked.handoff.issueToppiParentHandoff(context(), { parentUserId: revoked.parent.id, studentProfileId: revoked.student.id, effectiveAt: at });
    await db.prepare("UPDATE guardian_relationships SET effective_until_exclusive=?,updated_at=?,version=version+1 WHERE id=?")
      .bind("2026-08-29T12:00:30.000Z", "2026-08-29T12:00:30.000Z", revoked.relationshipId).run();
    await expect(revoked.handoff.redeemPinerHandoff(context(), active.href.split("/").at(-1)!, "2026-08-29T12:01:00.000Z"))
      .rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
  });

  it("is not exposed through the default public Core HTTP router", async () => {
    const response = await handleRequest(new Request("https://core.example/v1/piner-handoff"), env);
    expect(response.status).toBe(404);
  });
});

async function fixture(seed: string) {
  const parents = new ParentUserService(db, () => new Date(at));
  const students = new StudentProfileService(db, () => new Date(at));
  const guardians = new GuardianRelationshipService(db, () => new Date(at));
  const parent = await parents.create(context(), { displayName: `Parent ${seed}` });
  const student = await students.create(context(), {
    displayName: `Student ${seed}`,
    birthYear: 2018,
    birthMonth: null,
    birthDay: null,
    birthPrecision: "YEAR_ONLY",
  });
  const relationship = await guardians.create(context(), {
    studentId: student.id,
    parentUserId: parent.id,
    relationshipType: "PARENT",
    isPrimaryGuardian: true,
    effectiveFrom: "2026-01-01T00:00:00.000Z",
  });
  return {
    parent,
    student,
    relationshipId: relationship.id,
    handoff: new PinerHandoffService(db, origin, () => new Date(at)),
  };
}

