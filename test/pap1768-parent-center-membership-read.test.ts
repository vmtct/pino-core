// PAP-1768 — Parent Center multi-select / Epic PAP-1384 SCH-PARENTS-GUARDIANS.
// Read-projection foundation only; no transport, permissions, affiliation writes or audit.
import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {GuardianRelationshipService} from "../src/modules/identity/application/guardian-relationship-service";
import {ParentCenterMembershipReadService} from "../src/modules/identity/application/parent-center-membership-read-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB;
const at="2026-11-11T09:00:00.000Z";
const service=new ParentCenterMembershipReadService(db);

async function center(label:string){
  const id=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id,label+"-"+id.slice(-8),label,at,at).run();
  return id;
}
async function parent(){
  const id=createCanonicalId<"parent_user">();
  await db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)")
    .bind(id,"PAP1768 QA Parent",at,at).run();
  return id;
}
async function direct(parentId:string,centerId:string){
  await db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?,NULL)")
    .bind(parentId,centerId,"pap1768-read-fixture",at).run();
}
async function inferred(parentId:CanonicalId<"parent_user">,centerId:string){
  const studentId=createCanonicalId<"student_profile">();
  await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)")
    .bind(studentId,"PAP1768 QA Student",at,at).run();
  await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'FOUNDER_LEGACY',?,?)")
    .bind(studentId,centerId,"pap1768-relationship-fixture",at).run();
  await new GuardianRelationshipService(db).create(createRequestContext("development"),{
    studentId,parentUserId:parentId,relationshipType:"PARENT",isPrimaryGuardian:true,
    effectiveFrom:"2026-11-01T00:00:00.000Z",
  });
}
const read=(parentId:CanonicalId<"parent_user">,selectedCenterId:CanonicalId<"center">,authorizedCenterIds:CanonicalId<"center">[])=>
  service.read({parentId,selectedCenterId,authorizedCenterIds,now:at});

describe("PAP-1768 Parent Center membership read projection (no writer)",()=>{
  it("separates direct/derived membership without exposing ungranted Centers",async()=>{
    const a=await center("PAP1768 A"),b=await center("PAP1768 B"),c=await center("PAP1768 C"),id=await parent();
    await direct(id,a);
    await inferred(id,b);
    const wide=await read(id,a,[a,b,c]);
    expect(wide?.centers).toEqual([
      {centerId:a,centerName:"PAP1768 A",direct:true,inherited:false,selected:true},
      {centerId:b,centerName:"PAP1768 B",direct:false,inherited:true,selected:true},
      {centerId:c,centerName:"PAP1768 C",direct:false,inherited:false,selected:false},
    ]);
    expect((await read(id,a,[a]))?.centers).toEqual([
      {centerId:a,centerName:"PAP1768 A",direct:true,inherited:false,selected:true}
    ]);
    await expect(read(id,b,[a])).rejects.toMatchObject({httpStatus:403});
    expect(await read(id,c,[a,b,c])).toBeNull();
  });
  it("keeps inherited Student visibility after a direct Center assignment is revoked, without writing on read",async()=>{
    const a=await center("PAP1768 Both"),id=await parent();
    await direct(id,a);await inferred(id,a);
    const before=await read(id,a,[a]);
    expect(before?.centers).toEqual([{centerId:a,centerName:"PAP1768 Both",direct:true,inherited:true,selected:true}]);
    await db.prepare("UPDATE parent_center_affiliations SET status='REVOKED',revoked_at=? WHERE parent_user_id=? AND center_id=?")
      .bind(at,id,a).run();
    const countBefore=(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=?").bind(id)
      .first<{n:number}>())?.n;
    const after=await read(id,a,[a]);
    expect(after?.centers).toEqual([{centerId:a,centerName:"PAP1768 Both",direct:false,inherited:true,selected:true}]);
    const countAfter=(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=?").bind(id)
      .first<{n:number}>())?.n;
    expect(countAfter).toBe(countBefore);
  });
  it("does not expose inactive Centers, archived Parents or unrelated Parents",async()=>{
    const a=await center("PAP1768 S"),b=await center("PAP1768 Dormant"),id=await parent(),unrelated=await parent();
    await direct(id,a);await direct(id,b);
    await db.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(b).run();
    expect((await read(id,a,[a,b]))?.centers.map(c=>c.centerId)).toEqual([a]);
    expect(await read(unrelated,a,[a])).toBeNull();
    await db.prepare("UPDATE parent_users SET status='ARCHIVED' WHERE id=?").bind(id).run();
    expect(await read(id,a,[a])).toBeNull();
  });
});
