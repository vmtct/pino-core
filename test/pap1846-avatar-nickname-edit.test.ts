// PAP-1846 / Epic PAP-1705 PNR-AVATAR-CRUD — Nickname-only Core CAS / ACL / audit.
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const db=env.DB, at=new Date().toISOString(), context=createRequestContext("development");
const e={...env,STAFF_PASSWORD_PEPPER:"pap1846-avatar-nickname-dev-strong-secret-32-chars"};
let founder:AccessPrincipal,access:AccessService;
beforeAll(async()=>{
 const boot=await ensureFounderBootstrap(db,context,"pap1846-founder@pino.invalid");
 await ensurePermissionRegistry(db,context);
 access=new AccessService(db);
 founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap1846-founder",email:boot.normalizedEmail};
});
async function setup(){
 const person=createCanonicalId<"person">(),student=createCanonicalId<"student_profile">(),center=createCanonicalId<"center">();
 await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
  .bind(center,"pap1846-"+center.slice(-12),"PAP1846 Center",at,at).run();
 await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at).run();
 await db.prepare("INSERT INTO student_profiles(id,display_name,birth_precision,status,created_at,updated_at,version) VALUES(?,?,'UNKNOWN','ACTIVE',?,?,1)")
  .bind(student,"PAP1846 Learner",at,at).run();
 await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)")
  .bind(student,person,at).run();
 await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','pap1846-test',?)")
  .bind(student,center,at).run();
 const first=await executeBoAccessAsPrincipal(e,{method:"POST",path:"pinoria/avatars",resource:{centerId:center},body:{personId:person}},founder);
 expect(first.status,JSON.stringify(first.body)).toBe(201);
 return {center,person,student,self:(first.body as {data:{id:string,version:number}}).data.id};
}
const patch=(actor:AccessPrincipal,selfId:string,centerId:string,body:unknown)=>
 executeBoAccessAsPrincipal(e,{method:"PATCH",path:"pinoria/avatars/"+selfId,resource:{centerId},body},actor);
const count=async(selfId:string)=>{
 const r=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE subject_id=? AND action='PINORIA_SELF_NICKNAME_UPDATED_BY_BO'").bind(selfId).first<{total:number}>();
 return r?.total??0;
};
describe("PAP-1846 FSG5 Nickname Core writer: selected Center, atomic CAS & audit",()=>{
 it("Founder effective permission writes normalized Nickname, version/readback, exact audit; stale replay never writes audit",async()=>{
  const x=await setup();
  const positive=await patch(founder,x.self,x.center,{nickname:"  A\u0301nh  ",expectedSelfVersion:1});
  expect(positive.status,JSON.stringify(positive.body)).toBe(200);
  expect((positive.body as {data:{nickname:string,version:number}}).data).toMatchObject({nickname:"Ánh",version:2});
  const stored=await db.prepare("SELECT nickname,version FROM pinoria_selfs WHERE id=?").bind(x.self).first<{nickname:string,version:number}>();
  expect(stored).toMatchObject({nickname:"Ánh",version:2});
  expect(await count(x.self)).toBe(1);
  const audit=await db.prepare("SELECT request_id,actor_type,actor_id,payload_json FROM audit_events WHERE subject_id=? AND action='PINORIA_SELF_NICKNAME_UPDATED_BY_BO'").bind(x.self).first<{request_id:string,actor_type:string,actor_id:string,payload_json:string}>();
  expect(audit?.actor_id).toBe(founder.userId);
  expect(JSON.parse(audit!.payload_json)).toMatchObject({centerId:x.center,changedFields:["nickname"],previousNickname:null,nickname:"Ánh"});
  const stale=await patch(founder,x.self,x.center,{nickname:"Other",expectedSelfVersion:1});
  expect(stale.status).toBe(409);expect(await count(x.self)).toBe(1);
  const clear=await patch(founder,x.self,x.center,{nickname:null,expectedSelfVersion:2});
  expect(clear.status).toBe(200);
  expect((clear.body as {data:{nickname:null,version:number}}).data).toMatchObject({nickname:null,version:3});
  expect(await count(x.self)).toBe(2);
  const listing=await executeBoAccessAsPrincipal(e,{method:"GET",path:"pinoria/avatars",resource:{centerId:x.center},body:{limit:20}},founder);
  expect(listing.status).toBe(200);
  const data=(listing.body as {data:{items:{pinoriaSelfId:string,selfVersion:number}[]}}).data;
  expect(data.items.find(z=>z.pinoriaSelfId===x.self)?.selfVersion).toBe(3);
 });
 it("fails closed for wrong Center, malformed fields, archived status, absent Avatar and no edit grant",async()=>{
  const x=await setup(),y=await setup();
  expect((await patch(founder,x.self,y.center,{nickname:"X",expectedSelfVersion:1})).status).toBe(404);
  expect((await patch(founder,x.self,x.center,{nickname:" ",expectedSelfVersion:1})).status).toBe(400);
  expect((await patch(founder,x.self,x.center,{nickname:"X",expectedSelfVersion:1,status:"ARCHIVED"})).status).toBe(400);
  expect((await patch(founder,x.self,x.center,{nickname:"X",expectedSelfVersion:0})).status).toBe(400);
  expect((await patch(founder,createCanonicalId<"pinoria_self">(),x.center,{nickname:"X",expectedSelfVersion:1})).status).toBe(404);
  const actorId=createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actorId,at,at).run();
  const roleId=await access.createRole(context,founder,{roleKey:"pap1846-"+actorId.slice(-12),displayName:"Avatar Directory only",permissionKeys:["team.bo.access","pinoria.avatar.directory.view"]});
  await access.assignRole(context,founder,{userId:actorId,roleId,scopeType:"CENTER",scopeId:x.center});
  const actor:AccessPrincipal={userId:actorId,staffMemberId:null,externalProvider:"local_password",externalSubject:actorId,email:"pap1846-manager@pino.invalid"};
  expect((await patch(actor,x.self,x.center,{nickname:"X",expectedSelfVersion:1})).status).toBe(403);
  await db.prepare("UPDATE pinoria_selfs SET status='ARCHIVED' WHERE id=?").bind(x.self).run();
  expect((await patch(founder,x.self,x.center,{nickname:"X",expectedSelfVersion:1})).status).toBe(409);
  expect(await count(x.self)).toBe(0);
 });
});