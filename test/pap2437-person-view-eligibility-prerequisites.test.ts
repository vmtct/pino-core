// PAP-2437 · Existing identity boundaries required by Person VIEW eligibility.
// Synthetic migrated D1 only. No support-session issuance, login or runtime admission.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentStudentAccessService } from "../src/modules/identity/application/parent-student-access-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { listAfterschoolMemberStudents } from "../src/modules/identity/application/afterschool-member-students";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-11-28T05:00:00.000Z";
const end = "2026-11-28T05:15:00.000Z";
const context = () => createRequestContext("development");

describe("PAP-2437 canonical Person VIEW eligibility prerequisites", () => {
  it("distinguishes Guardian access from Afterschool Center access and rechecks expiry without issuing a session", async () => {
    const clock = () => new Date(at);
    const parents = new ParentUserService(db, clock);
    const students = new StudentProfileService(db, clock);
    const guardians = new GuardianRelationshipService(db, clock);
    const access = new ParentStudentAccessService(db);
    const parent = await parents.create(context(), { displayName: "PAP-2437 Synthetic Parent" });
    const child = (displayName: string) => students.create(context(), {
      displayName, birthYear: 2018, birthMonth: 1, birthDay: null, birthPrecision: "YEAR_MONTH",
    });
    const linked = await child("PAP-2437 Synthetic Child");
    const unrelated = await child("PAP-2437 Synthetic Child");
    const withoutCenter = await child("PAP-2437 Synthetic Unscoped Child");
    const centerId = createCanonicalId<"center">();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(centerId, "pap2437-" + centerId.slice(-8), "PAP-2437 Synthetic Center", at, at).run();
    for (const student of [linked, unrelated]) {
      await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'FOUNDER_LEGACY',?,?,NULL,1)")
        .bind(student.id, centerId, "pap2437-" + student.id, at).run();
    }
    await guardians.create(context(), {
      studentId: linked.id, parentUserId: parent.id, relationshipType: "GUARDIAN",
      isPrimaryGuardian: false, effectiveFrom: at, effectiveUntilExclusive: end,
    });
    await guardians.create(context(), {
      studentId: withoutCenter.id, parentUserId: parent.id, relationshipType: "GUARDIAN",
      isPrimaryGuardian: false, effectiveFrom: at,
    });

    const sessionCount = () => db.prepare("SELECT count(*) AS count FROM parent_auth_sessions WHERE parent_user_id=?")
      .bind(parent.id).first<{ count: number }>();
    expect(await sessionCount()).toEqual({ count: 0 });
    expect((await access.listStudentsAccessibleToParent(parent.id, at)).map(s => s.id).sort())
      .toEqual([linked.id, withoutCenter.id].sort());
    expect(await listAfterschoolMemberStudents(db, parent.id, at)).toEqual([
      { id: linked.id, displayName: linked.displayName, centers: [{ id: centerId, displayName: "PAP-2437 Synthetic Center" }] },
    ]);
    await expect(access.requireParentCanAccessStudent(parent.id, unrelated.id, at))
      .rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    await expect(access.requireParentCanAccessStudent(parent.id, linked.id, end))
      .rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED" });
    expect(await listAfterschoolMemberStudents(db, parent.id, end)).toEqual([]);
    expect(await sessionCount()).toEqual({ count: 0 });
  });
});