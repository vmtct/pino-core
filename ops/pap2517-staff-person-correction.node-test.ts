import {dispatchStaffOnboardingTransport} from "../src/transport/bo/staff-onboarding-transport";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {DatabaseSync,type SQLInputValue} from "node:sqlite";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {StaffCurrentPersonEditService,normalizeStaffPersonEdit} from "../src/app/staff-current-person-edit-service";
// Test-only in-memory SQLite adapter. No network, worker binding, remote D1, or real account.
class Statement {
  constructor(readonly raw:DatabaseSync,readonly query:string,readonly params:SQLInputValue[]=[]){}
  bind(...params:SQLInputValue[]){return new Statement(this.raw,this.query,params)}
  first<T>(column?:string):Promise<T|null>{
    const row=this.raw.prepare(this.query).get(...this.params);
    return Promise.resolve((row?(column?row[column]:row):null) as T|null);
  }
  all<T>():Promise<{results:T[];success:boolean;meta:{changes:number}}>{
    return Promise.resolve({results:this.raw.prepare(this.query).all(...this.params) as T[],success:true,meta:{changes:0}});
  }
  run(){const changes=Number(this.raw.prepare(this.query).run(...this.params).changes);return Promise.resolve({results:[],success:true,meta:{changes}})}
}
function inMemory(){
  const raw=new DatabaseSync(":memory:");raw.exec("PRAGMA foreign_keys=ON");
  const migrations=new URL("../migrations/",import.meta.url);
  for(const f of readdirSync(migrations).filter(f=>f.endsWith(".sql")).sort()){
    raw.exec("BEGIN");raw.exec(readFileSync(new URL(f,migrations),"utf8"));raw.exec("COMMIT");
  }

  const db={prepare:(q:string)=>new Statement(raw,q),batch:async (items:Statement[])=>{
    raw.exec("BEGIN");try{const results=[];for(const s of items)results.push(await s.run());raw.exec("COMMIT");return results}catch(e){raw.exec("ROLLBACK");throw e}
  }} as unknown as D1Database;
  return {raw,db};
}

