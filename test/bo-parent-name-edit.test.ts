// PAP-1763 / Epic PAP-1384 SCH-PARENTS-GUARDIANS: FSG5 name-only Parent Edit.
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ParentDirectoryReadService} from "../src/modules/identity/application/parent-directory-read-service";
import {GuardianRelationshipService} from "../src/modules/identity/application/guardian-relationship-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";

const db=env.DB,at="2026-11-08T02:00:00.000Z";
let access:AccessService,founder:AccessPrincipal,centerA:CanonicalId<"center">,centerB:CanonicalId<"center">;
beforeAll(async()=>{
  const b=await ensureFounderBootstrap(db,createRequestContext("development"),"pap1763-parent-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);
  founder={userId:b.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap1763-founder",email:b.normalizedEmail};
  centerA=await center("pap1763-a");centerB=await center("pap1763-b");
});
async function center(label:string){
  const id=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id,label+"-"+id.slice(-6),label,at,at).run();
  return id;
}
async function parent(affiliation:CanonicalId<"center">|null=centerA){
  // PAP-2273 · Core migration verification and M3 handoff: this write-path fixture uses the canonical actor table and explicit Person link.
  const id=createCanonicalId<"parent_user">(),personId=createCanonicalId<"person">();
  await db.prepare("INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)")
    .bind(id,at,at).run();
  await db.prepare("INSERT INTO persons(id,full_name,birth_precision,created_at,updated_at,version) VALUES(?,?,'UNKNOWN',?,?,1)")
    .bind(personId,"Old Parent",at,at).run();
  await db.prepare("INSERT INTO person_parent_user_links(parent_user_id,person_id,link_source,created_at) VALUES(?,?,'PARENT_PINORIA_PROVISIONING',?)")
    .bind(id,personId,at).run();
  if(affiliation)await db.prepare(
    "INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?,NULL)")
    .bind(id,affiliation,"pap1763-center-proof",at).run();
  return id;
}
async function actor(prefix:string,permissionKeys:string[],centerId:CanonicalId<"center">=centerA):Promise<AccessPrincipal>{
  const userId=createCanonicalId<"access_user">(),email=prefix+"-"+userId.slice(-8)+"@pino.invalid";
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
    .bind(userId,at,at).run();
  const roleId=await access.createRole(createRequestContext("development"),founder,{
    roleKey:prefix+"-"+userId.slice(-8),displayName:prefix,permissionKeys,
  });
  await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"CENTER",scopeId:centerId});
  return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:prefix+"-"+userId,email};
}
const body={displayName:"Updated Parent",expectedVersion:1};
const req=(id:string,centerId:CanonicalId<"center">|null=centerA,payload:Record<string,unknown>=body):BoAccessRequest=>({
  method:"PATCH",path:"identity/parents/"+id,...(centerId?{resource:{centerId}}:{}),body:payload,
});
const call=(user:AccessPrincipal,r:BoAccessRequest)=>executeBoAccessAsPrincipal(env,r,user);
async function state(id:string){
  return db.prepare("SELECT display_name,status,version FROM parent_user_identity_view WHERE id=?").bind(id)
    .first<{display_name:string;status:string;version:number}>();
}
async function audit(id:string){
  const rows=await db.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='identity.parent_user_updated'")
    .bind(id).all<{payload_json:string}>();
  return rows.results;
}

