import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StudentIntakeService } from "../src/modules/identity/application/student-intake-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { LearnerLifecycleReadService } from "../src/modules/membership/application/learner-lifecycle-read-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB, now = "2026-09-22T12:30:00.000Z";
const clock = () => new Date(now), svc = new StudentIntakeService(db, clock);
const centerOne = createCanonicalId<"center">(), centerTwo = createCanonicalId<"center">();
const actor = createCanonicalId<"access_user">();
const context = () => createRequestContext("development");
const make = (tag: string, contact: string) => ({
  idempotencyKeyHash: tag.padEnd(64, "a"), requestFingerprint: tag.padEnd(64, "b"),
  displayName: "PAP1844 " + tag, birthYear: 2018, birthMonth: 6, birthDay: 12,
  birthPrecision: "FULL_DATE" as const, relationshipType: "PARENT" as const,
  effectiveFrom: now, guardianDisplayName: "QA Parent " + tag,
  contactType: "EMAIL" as const, contactValue: contact,
});
function existingParentRequest(tag:string,parentId:CanonicalId<"parent_user">){
  const {idempotencyKeyHash,requestFingerprint,displayName,birthYear,birthMonth,birthDay,birthPrecision,relationshipType,effectiveFrom}=make(tag,"unused@example.test");
  return {idempotencyKeyHash,requestFingerprint,displayName,birthYear,birthMonth,birthDay,birthPrecision,relationshipType,effectiveFrom,existingParentUserId:parentId};
}
beforeAll(async () => {
  await db.batch([
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(centerOne,"pap1844-qa-a","PAP1844 QA Center A",now,now),
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(centerTwo,"pap1844-qa-b","PAP1844 QA Center B",now,now),
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,now,now),
  ]);
});