const ctx=()=>createRequestContext("development");
const now=new Date("2026-12-02T09:00:00Z"),at=now.toISOString();
async function fixture(permissions=["team.bo.access","staff.record.view","staff.record.update"]){
 const {raw,db}=inMemory();
 try{
  const boot=await ensureFounderBootstrap(db,ctx(),"person-edit-founder@pino.invalid");
  await ensurePermissionRegistry(db,ctx());
  const access=new AccessService(db);
  const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-founder",email:boot.normalizedEmail};
  const centerId=createCanonicalId<"center">(),otherCenter=createCanonicalId<"center">(),staffId=createCanonicalId<"staff_member">(),personId=createCanonicalId<"person">(),userId=createCanonicalId<"access_user">(),membershipId=createCanonicalId<"staff_center_membership">();
  for(const c of [centerId,otherCenter])raw.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").run(c,c,"Synthetic Center",at,at);
  raw.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)").run(staffId,"Synthetic Directory","staff@pino.invalid",at,at);
  raw.prepare("INSERT INTO persons(id,full_name,gender,birth_year,birth_precision,created_at,updated_at,version) VALUES(?,'Synthetic Person',NULL,2000,'YEAR_ONLY',?,?,1)").run(personId,at,at);
  raw.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)").run(staffId,personId,at);
  raw.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").run(userId,at,at);
  raw.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT',?,?,?,?,?)").run(membershipId,staffId,centerId,"synthetic-"+membershipId,at,founder.userId,at,founder.userId);
  const roleId=await access.createRole(ctx(),founder,{roleKey:"person-editor",displayName:"Synthetic Person editor",permissionKeys:permissions});
  const assignment=await access.assignRole(ctx(),founder,{userId,roleId,scopeType:"CENTER",scopeId:centerId});
  const principal:AccessPrincipal={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-person-editor",email:"editor@pino.invalid"};
  const service=new StaffCurrentPersonEditService(db,access,()=>now);
  const edit=(field:string,value:unknown,version=1)=>({field,value,expectedPersonId:personId,expectedPersonVersion:version});
  const snapshot=()=>raw.prepare("SELECT full_name,gender,mobile,birth_precision,birth_year,birth_month,birth_day,version FROM persons WHERE id=?").get(personId);
  const audits=()=>raw.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='identity.person_demographics_updated'").all(personId);
  return {raw,db,access,founder,centerId,otherCenter,staffId,personId,membershipId,principal,service,edit,snapshot,audits,assignment};
 }catch(e){raw.close();throw e;}
}
void test("PAP-2517 canonical name, gender and date correction; no directory or credential mutation",async()=>{
 const f=await fixture();
 try{
  const original=f.raw.prepare("SELECT * FROM workforce_staff_members WHERE id=?").get(f.staffId);
  assert.equal((await f.service.update(ctx(),f.principal,f.staffId,f.centerId,f.edit("fullName","  Synthetic Corrected  "))).personVersion,2);
  assert.equal((await f.service.update(ctx(),f.principal,f.staffId,f.centerId,f.edit("gender","FEMALE",2))).personVersion,3);
  assert.equal((await f.service.update(ctx(),f.principal,f.staffId,f.centerId,f.edit("birthDate","2000-02-29",3))).personVersion,4);
  assert.deepEqual({...f.snapshot()},{full_name:"Synthetic Corrected",gender:"FEMALE",mobile:null,birth_precision:"FULL_DATE",birth_year:2000,birth_month:2,birth_day:29,version:4});
  assert.equal((await f.service.update(ctx(),f.principal,f.staffId,f.centerId,f.edit("birthDate","2000-02-29",4))).changed,false);
  assert.equal(f.audits().length,3);
  assert.ok(!JSON.stringify(f.audits()).includes("Synthetic Corrected"));
  assert.deepEqual(f.raw.prepare("SELECT * FROM workforce_staff_members WHERE id=?").get(f.staffId),original);
  await assert.rejects(f.service.update(ctx(),f.principal,f.staffId,f.centerId,f.edit("fullName","Stale",1)),{httpStatus:409});
  assert.equal(f.audits().length,3);
 }finally{f.raw.close();}
});
void test("PAP-2534 canonical mobile correction uses existing Person and leaves Staff and Access records unchanged",async()=>{
 const f=await fixture();
 try{
  const original=f.raw.prepare("SELECT * FROM workforce_staff_members WHERE id=?").get(f.staffId);
  const accessBefore=f.raw.prepare("SELECT * FROM access_users ORDER BY id").all();
  const registrationsBefore=f.raw.prepare("SELECT * FROM workforce_staff_registration_requests ORDER BY id").all();
  const edit=f.edit("mobile","0901234567");
  assert.deepEqual(normalizeStaffPersonEdit(edit,now),{...edit,value:"+84901234567"});
  for(const value of ["text 0901234567","+840901234567","() -","0901234567\n",123])assert.throws(()=>normalizeStaffPersonEdit(f.edit("mobile",value),now),{httpStatus:400});
  assert.deepEqual(normalizeStaffPersonEdit(f.edit("mobile",""),now),f.edit("mobile",null));
  await assert.rejects(f.service.update(ctx(),f.principal,f.staffId,f.otherCenter,edit),{httpStatus:403});
  const receipt=await f.service.update(ctx(),f.principal,f.staffId,f.centerId,edit);
  assert.equal(receipt.personVersion,2);assert.equal(receipt.field,"mobile");assert.equal(receipt.changed,true);
  assert.equal(f.snapshot()?.mobile,"+84901234567");
  const env={DB:f.db,STAFF_PASSWORD_PEPPER:"synthetic-test-only-32-characters"} as Env;
  const same=await dispatchStaffOnboardingTransport(env,ctx(),f.principal,{method:"POST",path:"workforce/staff-records/"+f.staffId+"/current-person-correction",resource:{centerId:f.centerId},body:f.edit("mobile","+84901234567",2)});
  assert.deepEqual(same,{status:200,body:{data:{staffMemberId:f.staffId,selectedCenterId:f.centerId,personId:f.personId,personVersion:2,field:"mobile",changed:false}}});
  await assert.rejects(f.service.update(ctx(),f.principal,f.staffId,f.centerId,edit),{httpStatus:409});
  const audit=f.raw.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='identity.person_mobile_updated'").all(f.personId);
  assert.equal(audit.length,1);assert.ok(!JSON.stringify(audit).includes("901234567"));
  assert.equal(f.audits().length,0);
  assert.deepEqual(f.raw.prepare("SELECT * FROM workforce_staff_members WHERE id=?").get(f.staffId),original);
  assert.deepEqual(f.raw.prepare("SELECT * FROM access_users ORDER BY id").all(),accessBefore);
  assert.deepEqual(f.raw.prepare("SELECT * FROM workforce_staff_registration_requests ORDER BY id").all(),registrationsBefore);
  assert.equal((await f.service.update(ctx(),f.principal,f.staffId,f.centerId,f.edit("mobile",null,2))).personVersion,3);
  assert.equal(f.snapshot()?.mobile,null);
 }finally{f.raw.close();}
});