describe("PAP-1763 FSG5 bounded Parent name-only Edit",()=>{
  it("requires distinct Center Edit+View grants, updates name/CAS/audit exactly once and read projection version",async()=>{
    const id=await parent();
    const user=await actor("pap1763-allowed",["team.bo.access","identity.parent.edit","identity.parent_directory.view"]);
    const response=await call(user,req(id));
    expect(response).toMatchObject({status:200,body:{data:{id,displayName:"Updated Parent",status:"ACTIVE",version:2}}});
    expect(await state(id)).toMatchObject({display_name:"Updated Parent",status:"ACTIVE",version:2});
    const events=await audit(id);
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]!.payload_json)).toMatchObject({changedFields:["displayName"],centerId:centerA});
    expect(events[0]!.payload_json).not.toContain("Old Parent");
    expect(events[0]!.payload_json).not.toContain("Updated Parent");
    const directory=await new ParentDirectoryReadService(db).directory({centerIds:[centerA]});
    expect(directory.items.find(row=>row.id===id)).toMatchObject({displayName:"Updated Parent",version:2});
    expect((await call(user,req(id))).status).toBe(409);
    expect(await audit(id)).toHaveLength(1);
  });
  it("blocks Create-only or View-only grants, foreign Center and an unauthorized Parent without mutations",async()=>{
    const id=await parent(centerB),id2=await parent(centerA);
    const creator=await actor("pap1763-create-only",["team.bo.access","identity.parent.create","identity.parent_directory.view"]);
    const viewer=await actor("pap1763-view-only",["team.bo.access","identity.parent_directory.view"]);
    const editor=await actor("pap1763-edit-other",["team.bo.access","identity.parent.edit","identity.parent_directory.view"]);
    expect((await call(creator,req(id2))).status).toBe(403);
    expect((await call(viewer,req(id2))).status).toBe(403);
    expect((await call(editor,req(id,centerB))).status).toBe(403);
    expect((await call(editor,req(id,centerA))).status).toBe(403);
    expect(await state(id)).toMatchObject({version:1,display_name:"Old Parent"});
    expect(await audit(id)).toHaveLength(0);
    expect(await audit(id2)).toHaveLength(0);
  });
  it("rejects missing selected Center, extra fields, malformed name and version before write",async()=>{
    const id=await parent();
    const user=await actor("pap1763-inputs",["team.bo.access","identity.parent.edit","identity.parent_directory.view"]);
    expect((await call(user,req(id,null))).status).toBe(400);
    expect((await call(user,req(id,centerA,{...body,status:"ARCHIVED"}))).status).toBe(400);
    expect((await call(user,req(id,centerA,{...body,contact:"unmasked"}))).status).toBe(400);
    expect((await call(user,req(id,centerA,{displayName:"",expectedVersion:1}))).status).toBe(400);
    expect((await call(user,req(id,centerA,{displayName:"x".repeat(161),expectedVersion:1}))).status).toBe(400);
    expect((await call(user,req(id,centerA,{...body,expectedVersion:0}))).status).toBe(400);
    expect(await state(id)).toMatchObject({version:1,display_name:"Old Parent"});
    expect(await audit(id)).toHaveLength(0);
  });
  it("edits a current linked Parent in the authorized Student Center without fabricating a direct affiliation",async()=>{
    const id=await parent(null);
    // PAP-2273 · Core migration verification and M3 handoff: the linked Student fixture uses canonical actor and Person rows.
    const studentId=createCanonicalId<"student_profile">(),studentPersonId=createCanonicalId<"person">();
    await db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)")
      .bind(studentId,at,at).run();
    await db.prepare("INSERT INTO persons(id,full_name,birth_year,birth_precision,created_at,updated_at,version) VALUES(?, ?,2018,'YEAR_ONLY',?,?,1)")
      .bind(studentPersonId,"PAP1763 Linked Student",at,at).run();
    await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)")
      .bind(studentId,studentPersonId,at).run();
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'FOUNDER_LEGACY',?,?)")
      .bind(studentId,centerA,"pap1763-linked",at).run();
    await new GuardianRelationshipService(db).create(createRequestContext("development"),{
      studentId,parentUserId:id,relationshipType:"PARENT",isPrimaryGuardian:true,effectiveFrom:"2026-10-01T00:00:00.000Z",
    });
    const user=await actor("pap1763-linked",["team.bo.access","identity.parent.edit","identity.parent_directory.view"]);
    const result=await call(user,req(id));
    expect(result).toMatchObject({status:200,body:{data:{displayName:"Updated Parent",status:"ACTIVE",version:2}}});
    expect(await audit(id)).toHaveLength(1);
    await db.prepare("UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?").bind(centerB,studentId).run();
    expect((await call(user,req(id,centerA,{displayName:"Another Name",expectedVersion:2}))).status).toBe(403);
    expect(await state(id)).toMatchObject({display_name:"Updated Parent",version:2});
    expect(await audit(id)).toHaveLength(1);
  });
  it("revoked affiliation or inactive Parent cannot be renamed and cannot append audit",async()=>{
    const unlinked=await parent(),inactive=await parent();
    const user=await actor("pap1763-revoke",["team.bo.access","identity.parent.edit","identity.parent_directory.view"]);
    await db.prepare("UPDATE parent_center_affiliations SET status='REVOKED',revoked_at=? WHERE parent_user_id=?").bind(at,unlinked).run();
    await db.prepare("UPDATE parent_users SET status='ARCHIVED' WHERE id=?").bind(inactive).run();
    expect((await call(user,req(unlinked))).status).toBe(403);
    expect((await call(user,req(inactive))).status).toBe(403);
    expect(await audit(unlinked)).toHaveLength(0);
    expect(await audit(inactive)).toHaveLength(0);
  });
});
