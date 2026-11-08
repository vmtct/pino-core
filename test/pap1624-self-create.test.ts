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
const e={...env,STAFF_PASSWORD_PEPPER:"pap1624-local-create-self-strong-secret-32-chars"};
let founder:AccessPrincipal,access:AccessService;
beforeAll(async()=>{
 const result=await ensureFounderBootstrap(db,context,"pap1624-founder@pino.invalid");
 await ensurePermissionRegistry(db,context);
 access=new AccessService(db);
 founder={userId:result.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap1624-founder",email:result.normalizedEmail};
});
async function setup(){
 const person=createCanonicalId<"person">(),student=createCanonicalId<"student_profile">(),center=createCanonicalId<"center">();
 await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
  .bind(center,"pap1624-"+center.slice(-12),"PAP1624 Center",at,at).run();
 await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at).run();
 await db.prepare("INSERT INTO student_profiles(id,display_name,birth_precision,status,created_at,updated_at,version) VALUES(?,?,'UNKNOWN','ACTIVE',?,?,1)")
  .bind(student,"Self Create Test",at,at).run();
 await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)")
  .bind(student,person,at).run();
 await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','pap1624-test',?)")
  .bind(student,center,at).run();
 return {person,student,center};
}
const call=(actor:AccessPrincipal,centerId:string,body:unknown,method="POST")=>
 executeBoAccessAsPrincipal(e,{method,path:"pinoria/avatars",resource:{centerId},body},actor);

describe("PAP-1624 / PNR-WARD FG2 canonical BO Create Self",()=>{
 it("creates one audited Self from linked eligible Person; repeated POST rejects duplicate without Starter",async()=>{
  const x=await setup();
  const first=await call(founder,x.center,{personId:x.person});
  expect(first.status,JSON.stringify(first.body)).toBe(201);
  const self=(first.body as {data:{id:string,personId:string}}).data;
  expect(self.personId).toBe(x.person);
  expect(self.id).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/i);
  const stored=await db.prepare("SELECT id,person_id FROM pinoria_selfs WHERE person_id=?").bind(x.person).all();
  expect(stored.results).toHaveLength(1);
  expect(await db.prepare("SELECT COUNT(*) total FROM pinoria_self_item_ownership WHERE self_id=?").bind(self.id).first<{total:number}>()).toMatchObject({total:0});
  expect(await db.prepare("SELECT COUNT(*) total FROM pinoria_self_loadout_slots WHERE self_id=?").bind(self.id).first<{total:number}>()).toMatchObject({total:0});
  const second=await call(founder,x.center,{personId:x.person});
  expect(second.status).toBe(409);
  const count=await db.prepare("SELECT COUNT(*) total FROM pinoria_selfs WHERE person_id=?").bind(x.person).first<{total:number}>();
  expect(count?.total).toBe(1);
 });
 it("fails closed for unlinked, wrong Center and malformed body",async()=>{
  const x=await setup(),y=await setup();
  expect((await call(founder,y.center,{personId:x.person})).status).toBe(404);
  expect((await call(founder,x.center,{personId:"bad"})).status).toBe(400);
  expect((await call(founder,x.center,{personId:x.person,hidden:true})).status).toBe(400);
  const unlinked=createCanonicalId<"person">();
  await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(unlinked,at,at).run();
  expect((await call(founder,x.center,{personId:unlinked})).status).toBe(404);
  expect((await call(founder,x.center,{}, "DELETE")).status).toBe(404);
 });
 it("denies an authenticated BO actor with Directory view but without Create permission",async()=>{
  const x=await setup(),actorId=createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actorId,at,at).run();
  const roleId=await access.createRole(context,founder,{roleKey:"pap1624-"+actorId.slice(-12),displayName:"Directory only",permissionKeys:["team.bo.access","pinoria.avatar.directory.view"]});
  await access.assignRole(context,founder,{userId:actorId,roleId,scopeType:"CENTER",scopeId:x.center});
  const actor:AccessPrincipal={userId:actorId,staffMemberId:null,externalProvider:"local_password",externalSubject:actorId,email:"test@pino.invalid"};
  expect((await call(actor,x.center,{personId:x.person})).status).toBe(403);
  expect(await db.prepare("SELECT id FROM pinoria_selfs WHERE person_id=?").bind(x.person).first()).toBeNull();
 });
});
