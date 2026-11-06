import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentContactCenterEligibilityService } from "../src/modules/identity/application/parent-contact-center-eligibility-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const ctx = createRequestContext("development");
const guard = new ParentContactCenterEligibilityService(db);
const at = "2026-11-06T09:00:00.000Z";
const centerAt = "2026-11-06T00:00:00.000Z";

async function createCenter(key: string) {
  const id = createCanonicalId<"center">();
  await db.prepare(
    "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) " +
    "VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)"
  ).bind(id, "pap1549-" + key + "-" + id.slice(-5), "PAP1549 " + key, centerAt, centerAt).run();
  return id;
}
async function createLinkedParent(suffix: string) {
  const parent = await new ParentUserService(db).create(ctx,{
    displayName: "PAP1549 Scoped Parent " + suffix,
    contacts: [{identifierType:"EMAIL",value:"pap1549-scope-"+suffix+"@example.invalid",isPrimary:true}],
  });
  const student = await new StudentProfileService(db).create(ctx,{
    displayName:"PAP1549 Scoped Student " + suffix,
    birthYear:2018,birthMonth:6,birthDay:null,birthPrecision:"YEAR_MONTH",
  });
  const link = await new GuardianRelationshipService(db).create(ctx,{
    studentId:student.id,parentUserId:parent.id,relationshipType:"PARENT",
    isPrimaryGuardian:true,effectiveFrom:centerAt,
  });
  return {parent,student,link};
}

describe("PAP-1549 / SCH-PARENTS-GUARDIANS — fail-closed Center subject eligibility",()=>{
  it("does not discover an unlinked Parent just because a staff member initiated Create for a Center",async()=>{
    const centerId=await createCenter("unlinked");
    const standalone=await new ParentUserService(db).createStandalone(ctx,{
      displayName:"PAP1549 Unlinked Parent",
      contacts:[{identifierType:"EMAIL",value:"pap1549-unlinked-scope@example.invalid",isPrimary:true}],
      initiatedForCenterId:centerId,
      idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64),
    });
    await expect(guard.requireVisibleCurrentParent({
      parentUserId:standalone.parentUserId,centerId,now:at,
    })).rejects.toMatchObject({httpStatus:404});
    const linkCount=await db.prepare("SELECT count(*) AS count FROM guardian_relationships WHERE parent_user_id=?")
      .bind(standalone.parentUserId).first<{count:number}>();
    expect(linkCount?.count).toBe(0);
  });

  it("accepts only a current, active Student link in the selected Center, not in another Center",async()=>{
    const centerId=await createCenter("allowed");
    const otherCenter=await createCenter("unrelated");
    const {parent,student,link}=await createLinkedParent("01");
    await db.prepare(
      "INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) " +
      "VALUES(?,?,'FOUNDER_LEGACY',?,?)"
    ).bind(student.id,centerId,"PAP-1549-center-read-fixture",centerAt).run();
    await expect(guard.requireVisibleCurrentParent({
      parentUserId:parent.id,centerId:otherCenter,now:at,
    })).rejects.toMatchObject({httpStatus:404});
    await expect(guard.requireVisibleCurrentParent({
      parentUserId:parent.id,centerId,now:at,
    })).resolves.toBeUndefined();

    await new GuardianRelationshipService(db).end(ctx,link.id,{
      effectiveUntilExclusive:"2026-11-06T12:00:00.000Z",expectedVersion:1,
    });
    await expect(guard.requireVisibleCurrentParent({
      parentUserId:parent.id,centerId,now:"2026-11-06T13:00:00.000Z",
    })).rejects.toMatchObject({httpStatus:404});
  });

  it("fails closed for an inactive Center even when a Parent-Student affiliation still exists",async()=>{
    const centerId=await createCenter("inactive");
    const {parent,student}=await createLinkedParent("02");
    await db.prepare(
      "INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) " +
      "VALUES(?,?,'FOUNDER_LEGACY',?,?)"
    ).bind(student.id,centerId,"PAP-1549-center-inactive-fixture",centerAt).run();
    await expect(guard.requireVisibleCurrentParent({parentUserId:parent.id,centerId,now:at}))
      .resolves.toBeUndefined();
    await db.prepare("UPDATE centers SET status='inactive',updated_at=? WHERE id=?")
      .bind(at,centerId).run();
    await expect(guard.requireVisibleCurrentParent({parentUserId:parent.id,centerId,now:at}))
      .rejects.toMatchObject({httpStatus:404});
  });
});