describe("PAP-1844 / SCH-STUDENT-MGMT Center-only Student Intake", () => {
  it("creates one atomic affiliation, Guardian, Parent and scoped readback; replays without duplicates", async () => {
    const input = make("center-new-01", "pap1844-new-01@example.test");
    const a = await svc.createInCenter(context(), input, centerOne, actor);
    const replay = await svc.createInCenter(context(), input, centerOne, actor);
    expect(replay).toEqual(a);
    expect(a.parentReused).toBe(false);
    expect(await db.prepare("SELECT center_id,source,source_reference,assigned_by_user_id FROM student_center_affiliations WHERE student_profile_id=?").bind(a.studentProfileId).first()).toMatchObject({center_id:centerOne,source:"INTAKE",source_reference:input.idempotencyKeyHash,assigned_by_user_id:actor});
    expect((await new LearnerLifecycleReadService(db).directory({query:"center-new-01",centerIds:[centerOne]})).map(x=>x.id)).toContain(a.studentProfileId);
    expect((await new LearnerLifecycleReadService(db).directory({query:"center-new-01",centerIds:[centerTwo]}))).toHaveLength(0);
    const scopedParents=await new ParentUserService(db).searchActiveInCenter("pap1844-new-01@example.test",centerOne,now);
    expect(scopedParents.map(x=>x.parent.id)).toContain(a.parentUserId);
    expect(await new ParentUserService(db).searchActiveInCenter("pap1844-new-01@example.test",centerTwo,now)).toHaveLength(0);
    expect(await db.prepare("SELECT count(*) count FROM command_receipts WHERE command_scope='identity.student_intake.create_center' AND idempotency_key_hash=?").bind(input.idempotencyKeyHash).first()).toMatchObject({count:1});
    expect(await db.prepare("SELECT count(*) count FROM student_center_affiliations WHERE student_profile_id=?").bind(a.studentProfileId).first()).toMatchObject({count:1});
  });
  it("PAP-2940 immediate Center Intake uses Core clock when no client effectiveFrom is supplied and replays exactly", async () => {
    const {effectiveFrom, ...input}=make("pap2940-server-now","pap2940-server-now@example.test");
    expect(effectiveFrom).toBe(now);
    const saved=await svc.createInCenter(context(),input,centerOne,actor);
    expect(await db.prepare("SELECT effective_from FROM guardian_relationships WHERE id=?").bind(saved.guardianRelationshipId).first()).toMatchObject({effective_from:now});
    expect(await svc.createInCenter(context(),input,centerOne,actor)).toEqual(saved);
  });
  it("PAP-2939 persists optional gender atomically and rejects invalid gender", async () => {
    const input={...make("pap2939-gender","pap2939-gender@example.test"),gender:"FEMALE" as const};
    const result=await svc.createInCenter(context(),input,centerOne,actor);
    expect(await db.prepare("SELECT gender FROM student_profile_identity_view WHERE id=?").bind(result.studentProfileId).first()).toMatchObject({gender:"FEMALE"});
    expect(await svc.createInCenter(context(),input,centerOne,actor)).toEqual(result);
    const invalid={...make("pap2939-invalid","pap2939-invalid@example.test"),gender:"OTHER" as unknown as "MALE"};
    await expect(svc.createInCenter(context(),invalid,centerOne,actor)).rejects.toMatchObject({httpStatus:400});
    expect(await db.prepare("SELECT count(*) count FROM command_receipts WHERE idempotency_key_hash=?").bind(invalid.idempotencyKeyHash).first()).toMatchObject({count:0});
  });
  it("PAP-2940 social channels persist without inferring authentication identity or reusing a free-text name", async () => {
    const first={...make("pap2940-fb-1","unused@example.test"),contactType:"FACEBOOK" as const,contactValue:"QA Facebook handle"};
    const a=await svc.createInCenter(context(),first,centerOne,actor);
    expect(await svc.createInCenter(context(),first,centerOne,actor)).toEqual(a);
    const b=await svc.createInCenter(context(),{...make("pap2940-fb-2","unused@example.test"),contactType:"FACEBOOK",contactValue:"QA Facebook handle"},centerOne,actor);
    expect(b.parentUserId).not.toEqual(a.parentUserId);
    expect(a.createdContactIdentifierId).toBeNull();
    const read=await new ParentUserService(db).searchActiveInCenter("QA Facebook handle",centerOne,now);
    expect(read.find(p=>p.parent.id===a.parentUserId)).toMatchObject({contacts:[],contactChannels:[{type:"FACEBOOK",value:"QA Facebook handle"}]});
    expect(await new ParentUserService(db).searchActiveInCenter("QA Facebook handle",centerTwo,now)).toHaveLength(0);
    const zalo=await svc.createInCenter(context(),{...make("pap2940-zalo-1","unused@example.test"),contactType:"ZALO",contactValue:"0901234567"},centerOne,actor);
    expect(await db.prepare("SELECT channel_type,contact_value FROM parent_contact_channels WHERE parent_user_id=?").bind(zalo.parentUserId).first()).toMatchObject({channel_type:"ZALO",contact_value:"+84901234567"});
    await expect(svc.createInCenter(context(),{...make("pap2940-zalo-invalid","unused@example.test"),contactType:"ZALO",contactValue:"not a phone"},centerOne,actor)).rejects.toMatchObject({httpStatus:400});
  });
  it("permits existing Parent only after same-Center evidence and rejects foreign Parent", async () => {
    const first=await svc.createInCenter(context(),make("center-parent-02","pap1844-parent-02@example.test"),centerOne,actor);
    const existing=existingParentRequest("center-child-03",first.parentUserId);
    const sibling=await svc.createInCenter(context(),existing,centerOne,actor);
    expect(sibling.parentUserId).toBe(first.parentUserId);
    expect(sibling.parentReused).toBe(true);
    await expect(svc.createInCenter(context(),{...existing,idempotencyKeyHash:"foreign-parent-04".padEnd(64,"a"),requestFingerprint:"foreign-parent-04".padEnd(64,"b")},centerTwo,actor)).rejects.toMatchObject({httpStatus:404});
    await expect(svc.createInCenter(context(),make("foreign-contact-05","pap1844-parent-02@example.test"),centerTwo,actor)).rejects.toMatchObject({httpStatus:409});
  });
  it("rejects inactive Center, future effective Guardian and changed replay", async () => {
    await db.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(centerTwo).run();
    await expect(svc.createInCenter(context(),make("inactive-06","inactive-06@example.test"),centerTwo,actor)).rejects.toMatchObject({httpStatus:404});
    await expect(svc.createInCenter(context(),{...make("future-07","future-07@example.test"),effectiveFrom:"2026-09-23T12:30:00.000Z"},centerOne,actor)).rejects.toMatchObject({httpStatus:400});
    const input=make("replay-08","pap1844-replay-08@example.test");
    await svc.createInCenter(context(),input,centerOne,actor);
    await expect(svc.createInCenter(context(),{...input,requestFingerprint:"different".padEnd(64,"f")},centerOne,actor)).rejects.toMatchObject({httpStatus:409});
  });
  it("rolls back all child writes if Parent Center eligibility vanishes after preflight", async () => {
    const seed=await svc.createInCenter(context(),make("race-seed-09","pap1844-race-09@example.test"),centerOne,actor);
    const existing=existingParentRequest("race-child-10",seed.parentUserId);
    const originalBatch=db.batch.bind(db);
    const spy=vi.spyOn(db,"batch").mockImplementationOnce(async statements => {
      spy.mockRestore();
      // Synthetic concurrent administrative transfer in isolated test D1 only.
      await db.prepare("UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?")
        .bind(centerTwo,seed.studentProfileId).run();
      return originalBatch(statements);
    });
    try {
      await expect(svc.createInCenter(context(),existing,centerOne,actor)).rejects.toMatchObject({httpStatus:409});
    } finally { spy.mockRestore(); }
    expect(await db.prepare("SELECT count(*) count FROM student_profile_identity_view WHERE display_name=?")
      .bind("PAP1844 race-child-10").first()).toMatchObject({count:0});
    expect(await db.prepare("SELECT count(*) count FROM command_receipts WHERE idempotency_key_hash=?")
      .bind(existing.idempotencyKeyHash).first()).toMatchObject({count:0});
  });
});
