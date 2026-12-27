// PAP-1404 / SCH-STUDENT-MGMT: protected Center-scoped, name-only Student PATCH.
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal,AccessScopeType} from "../src/modules/access-control/domain/types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";

const db=env.DB,at="2026-10-23T00:00:00.000Z";
let access:AccessService,founder:AccessPrincipal,centerA:CanonicalId<"center">,centerB:CanonicalId<"center">;
beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"pap1404-student-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);
  founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap1404-student-founder",email:bootstrap.normalizedEmail};
  centerA=await center("pap1404-a");centerB=await center("pap1404-b");
});
const body={displayName:"Renamed Student",expectedVersion:1};
const request=(studentId:string,centerId?:CanonicalId<"center">,b:Record<string,unknown>=body):BoAccessRequest=>({
  method:"PATCH",path:`students/${studentId}`,...(centerId?{resource:{centerId}}:{}),body:b
});
async function countAudit(id:string){return Number((await db.prepare("SELECT count(*) AS count FROM audit_events WHERE subject_id=? AND action='identity.student_updated'").bind(id).first<{count:number}>())?.count??0);}
async function current(id:string){return await db.prepare("SELECT display_name,status,version FROM student_profile_identity_view WHERE id=?").bind(id).first<{display_name:string;status:string;version:number}>();}
async function student(affiliation?:CanonicalId<"center">){
  const id=createCanonicalId<"student_profile">();
  const personId=createCanonicalId<"person">();
  await db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(? ,'ACTIVE',NULL,?,?,1)").bind(id,at,at).run();
  await db.prepare("INSERT INTO persons(id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile,created_at,updated_at,version) VALUES(?,? ,NULL,2018,NULL,NULL,'YEAR_ONLY',NULL,?,?,1)").bind(personId,"Before Student",at,at).run();
  await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,? ,'STUDENT_PINORIA_PROVISIONING',?)").bind(id,personId,at).run();
  if(affiliation) await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'FOUNDER_LEGACY','pap1404-test',?,NULL,1)").bind(id,affiliation,at).run();
  return id;
}
async function center(label:string){
  const id=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,`${label}-${id.slice(-6)}`,label,at,at).run();
  return id;
}
async function boUser(prefix:string,permissions:string[],scopeType:AccessScopeType="GLOBAL",scopeId:CanonicalId|null=null):Promise<AccessPrincipal>{
  const userId=createCanonicalId<"access_user">(),email=`${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
  const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys:permissions});
  await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType,scopeId});
  return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:`${prefix}-${userId}`,email};
}
async function call(actor:AccessPrincipal,request:BoAccessRequest){return executeBoAccessAsPrincipal(env,request,actor);}
describe("PAP-1404 explicit Center Student name-only PATCH",()=>{
  it("PAP-1807: Founder edits affiliated Students in both real Centers without Manager grants",async()=>{
    const a=await student(centerA),b=await student(centerB);
    const ctx=(centerId?:CanonicalId<"center">)=>call(founder,{method:"GET",path:"context",...(centerId?{resource:{centerId}}:{})});
    expect(await ctx(centerA)).toMatchObject({status:200,body:{data:{studentProfileEditAllowed:true}}});
    expect(await ctx(centerB)).toMatchObject({status:200,body:{data:{studentProfileEditAllowed:true}}});
    const fake=createCanonicalId<"center">();
    // PAP-1913: an unknown Center is not an authorized selected-Center scope, even for Founder.
    expect(await ctx(fake)).toMatchObject({status:404,body:{error:{code:"PLATFORM_NOT_FOUND"}}});
    expect((await call(founder,request(a,centerA))).status).toBe(200);
    expect((await call(founder,request(b,centerB))).status).toBe(200);
    expect(await current(a)).toMatchObject({version:2,display_name:"Renamed Student"});
    expect(await current(b)).toMatchObject({version:2,display_name:"Renamed Student"});
    expect(await countAudit(a)).toBe(1);
    expect(await countAudit(b)).toBe(1);
    // Founder power never substitutes for canonical affiliation or fresh CAS.
    expect((await call(founder,request(a,centerB,{displayName:"Wrong Center",expectedVersion:2}))).status).toBe(403);
    expect((await call(founder,request(a,centerA,{displayName:"Stale",expectedVersion:1}))).status).toBe(409);
    const orphan=await student();
    expect((await call(founder,request(orphan,centerA))).status).toBe(403);
    expect((await call(founder,request(a))).status).toBe(400);
    expect(await current(a)).toMatchObject({version:2,display_name:"Renamed Student"});
    expect(await countAudit(a)).toBe(1);
    expect(await countAudit(orphan)).toBe(0);
  });
  it("permits only an explicitly granted Center editor, preserves status, CAS and one audit",async()=>{
    const id=await student(centerA),editor=await boUser("pap1404-editor",["team.bo.access","student.profile.edit"],"CENTER",centerA);
    const updated=await call(editor,request(id,centerA));
    expect(updated).toMatchObject({status:200,body:{data:{id,displayName:"Renamed Student",status:"ACTIVE",version:2}}});
    expect(await current(id)).toMatchObject({display_name:"Renamed Student",status:"ACTIVE",version:2});
    expect(await countAudit(id)).toBe(1);
    const event=await db.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='identity.student_updated'").bind(id).first<{payload_json:string}>();
    expect(JSON.parse(event!.payload_json)).toMatchObject({changedFields:["displayName"],centerId:centerA});
    expect((await call(editor,request(id,centerA))).status).toBe(409);
    expect(await countAudit(id)).toBe(1);
  });
  it("never lets Global Intake manage substitute for Center profile edit",async()=>{
    const id=await student(centerA),intake=await boUser("pap1404-intake",["team.bo.access","student.profile.manage"]);
    expect((await call(intake,request(id,centerA))).status).toBe(403);
    expect((await call(intake,request(id,centerA,{...body,status:"ARCHIVED"}))).status).toBe(400);
    expect(await current(id)).toMatchObject({status:"ACTIVE",version:1});
    expect(await countAudit(id)).toBe(0);
  });
  it("denies reader-only, wrong Center, current-affiliation mismatch and orphan without audit",async()=>{
    const id=await student(centerB),orphan=await student(),reader=await boUser("pap1404-reader",["team.bo.access","student.profile.view"],"CENTER",centerA);
    const editor=await boUser("pap1404-scope",["team.bo.access","student.profile.edit"],"CENTER",centerA);
    expect((await call(reader,request(id,centerA))).status).toBe(403);
    expect((await call(editor,request(id,centerB))).status).toBe(403);
    expect((await call(editor,request(id,centerA))).status).toBe(403);
    expect((await call(editor,request(orphan,centerA))).status).toBe(403);
    expect(await countAudit(id)).toBe(0);
    expect(await countAudit(orphan)).toBe(0);
    expect(await current(id)).toMatchObject({display_name:"Before Student",version:1});
  });
  it("requires a selected Center and blocks status/field injection, invalid name",async()=>{
    const id=await student(centerA),editor=await boUser("pap1404-validate",["team.bo.access","student.profile.edit"],"CENTER",centerA);
    expect((await call(editor,request(id))).status).toBe(400);
    expect((await call(editor,request(id,centerA,{...body,status:"INACTIVE"}))).status).toBe(400);
    expect((await call(editor,request(id,centerA,{...body,centerId:centerB}))).status).toBe(400);
    expect((await call(editor,request(id,centerA,{displayName:"",expectedVersion:1}))).status).toBe(400);
    expect((await call(editor,request(id,centerA,{displayName:"Valid",expectedVersion:0}))).status).toBe(400);
    expect(await current(id)).toMatchObject({version:1,status:"ACTIVE"});
    expect(await countAudit(id)).toBe(0);
  });
  it("denies edit after canonical Center transfer, without modifying name or audit",async()=>{
    const id=await student(centerA),editor=await boUser("pap1404-transfer",["team.bo.access","student.profile.edit"],"CENTER",centerA);
    await db.prepare("UPDATE student_center_affiliations SET center_id=?,source='AUTHORIZED_TRANSFER',source_reference='pap1404-transfer',version=version+1 WHERE student_profile_id=?").bind(centerB,id).run();
    expect((await call(editor,request(id,centerA))).status).toBe(403);
    expect(await current(id)).toMatchObject({display_name:"Before Student",version:1});
    expect(await countAudit(id)).toBe(0);
  });
  it("denies name changes on archived Student, without profile or audit mutations",async()=>{
    const id=await student(centerA),editor=await boUser("pap1404-archived",["team.bo.access","student.profile.edit"],"CENTER",centerA);
    await db.prepare("UPDATE student_profiles SET status='ARCHIVED' WHERE id=?").bind(id).run();
    expect((await call(editor,request(id,centerA))).status).toBe(409);
    expect(await current(id)).toMatchObject({display_name:"Before Student",status:"ARCHIVED",version:1});
    expect(await countAudit(id)).toBe(0);
  });
  it("denies a formerly authorized Center editor after the grant is revoked",async()=>{
    const id=await student(centerA),editor=await boUser("pap1404-baseaccess",["team.bo.access"],"CENTER",centerA);
    const roleId=await access.createRole(createRequestContext("development"),founder,{
      roleKey:`pap1404-revoked-${editor.userId.slice(-8)}`,displayName:"Revocable Center Student editor",permissionKeys:["student.profile.edit"],
    });
    const assignmentId=await access.assignRole(createRequestContext("development"),founder,{
      userId:editor.userId,roleId,scopeType:"CENTER",scopeId:centerA,
    });
    await access.removeRoleAssignment(createRequestContext("development"),founder,assignmentId);
    expect((await call(editor,request(id,centerA))).status).toBe(403);
    expect(await current(id)).toMatchObject({display_name:"Before Student",status:"ACTIVE",version:1});
    expect(await countAudit(id)).toBe(0);
  });
  it("limits BO navigation hints to the selected Center and global audit scope",async()=>{
    const actor=await boUser("pap3118-navigation",["team.bo.access","identity.mytime_guest.view","access.audit.view"],"CENTER",centerA);
    const role=await access.createRole(createRequestContext("development"),founder,{
      roleKey:"pap3118-other-"+actor.userId.slice(-8),displayName:"Other Center",permissionKeys:["team.bo.access"],
    });
    await access.assignRole(createRequestContext("development"),founder,{userId:actor.userId,roleId:role,scopeType:"CENTER",scopeId:centerB});
    const hint=(centerId:CanonicalId<"center">)=>access.getEntitlementProjection(actor,{},null,undefined,{centerId});
    expect((await hint(centerA)).boMenu).toEqual({centerId:centerA,guests:true,workshop:false,posts:false,audit:false});
    expect((await hint(centerB)).boMenu).toEqual({centerId:centerB,guests:false,workshop:false,posts:false,audit:false});
    expect((await access.getEntitlementProjection(actor,{})).boMenu).toBeUndefined();
  });
  it("projects Student edit capability for the selected Center, never the union of grants",async()=>{
    const editor=await boUser("pap1404-capability",["team.bo.access"],"CENTER",centerA);
    const otherBoRole=await access.createRole(createRequestContext("development"),founder,{
      roleKey:`pap1404-cap-other-${editor.userId.slice(-8)}`,displayName:"BO access in other Center",permissionKeys:["team.bo.access"],
    });
    await access.assignRole(createRequestContext("development"),founder,{userId:editor.userId,roleId:otherBoRole,scopeType:"CENTER",scopeId:centerB});
    const editRole=await access.createRole(createRequestContext("development"),founder,{
      roleKey:`pap1404-cap-edit-${editor.userId.slice(-8)}`,displayName:"Student Edit Center A",permissionKeys:["student.profile.edit"],
    });
    const grantId=await access.assignRole(createRequestContext("development"),founder,{userId:editor.userId,roleId:editRole,scopeType:"CENTER",scopeId:centerA});
    const context=(centerId?:CanonicalId<"center">)=>call(editor,{method:"GET",path:"context",...(centerId?{resource:{centerId}}:{})});
    const allowed=await context(centerA);
    expect(allowed).toMatchObject({status:200,body:{data:{studentProfileEditAllowed:true}}});
    const otherCenter=await context(centerB);
    expect(otherCenter).toMatchObject({status:200,body:{data:{studentProfileEditAllowed:false}}});
    // Legacy union remains present but must never be interpreted as Center-specific.
    expect((otherCenter.body as {data:{permissionKeys:string[]}}).data.permissionKeys).toContain("student.profile.edit");
    const legacy=await context();
    expect(legacy.status).toBe(200);
    expect(Object.hasOwn((legacy.body as {data:object}).data,"studentProfileEditAllowed")).toBe(false);
    await access.removeRoleAssignment(createRequestContext("development"),founder,grantId);
    expect(await context(centerA)).toMatchObject({status:200,body:{data:{studentProfileEditAllowed:false}}});
  });
});

describe("PAP-1787 / PAP-1365 Center Student birth profile PATCH",()=>{
  const birthRequest=(studentId:string,centerId:CanonicalId<"center">|undefined,b:Record<string,unknown>):BoAccessRequest=>({
    method:"PATCH",path:"students/"+studentId+"/birth-profile",...(centerId?{resource:{centerId}}:{}),body:b
  });
  const birthBody=(expectedVersion:number,values:Record<string,unknown>={})=>({
    birthYear:2008,birthMonth:4,birthDay:23,birthPrecision:"FULL_DATE",expectedVersion,...values
  });
  it("updates exact nullable precision with Center grant, CAS and audit without logging DOB values",async()=>{
    const id=await student(centerA),editor=await boUser("pap1787-birth-editor",["team.bo.access","student.birth_profile.edit"],"CENTER",centerA);
    await expect(db.prepare("UPDATE persons SET birth_year=2008,version=version+1 WHERE id=(SELECT person_id FROM person_student_profile_links WHERE student_profile_id=?)").bind(id).run()).rejects.toThrow("IDENTITY_BIRTH_PRECISION_INVALID");
    const updated=await call(editor,birthRequest(id,centerA,birthBody(1)));
    expect(updated).toMatchObject({status:200,body:{data:{birthYear:2008,birthMonth:4,birthDay:23,birthPrecision:"FULL_DATE",version:2,status:"ACTIVE"}}});
    const row=await db.prepare("SELECT birth_year,birth_month,birth_day,birth_precision,version FROM student_profile_identity_view WHERE id=?").bind(id).first<Record<string,unknown>>();
    expect(row).toMatchObject({birth_year:2008,birth_month:4,birth_day:23,birth_precision:"FULL_DATE",version:2});
    const event=await db.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='identity.student_updated'").bind(id).first<{payload_json:string}>();
    const payload: unknown = JSON.parse(event!.payload_json);
    expect(payload).toMatchObject({changedFields:["birthYear","birthMonth","birthDay","birthPrecision"],centerId:centerA,birthPrecision:"FULL_DATE"});
    expect(payload).not.toHaveProperty("birthYear");
    expect(payload).not.toHaveProperty("birthMonth");
    expect(payload).not.toHaveProperty("birthDay");
    expect(await countAudit(id)).toBe(1);
    const unknown=await call(editor,birthRequest(id,centerA,birthBody(2,{birthYear:null,birthMonth:null,birthDay:null,birthPrecision:"UNKNOWN"})));
    expect(unknown).toMatchObject({status:200,body:{data:{birthYear:null,birthMonth:null,birthDay:null,birthPrecision:"UNKNOWN",version:3}}});
    expect((await call(editor,birthRequest(id,centerA,birthBody(2)))).status).toBe(409);
    expect(await db.prepare("SELECT student_profile_id FROM person_birth_correction_intents WHERE student_profile_id=?").bind(id).first()).toBeNull();
  });
  it("denies implicit Founder, wrong Center, stale version and invalid precision without extra audit",async()=>{
    const id=await student(centerA),editor=await boUser("pap1787-birth-scope",["team.bo.access","student.birth_profile.edit"],"CENTER",centerA);
    expect((await call(founder,birthRequest(id,centerA,birthBody(1)))).status).toBe(403);
    expect((await call(editor,birthRequest(id,centerB,birthBody(1)))).status).toBe(403);
    expect((await call(editor,birthRequest(id,centerA,birthBody(1,{birthYear:2008,birthMonth:null,birthDay:23,birthPrecision:"FULL_DATE"})))).status).toBe(400);
    expect((await call(editor,birthRequest(id,centerA,birthBody(1,{birthYear:2008,birthMonth:null,birthDay:null,birthPrecision:"YEAR_MONTH"})))).status).toBe(400);
    expect((await call(editor,birthRequest(id,centerA,birthBody(1,{birthYear:2008,birthMonth:2,birthDay:30,birthPrecision:"FULL_DATE"})))).status).toBe(400);
    expect((await call(editor,birthRequest(id,centerA,birthBody(1,{birthYear:2008,birthMonth:4,birthDay:23,birthPrecision:"FULL_DATE",status:"ARCHIVED"})))).status).toBe(400);
    expect(await current(id)).toMatchObject({version:1,status:"ACTIVE"});
    expect(await countAudit(id)).toBe(0);
  });
});