// PAP-2437: synthetic regression of existing account, relationship and authentication boundaries.
// No support session or runtime admission is implemented here.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import { ParentStudentAccessService } from "../src/modules/identity/application/parent-student-access-service";
import { readPersonAccountPage } from "../src/modules/identity/application/person-account-service";
import { LocalParentOtpDeliveryAdapter } from "../src/modules/identity/infrastructure/otp/local-parent-otp-delivery-adapter";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { MemberPrincipalResolver } from "../src/transport/member/member-principal";
import { canonicalParentFixtureStatements, canonicalStudentFixtureStatements } from "./helpers/canonical-person-actor-fixtures";

const db = env.DB;
const at = "2026-11-28T05:00:00.000Z";
const end = "2026-11-28T05:15:00.000Z";
const context = () => createRequestContext("development");

describe("PAP-2437 persisted account is not current access", () => {
  it("preserves account lifecycle while denying expired, foreign and unreadable projections and unauthenticated member access", async () => {
    const parentId = createCanonicalId<"parent_user">();
    const studentId = createCanonicalId<"student_profile">();
    const centerId = createCanonicalId<"center">();
    const foreignCenterId = createCanonicalId<"center">();
    const parent = canonicalParentFixtureStatements(db, {
      parentUserId: parentId, fullName: "PAP2437 Synthetic Parent", createdAt: at,
    });
    const student = canonicalStudentFixtureStatements(db, {
      studentProfileId: studentId, fullName: "PAP2437 Synthetic Student",
      birthYear: 2018, birthPrecision: "YEAR_ONLY", createdAt: at,
    });
    await db.batch([
      ...parent.statements, ...student.statements,
      ...[centerId, foreignCenterId].map(id => db.prepare(
        "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)",
      ).bind(id, "pap2437-" + id.slice(-8), "Synthetic Center", at, at)),
      db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'FOUNDER_LEGACY',?,?,NULL,1)")
        .bind(studentId, centerId, "pap2437-" + studentId, at),
    ]);
    await new GuardianRelationshipService(db, () => new Date(at)).create(context(), {
      studentId, parentUserId: parentId, relationshipType: "GUARDIAN",
      isPrimaryGuardian: false, effectiveFrom: at, effectiveUntilExclusive: end,
    });
    await db.prepare("INSERT INTO person_piner_accounts(person_id,status,created_center_id,person_version_at_creation,created_at,updated_at,version) VALUES(?,'ACTIVE',?,1,?,?,1)")
      .bind(parent.personId, centerId, at, at).run();

    const input = {
      centerId, personId: parent.personId, readableRoles: new Set(["Parent"] as const),
      includeInheritedParentScope: true, limit: 10, now: new Date(at),
    };
    expect((await readPersonAccountPage(db, input)).items).toMatchObject([{
      personId: parent.personId, roles: ["Parent"], account: { status: "ACTIVE" },
      loginReadiness: { mobileVerified: false, credentialReady: false, ready: false },
    }]);
    for (const scope of [
      { ...input, now: new Date(end) },
      { ...input, centerId: foreignCenterId },
      { ...input, readableRoles: new Set<"Parent">() },
      { ...input, includeInheritedParentScope: false },
    ]) {
      expect((await readPersonAccountPage(db, scope)).items).toEqual([]);
    }
    expect(await db.prepare("SELECT status FROM person_piner_accounts WHERE person_id=?")
      .bind(parent.personId).first()).toEqual({ status: "ACTIVE" });

    const resolver = new MemberPrincipalResolver(
      new ParentAuthService(db, new LocalParentOtpDeliveryAdapter("development")),
      new ParentStudentAccessService(db),
    );
    await expect(resolver.resolve(new Request("https://example.invalid"), context(), at))
      .rejects.toMatchObject({ code: "PARENT_AUTH_SESSION_INVALID" });
    expect(await db.prepare("SELECT count(*) AS count FROM parent_auth_sessions WHERE parent_user_id=?")
      .bind(parentId).first()).toEqual({ count: 0 });
  });
});
