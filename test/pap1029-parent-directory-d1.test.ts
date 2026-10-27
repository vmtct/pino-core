import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentDirectoryReadService } from "../src/modules/identity/application/parent-directory-read-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

describe("PAP-1029 real D1 Parent Directory read isolation", () => {
  it("queries current links on migrated D1, masks contact before projection, and denies an unrelated Center", async () => {
    const db = env.DB;
    const context = createRequestContext("development");
    const at = "2026-10-27T01:00:00.000Z";
    const parent = await new ParentUserService(db).create(context, {
      displayName: "PAP1029 Specific Parent",
      contacts: [{ identifierType: "PHONE", value: "0901234567", isPrimary: true }],
    });
    const student = await new StudentProfileService(db).create(context, {
      displayName: "PAP1029 Specific Student", birthYear: 2018,
      birthMonth: 6, birthDay: null, birthPrecision: "YEAR_MONTH",
    });
    await new GuardianRelationshipService(db).create(context, {
      studentId: student.id, parentUserId: parent.id,
      relationshipType: "PARENT", isPrimaryGuardian: true,
      effectiveFrom: "2026-10-01T00:00:00.000Z",
    });
    const reader = new ParentDirectoryReadService(db);
    const global = await reader.directory({ limit: 100, offset: 0, now: at });
    const row = global.items.find(item => item.id === parent.id);
    expect(row).toBeDefined();
    expect(row?.linkedStudentCount).toBe(1);
    expect(row?.maskedContact).toContain("••••");
    expect(JSON.stringify(global)).not.toContain("+84901234567");
    const unrelatedCenter = createCanonicalId<"center">();
    const scoped = await reader.directory({ limit: 100, offset: 0, now: at, centerIds: [unrelatedCenter] });
    expect(scoped.items.find(item => item.id === parent.id)).toBeUndefined();
    expect(scoped.total).toBe(0);
    expect(scoped.items).toHaveLength(0);
    const noScope = await reader.directory({ limit: 100, offset: 0, now: at, centerIds: [] });
    expect(noScope.total).toBe(0);
    expect(noScope.items).toHaveLength(0);
    // PAP-1020: an unplaced learner can belong to a Center independently
    // of subscription/enrollment. This must make the Parent visible only there.
    const affiliatedCenter = createCanonicalId<"center">();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(affiliatedCenter, "pap1029-home-" + affiliatedCenter.slice(-6), "PAP1029 Home Center", at, at).run();
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'FOUNDER_LEGACY',?,?)")
      .bind(student.id, affiliatedCenter, "PAP-1029-D1-fixture", at).run();
    const allowed = await reader.directory({ limit: 100, offset: 0, now: at, centerIds: [affiliatedCenter] });
    const allowedParent = allowed.items.find(item => item.id === parent.id);
    expect(allowedParent?.linkedStudentCount).toBe(1);
    expect(allowedParent?.centers).toContain("PAP1029 Home Center");
    expect(allowedParent?.maskedContact).toContain("••••");
    expect(JSON.stringify(allowed)).not.toContain("+84901234567");
    const deniedAgain = await reader.directory({ limit: 100, offset: 0, now: at, centerIds: [unrelatedCenter] });
    expect(deniedAgain.items.find(item => item.id === parent.id)).toBeUndefined();
  });
});
