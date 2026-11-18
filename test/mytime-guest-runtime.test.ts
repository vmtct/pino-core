/** PAP-2146 MT-GUEST: actual mounted BO, canonical AccessService and local D1. */
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";
const db=env.DB,ctx=()=>createRequestContext("development"),at="2026-08-23T00:00:00.000Z";
let access:AccessService,founder:AccessPrincipal,a:CanonicalId<"center">,b:CanonicalId<"center">;
const actions=["identity.mytime_guest.view","identity.mytime_guest.create","identity.mytime_guest.edit"];
const base="identity/mytime-guests";
async function center(name:string){const id=createCanonicalId<"center">();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,name+"-"+id.slice(-6),name,at,at).run();return id;}
async function actor(prefix:string,permissions:string[],scopeId:CanonicalId<"center">|null,bo=true){const uid=createCanonicalId<"access_user">(),email=prefix+"-"+uid.slice(-8)+"@pino.invalid";await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(uid,at,at).run();const role=await access.createRole(ctx(),founder,{roleKey:prefix+"-"+uid.slice(-8),displayName:prefix,permissionKeys:[...(bo?["team.bo.access"]:[]),...permissions]});const assignmentId=await access.assignRole(ctx(),founder,{userId:uid,roleId:role,scopeType:scopeId?"CENTER":"GLOBAL",scopeId});const principal:AccessPrincipal={userId:uid,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+uid,email};return {principal,assignmentId};}
const call=(p:AccessPrincipal,request:BoAccessRequest)=>executeBoAccessAsPrincipal(env,request,p);
const path=(centerId:string,id?:string)=>base+(id?"/"+id:"")+"?centerId="+centerId;
const create=(p:AccessPrincipal,centerId:string,key:string,body:unknown={name:"QA Guest",gender:"FEMALE",phone:"0900000001"})=>call(p,{method:"POST",path:path(centerId),body,idempotencyKey:key});
beforeAll(async()=>{const boot=await ensureFounderBootstrap(db,ctx(),"mytime-guest-founder@pino.invalid");await ensurePermissionRegistry(db,ctx());access=new AccessService(db);founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};a=await center("guest-a");b=await center("guest-b");});
describe("PAP-2146 mounted actual Guest",()=>{
 it("Manager create replay patch, Founder read, audit & actual Person link",async()=>{
  const m=await actor("guest-manager",actions,a);const first=await create(m.principal,a,"guest-mount-create-001");expect(first.status).toBe(201);
  const data=(first.body as {data:{guest:{id:string;personId:string;version:number}}}).data;const id=data.guest.id;
  expect(data).toMatchObject({guest:{name:"QA Guest",centerId:a,version:1},committedVersion:1,replayed:false});
  expect((await create(m.principal,a,"guest-mount-create-001")).body).toMatchObject({data:{guest:{id},replayed:true}});
  const changed=await call(m.principal,{method:"PATCH",path:path(a,id),body:{name:"QA Updated",expectedVersion:1},idempotencyKey:"guest-mount-patch-001"});expect(changed).toMatchObject({status:200,body:{data:{guest:{id,name:"QA Updated",version:2}}}});
  expect(await call(founder,{method:"GET",path:path(a,id)})).toMatchObject({status:200,body:{data:{id,version:2}}});
  expect((await call(m.principal,{method:"GET",path:path(a)})).body).toMatchObject({data:{scopeCenterId:a,guests:[{id}]}});
  expect((await call(m.principal,{method:"GET",path:path(a,id+"/history")})).status).toBe(403);
  const history=await call(founder,{method:"GET",path:path(a,id+"/history")});expect(history.status).toBe(200);expect((history.body as {data:{events:unknown[]}}).data.events).toHaveLength(2);expect(JSON.stringify(history.body)).not.toContain("0900000001");
  expect((await call(m.principal,{method:"PATCH",path:path(a,id),body:{name:"Stale",expectedVersion:1},idempotencyKey:"guest-mount-patch-002"})).status).toBe(409);
  expect(await db.prepare("SELECT id FROM persons WHERE id=?").bind(data.guest.personId).first()).toBeTruthy();
  await access.removeRoleAssignment(ctx(),founder,m.assignmentId);expect((await call(m.principal,{method:"GET",path:path(a,id)})).status).toBe(403);
 });
 it("deny foreign Center, read-only, missing BO, non-Founder GLOBAL and unsupported operations",async()=>{
  const m=await actor("guest-negative",actions,a),reader=await actor("guest-reader",[actions[0]!],a),global=await actor("guest-global",actions,null),staff=await actor("guest-staff",["toppi.attendance.view"],a,false);
  expect((await create(m.principal,b,"guest-foreign-000001")).status).toBe(403);
  expect((await create(reader.principal,a,"guest-reader-0000001")).status).toBe(403);
  expect((await call(global.principal,{method:"GET",path:path(a)})).status).toBe(403);
  expect((await call(staff.principal,{method:"GET",path:path(a)})).status).toBe(403);
  expect((await create(m.principal,a,"guest-unknown-000001",{status:"ACTIVE"})).status).toBe(400);
  expect((await call(m.principal,{method:"GET",path:path(a)+"&centerId="+b})).status).toBe(400);
  expect((await call(m.principal,{method:"POST",path:path(a,"publish"),body:{},idempotencyKey:"guest-publish-000001"})).status).toBe(405);
 });
});
