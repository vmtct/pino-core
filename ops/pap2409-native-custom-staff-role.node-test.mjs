/** PAP-2409 / PAP-2512: real Core service on isolated SQLite only. */
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {AccessService} from "../src/modules/access-control/application/access-service.ts";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap.ts";
import {StaffRegistrationCenterPolicy} from "../src/app/staff-registration-selected-center-policy.ts";
import {createRequestContext} from "../src/app/request-context.ts";
import {createCanonicalId} from "../src/platform/ids/canonical-id.ts";
import {successor} from "./pap2409-custom-staff-successor.rehearsal.mjs";

class Statement{
 constructor(raw,query,params=[]){this.raw=raw;this.query=query;this.params=params;}
 bind(...params){return new Statement(this.raw,this.query,params);}
 async first(column){const row=this.raw.prepare(this.query).get(...this.params);return row?(column?row[column]:row):null;}
 async all(){return {results:this.raw.prepare(this.query).all(...this.params),success:true,meta:{changes:0}};}
 async run(){return {results:[],success:true,meta:{changes:Number(this.raw.prepare(this.query).run(...this.params).changes)}};}
}
function fixture(){
 const raw=new DatabaseSync(":memory:");
 raw.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../migrations/",import.meta.url);
 for(const f of readdirSync(dir).filter(f=>/^\d{4}_.+\.sql$/.test(f)&&f.slice(0,4)<="0219").sort()){
  raw.exec("BEGIN");raw.exec(readFileSync(new URL(f,dir),"utf8"));raw.exec("COMMIT");
 }
 const db={prepare:q=>new Statement(raw,q),batch:async items=>{
  raw.exec("BEGIN");try{const result=[];for(const item of items)result.push(await item.run());raw.exec("COMMIT");return result;}catch(e){raw.exec("ROLLBACK");throw e;}
 }};
 return {raw,db};
}
const dev=()=>createRequestContext("development");
const ctx=(actor,environment="staging")=>({...createRequestContext(environment),actor:{actorType:"user",actorId:actor.userId,subject:actor.externalSubject}});
test("PAP-2409 canonical HO empty custom Staff creation after successor only; ordinary Founder, audit, receipt and unchanged onboarding eligibility",async()=>{
 const {raw,db}=fixture();
 try{
  const access=new AccessService(db),boot=await ensureFounderBootstrap(db,dev(),"pap2409-founder-local@pino.invalid");
  const founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap2409-founder-local",email:boot.normalizedEmail};
  const managerId=createCanonicalId(),at=new Date().toISOString(),center=createCanonicalId(),foreign=createCanonicalId();
  raw.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").run(managerId,at,at);
  for(const [id,key] of [[center,"pap2409-local-center"],[foreign,"pap2409-local-foreign"]])raw.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").run(id,key,key,at,at);
  const manager={userId:managerId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap2409-manager-local",email:"pap2409-manager-local@pino.invalid"};
  const managerRole=await access.createRole(dev(),founder,{roleKey:"pap2409-local-manager",displayName:"Local Manager",permissionKeys:["team.bo.access","staff.registration.view","staff.registration.review"]});
  await access.assignRole(dev(),founder,{userId:managerId,roleId:managerRole,scopeType:"CENTER",scopeId:center});
  const policy=new StaffRegistrationCenterPolicy(db,access);
  const input={roleKey:"staff",displayName:"Staff",description:null,permissionKeys:[]};
  const call=(body=input,key="staff-create")=>access.createNativeHoCustomRole(ctx(founder),founder,body,key);
  const count=()=>raw.prepare("SELECT count(*) n FROM access_roles WHERE role_key='staff'").get().n;
  const conflict=e=>e.httpStatus===409;
  await assert.rejects(call(),conflict);
  assert.equal(count(),0);
  raw.exec("BEGIN");try{raw.exec(successor);raw.exec("COMMIT")}catch(e){raw.exec("ROLLBACK");throw e;}
  // Incomplete successor cannot admit creation even if the insert trigger is present.
  const saved=raw.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='access_staff_custom_key_delete'").get().sql;
  raw.exec("DROP TRIGGER access_staff_custom_key_delete");
  await assert.rejects(call(),conflict);
  raw.exec(saved);
  await assert.rejects(access.createNativeHoCustomRole(ctx(manager),manager,input,"not-founder"),e=>e.httpStatus===403);
  await assert.rejects(access.createNativeHoCustomRole(ctx(manager),founder,input,"wrong-actor"),e=>e.httpStatus===403);
  await assert.rejects(access.createNativeHoCustomRole(ctx(founder,"production"),founder,input,"prod"),e=>e.httpStatus===403);
  await assert.rejects(call({...input,permissionKeys:["staff.schedule.view_self"]},"nonempty"),e=>e.httpStatus===400);
  await assert.rejects(call({...input,roleType:"system"},"system"),e=>e.httpStatus===400);
  await assert.rejects(access.createRole(dev(),founder,{roleKey:"staff",displayName:"Staff"}),conflict);
  await assert.rejects(access.duplicateRole(dev(),founder,managerRole,{roleKey:"staff",displayName:"Staff"}),conflict);
  assert.equal(count(),0);
  const roleId=await call();
  assert.equal(await call(),roleId);
  await assert.rejects(call({...input,displayName:"Changed"}),conflict);
  await assert.rejects(call(input,"duplicate"),conflict);
  assert.equal(count(),1);
  const role=await access.getRole(founder,roleId,{});
  assert.equal(role.roleType,"custom");assert.equal(role.status,"active");
  assert.deepEqual(role.permissionKeys,[]);assert.equal(role.assignmentCount,0);
  assert.equal(raw.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='ACCESS_ROLE_CREATED' AND actor_id=?").get(roleId,founder.userId).n,1);
  assert.equal(raw.prepare("SELECT count(*) n FROM command_receipts WHERE subject_id=? AND command_scope='access.ho-role.create'").get(roleId).n,1);
  assert.deepEqual(await policy.listEligibleRoles(manager,center),[]);
  // Existing authorized role editor, synthetic DB only. No change to the policy or actual grants.
  const keys=["staff.profile.view_self","staff.schedule.view_self"];
  await access.updateRole(dev(),founder,roleId,{permissionKeys:keys,expectedUpdatedAt:role.updatedAt});
  assert.deepEqual(await policy.listEligibleRoles(manager,center),[{id:roleId,displayName:"Staff"}]);
  assert.deepEqual(await policy.requireStaffAssignment(center,[{roleId,scopeType:"CENTER",scopeId:center}]),keys);
  await assert.rejects(policy.listEligibleRoles(manager,foreign));
  await assert.rejects(policy.requireStaffAssignment(center,[{roleId,scopeType:"GLOBAL",scopeId:null}]));
  const refreshed=await access.getRole(founder,roleId,{});
  await access.updateRole(dev(),founder,roleId,{permissionKeys:[...keys,"team.bo.access"],expectedUpdatedAt:refreshed.updatedAt});
  assert.deepEqual(await policy.listEligibleRoles(manager,center),[]);
  assert.equal(raw.prepare("SELECT count(*) n FROM access_role_assignments WHERE role_id=?").get(roleId).n,0);
 }finally{raw.close();}
});