void test("PAP-2517 wrong Center, mismatched linked Person, support, production and malformed input",async()=>{
 const f=await fixture();
 try{
  const before=f.snapshot(),command=f.edit("gender","MALE");
  await assert.rejects(f.service.update(ctx(),f.principal,f.staffId,f.otherCenter,command),{httpStatus:403});
  await assert.rejects(f.service.update(ctx(),f.principal,f.staffId,f.centerId,{...command,expectedPersonId:createCanonicalId()}),{httpStatus:409});
  await assert.rejects(f.service.update(ctx(),{...f.principal,externalProvider:"support"},f.staffId,f.centerId,command),{httpStatus:403});
  await assert.rejects(f.service.update(createRequestContext("production"),f.principal,f.staffId,f.centerId,command),{httpStatus:404});
  for(const e of [f.edit("mobile","123"),f.edit("mobile",123),f.edit("mobile","0901234567\n"),f.edit("fullName",""),f.edit("gender","UNKNOWN"),f.edit("birthDate","2026-12-03"),f.edit("birthDate","2001-02-29"),{...command,unexpected:true}]){
   assert.throws(()=>normalizeStaffPersonEdit(e,now),{httpStatus:400});
  }
  assert.deepEqual(f.snapshot(),before);assert.equal(f.audits().length,0);
 }finally{f.raw.close();}
});
void test("PAP-2517 read-only actor cannot correct canonical record",async()=>{
 const f=await fixture(["team.bo.access","staff.record.view"]);
 try{
  const before=f.snapshot();
  await assert.rejects(f.service.update(ctx(),f.principal,f.staffId,f.centerId,f.edit("gender","MALE")),{httpStatus:403});
  assert.deepEqual(f.snapshot(),before);assert.equal(f.audits().length,0);
 }finally{f.raw.close();}
});
void test("PAP-2517 membership race aborts atomic write and audit",async()=>{
 const f=await fixture();
 try{
  const before=f.snapshot();let calls=0;
  const wrapped={validatePrincipal:f.access.validatePrincipal.bind(f.access),authorizeSurface:f.access.authorizeSurface.bind(f.access),
   async authorize(principal:AccessPrincipal,key:string,resource:Parameters<AccessService["authorize"]>[2]){
    await f.access.authorize(principal,key,resource);
    if(key==="staff.record.update"&&++calls===2)f.raw.prepare("UPDATE workforce_staff_center_memberships SET status='ENDED',version=version+1,updated_at=?,updated_by_user_id=?,ended_at=?,ended_by_user_id=? WHERE id=?").run("2026-12-02T09:00:01Z",f.founder.userId,"2026-12-02T09:00:01Z",f.founder.userId,f.membershipId);
   }};
  await assert.rejects(new StaffCurrentPersonEditService(f.db,wrapped,()=>now).update(ctx(),f.principal,f.staffId,f.centerId,f.edit("gender","MALE")),{httpStatus:409});
  assert.deepEqual(f.snapshot(),before);assert.equal(f.audits().length,0);
 }finally{f.raw.close();}
});

void test("PAP-2517 mounted Core route requires explicit Center and version, verifies current profile",async()=>{
 const f=await fixture();
 try{
  const env={DB:f.db,STAFF_PASSWORD_PEPPER:"synthetic-test-only-32-characters"} as Env;
  const path="workforce/staff-records/"+f.staffId+"/current-person-correction";
  const request={method:"POST",path,resource:{centerId:f.centerId},body:f.edit("fullName","Synthetic Mounted")};
  const invalid=[{...request,method:"GET"},{...request,resource:{centerId:f.centerId,other:"unexpected"}},{...request,idempotencyKey:"unexpected"},{...request,body:{...request.body,unrelated:"unexpected"}}];
  for(const bad of invalid)await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.principal,bad),{httpStatus:400});
  await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.principal,{...request,resource:{centerId:f.otherCenter}}),{httpStatus:403});
  assert.equal(f.audits().length,0);
  const r=await dispatchStaffOnboardingTransport(env,ctx(),f.principal,request);
  assert.deepEqual(r,{status:200,body:{data:{staffMemberId:f.staffId,selectedCenterId:f.centerId,personId:f.personId,personVersion:2,field:"fullName",changed:true}}});
  await assert.rejects(dispatchStaffOnboardingTransport(env,ctx(),f.principal,request),{httpStatus:409});
  const p=await dispatchStaffOnboardingTransport(env,ctx(),f.principal,{method:"GET",path:"workforce/staff-records/"+f.staffId+"/current-profile",resource:{centerId:f.centerId}});
  assert.equal(p?.status,200);
  const profile=p?.body.data as {person:{personId:string;fullName:string;version:number}};
  assert.equal(profile.person.personId,f.personId);assert.equal(profile.person.fullName,"Synthetic Mounted");assert.equal(profile.person.version,2);
  assert.equal(f.audits().length,1);
 }finally{f.raw.close();}
});