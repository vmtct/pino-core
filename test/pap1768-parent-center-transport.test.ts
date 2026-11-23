// PAP-1768 S3 — Core BO transport & per-Center ACL test, Epic PAP-1384 SCH-PARENTS-GUARDIANS
// All fixtures are disposable local D1, never Staging or Production role grants.
import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";
const db=env.DB,at="2026-11-12T03:00:00.000Z";
const writeKey="identity.parent.center_membership.edit";
type CenterId=CanonicalId<"center">;
let access:AccessService,founder:AccessPrincipal,a:CenterId,b:CenterId,c:CenterId;
let seq=0;
const idem=()=>"PAP1768-S3-LOCAL-"+String(++seq)+"-KEY";
beforeAll(async()=>{
  const f=await ensureFounderBootstrap(db,createRequestContext("development"),"pap1768-s3-founder@pino.invalid");
  await ensurePermissionRegistry(db,createRequestContext("development"));
  access=new AccessService(db);
  founder={userId:f.founderUserId,staffMemberId:null,externalProvider:"local_password",
    externalSubject:"pap1768-s3-founder",email:f.normalizedEmail};
  a=await center("s3A");b=await center("s3B");c=await center("s3C");
});
async function center(label:string):Promise<CenterId>{
  const id=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id,label+"-"+id.slice(-8),label,at,at).run();
  return id;
}
async function parent(direct:CenterId[]){
  const id=createCanonicalId<"parent_user">();
  await db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)")
    .bind(id,"PAP1768 S3 local",at,at).run();
  for(const centerId of direct){
    await db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?)")
      .bind(id,centerId,"pap1768-s3",at).run();
  }
  return id;
}
async function actor(label:string,centers:CenterId[],allowEdit=true):Promise<AccessPrincipal>{
  const userId=createCanonicalId<"access_user">(),email=label+"-"+userId.slice(-8)+"@pino.invalid";
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
    .bind(userId,at,at).run();
  const roleId=await access.createRole(createRequestContext("development"),founder,{
    roleKey:label+"-"+userId.slice(-8),displayName:label,
    permissionKeys:["team.bo.access","identity.parent_directory.view",...(allowEdit?[writeKey]:[])],
  });
  for(const centerId of centers)
    await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"CENTER",scopeId:centerId});
  return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:label,email};
}
const patch=(parentId:string,selected:CenterId,centers:CenterId[],
  overrides:Partial<BoAccessRequest>={}):BoAccessRequest=>({
    method:"PATCH",path:"identity/parents/"+parentId+"/centers",
    resource:{centerId:selected},body:{centerIds:centers,expectedVersion:1},
    idempotencyKey:idem(),...overrides,
  });
const call=(actor:AccessPrincipal,request:BoAccessRequest)=>executeBoAccessAsPrincipal(env,request,actor);
async function state(id:string){
  const p=await db.prepare("SELECT version FROM parent_users WHERE id=?").bind(id).first<{version:number}>();
  const active=(await db.prepare("SELECT center_id FROM parent_center_affiliations WHERE parent_user_id=? AND status='ACTIVE' ORDER BY center_id").bind(id).all<{center_id:string}>()).results.map(x=>x.center_id);
  const events=(await db.prepare("SELECT id FROM audit_events WHERE subject_type='parent_user' AND subject_id=? AND action='identity.parent_center_membership_updated'").bind(id).all<{id:string}>()).results;
  return{version:p?.version,active,auditCount:events.length};
}
describe("PAP-1768 S3 BO Parent Center mutation, effective per-Center rights",()=>{
  it("A+B Manager adds B, CAS & audited idempotent replay",async()=>{
    const p=await parent([a]),manager=await actor("s3-multi",[a,b]),request=patch(p,a,[a,b]);
    expect(await call(manager,request)).toMatchObject({status:200,body:{data:{parentId:p,version:2,addedCenterIds:[b],changed:true}}});
    expect(await state(p)).toMatchObject({version:2,auditCount:1});
    expect((await state(p)).active.sort()).toEqual([a,b].sort());
    expect((await call(manager,request)).status).toBe(200);
    expect((await state(p)).auditCount).toBe(1);
  });
  it("A-only Manager cannot add B and does not remove foreign B on save",async()=>{
    const manager=await actor("s3-only-a",[a]),p=await parent([a,b]);
    expect((await call(manager,patch(p,a,[a,b]))).status).toBe(403);
    expect((await call(manager,patch(p,a,[a]))).status).toBe(200);
    expect(await state(p)).toMatchObject({version:1,auditCount:0});
    expect((await state(p)).active.sort()).toEqual([a,b].sort());
  });
  it("Viewer cannot use Center writer despite name/create unrelated grants",async()=>{
    const p=await parent([a]),viewer=await actor("s3-view-only",[a],false);
    expect((await call(viewer,patch(p,a,[a,b]))).status).toBe(403);
    expect((await state(p)).auditCount).toBe(0);
  });
  it("Rejects foreign selected Center, duplicate and unexpected status field",async()=>{
    const p=await parent([a]),manager=await actor("s3-selected",[a,b]);
    expect((await call(manager,patch(p,b,[a,b]))).status).toBe(403);
    expect((await call(manager,patch(p,a,[a],{body:{centerIds:[a],expectedVersion:1,status:"ARCHIVED"}}))).status).toBe(400);
    expect((await call(manager,patch(p,a,[a,a]))).status).toBe(400);
    expect((await state(p)).version).toBe(1);
  });
  it("Real Founder core BO superpower can edit active Centers without synthetic Manager grant",async()=>{
    const p=await parent([c]);
    const r=await call(founder,patch(p,c,[c,b]));
    expect(r.status).toBe(200);
    expect((await state(p)).active.sort()).toEqual([b,c].sort());
  });
});
