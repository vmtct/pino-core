import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {OpenStudioWalkinPassService} from "../src/modules/open-studio/application/open-studio-walkin-pass-service.ts";

const I={
 actor:"01999999-0000-7000-8000-000000000001",
 parent:"01999999-0000-7000-8000-000000000002",
 contact:"01999999-0000-7000-8000-000000000003",
 center:"01999999-0000-7000-8000-000000000004",
 other:"01999999-0000-7000-8000-000000000005",
 staff:"01999999-0000-7000-8000-000000000006",
 shift:"01999999-0000-7000-8000-000000000007",
 request:"01999999-0000-7000-8000-000000000008",
 request2:"01999999-0000-7000-8000-000000000009",
};
const now="2026-10-31T00:00:00.000Z";
class Prepared {
 constructor(sqlite,sql,args=[]){this.sqlite=sqlite;this.sql=sql;this.args=args}
 bind(...args){return new Prepared(this.sqlite,this.sql,args)}
 async first(){return this.sqlite.prepare(this.sql).get(...this.args)??null}
 async all(){return {results:this.sqlite.prepare(this.sql).all(...this.args)}}
 async run(){const x=this.sqlite.prepare(this.sql).run(...this.args);return {meta:{changes:Number(x.changes)}}}
}
class D1 {
 constructor(sqlite){this.sqlite=sqlite}
 prepare(sql){return new Prepared(this.sqlite,sql)}
 async batch(statements){
  this.sqlite.exec("BEGIN");
  try{const result=[];for(const s of statements)result.push(await s.run());this.sqlite.exec("COMMIT");return result}
  catch(e){this.sqlite.exec("ROLLBACK");throw e}
 }
}
function fixture(verified=true){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON;"+
  "CREATE TABLE access_users(id TEXT PRIMARY KEY);CREATE TABLE centers(id TEXT PRIMARY KEY);"+
  "CREATE TABLE parent_users(id TEXT PRIMARY KEY,status TEXT,display_name TEXT);"+
  "CREATE TABLE parent_contact_identifiers(id TEXT PRIMARY KEY,parent_user_id TEXT REFERENCES parent_users(id),verified_at TEXT,retired_at TEXT);"+
  "CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT,display_name TEXT);"+
  "CREATE TABLE guardian_relationships(id TEXT PRIMARY KEY,parent_user_id TEXT,student_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);"+
  "CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);"+
  "CREATE TABLE subscriptions(id TEXT PRIMARY KEY,student_profile_id TEXT,lifecycle TEXT);"+
  "CREATE TABLE enrollments(id TEXT PRIMARY KEY,subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);"+
  "CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT);"+
  "CREATE TABLE workforce_timekeeping_sessions(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,status TEXT,check_in_at TEXT);");
 db.prepare("INSERT INTO access_users VALUES (?)").run(I.actor);
 for(const id of [I.center,I.other])db.prepare("INSERT INTO centers VALUES (?)").run(id);
 db.prepare("INSERT INTO parent_users VALUES (?,?,?)").run(I.parent,"ACTIVE","Parent visitor");
 db.prepare("INSERT INTO parent_contact_identifiers VALUES (?,?,?,NULL)").run(I.contact,I.parent,verified?"2026-10-30T00:00:00.000Z":null);
 db.prepare("INSERT INTO workforce_timekeeping_sessions VALUES (?,?,?,?,?)").run(I.shift,I.staff,I.center,"OPEN","2026-10-30T23:00:00.000Z");
 for(const file of ["0147_open_studio_walkin_passes.sql","0150_open_studio_parent_center_proofs.sql","0162_open_studio_walkin_e_pass_evidence.sql"]){
  db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
 }
 return {db,service:new OpenStudioWalkinPassService(new D1(db))};
}
function seedEvidence(db,pass){
 const receiptId="01999999-0000-7000-8000-000000000099";
 db.prepare("INSERT INTO open_studio_walkin_e_pass_evidence(id,pass_id,center_id,actor_user_id,staff_member_id,object_key,mime_type,byte_size,sha256,captured_with_consent,status,created_at,consumed_at) "+
  "VALUES(?,?,?,?,?,?,?,?,?,1,'STORED',?,NULL)")
  .run(receiptId,pass.id,I.center,I.actor,I.staff,"qa/private/"+pass.id,"image/png",25,"a".repeat(64),now);
 return receiptId;
}
const verify=(service,extra={})=>service.verifyParentCenter({
 parentId:I.parent,centerId:I.center,contactIdentifierId:I.contact,
 actorId:I.actor,requestId:I.request,confirmedContact:true,...extra
},now);

test("PAP-1230: zero-Student Parent requires real contact proof, idempotent on-site verification, then one Pass",async()=>{
 const {db,service}=fixture();
 try{
  await service.createBatch({name:"PAP-1230 onboarding QA",quantity:2,actorId:I.actor},now);
  await assert.rejects(service.assign({parentId:I.parent,centerId:I.center,path:"LPP",actorId:I.actor},now),/verified Center onboarding proof/);
  const p=await verify(service);
  assert.equal(p.parent_user_id,I.parent);
  assert.equal(p.method,"VERIFIED_CONTACT_ONSITE");
  assert.equal((await verify(service)).id,p.id);
  assert.equal(db.prepare("SELECT count(*) n FROM open_studio_parent_center_proof_events WHERE action='VERIFIED'").get().n,1);
  assert.equal(await service.hasParentCenterProof(I.parent,I.center,now),true);
  assert.equal(await service.hasParentCenterProof(I.parent,I.other,now),false);
  const pass=await service.assign({parentId:I.parent,centerId:I.center,path:"LPP",actorId:I.actor},now);
  assert.equal(pass.status,"ASSIGNED");
  const lookup=await service.lookup({code:pass.code,centerId:I.center},now);
  assert.deepEqual(lookup.students,[]);
  const receiptId=seedEvidence(db,pass);
  const used=await service.consume({code:pass.code,centerId:I.center,actorId:I.actor,
    staffMemberId:I.staff,shiftId:I.shift,confirmedHolder:true,manualChildName:"A new walk-in child",evidenceReceiptId:receiptId},now);
  assert.equal(used.status,"CONSUMED");
  assert.equal(used.child_source,"MANUAL");
  await assert.rejects(service.consume({code:pass.code,centerId:I.center,actorId:I.actor,
    staffMemberId:I.staff,shiftId:I.shift,confirmedHolder:true,manualChildName:"Again"},now),/cannot be consumed again/);
 }finally{db.close()}
});
test("PAP-1230: no contact verification, false attestation, altered replay, cross-Center and revoke fail closed",async()=>{
 const {db,service}=fixture(false);
 try{
  await assert.rejects(verify(service),/must already be verified/);
  db.prepare("UPDATE parent_contact_identifiers SET verified_at=? WHERE id=?").run("2026-10-30T00:00:00.000Z",I.contact);
  await assert.rejects(verify(service,{confirmedContact:false}),/confirmation is required/);
  const proof=await verify(service);
  await assert.rejects(verify(service,{centerId:I.other}),/replay differs/);
  await assert.rejects(verify(service,{requestId:I.request2}),/conflicts with existing proof/);
  await assert.rejects(service.revokeParentCenter({proofId:proof.id,centerId:I.other,actorId:I.actor},now),/unavailable in this Center/);
  await service.createBatch({name:"Revoke QA",quantity:1,actorId:I.actor},now);
  const pass=await service.assign({parentId:I.parent,centerId:I.center,path:"AC",actorId:I.actor},now);
  await service.revokeParentCenter({proofId:proof.id,centerId:I.center,actorId:I.actor},now);
  assert.equal(await service.hasParentCenterProof(I.parent,I.center,now),false);
  await assert.rejects(service.consume({code:pass.code,centerId:I.center,actorId:I.actor,
    staffMemberId:I.staff,shiftId:I.shift,confirmedHolder:true,manualChildName:"Child"},now),/no longer active/);
  await assert.rejects(service.revokeParentCenter({proofId:proof.id,centerId:I.center,actorId:I.actor},now),/unavailable/);
  assert.equal(db.prepare("SELECT count(*) n FROM open_studio_parent_center_proof_events WHERE action='REVOKED'").get().n,1);
  assert.throws(()=>db.prepare("DELETE FROM open_studio_parent_center_proofs WHERE id=?").run(proof.id),/OS_PARENT_PROOF_IMMUTABLE/);
 }finally{db.close()}
});
test("PAP-1230: contact retirement invalidates Center proof without mutating history",async()=>{
 const {db,service}=fixture();
 try{
  await verify(service);
  db.prepare("UPDATE parent_contact_identifiers SET retired_at=? WHERE id=?").run(now,I.contact);
  assert.equal(await service.hasParentCenterProof(I.parent,I.center,now),false);
  await service.createBatch({name:"Retired contact QA",quantity:1,actorId:I.actor},now);
  await assert.rejects(service.assign({parentId:I.parent,centerId:I.center,path:"PH",actorId:I.actor},now),/verified Center onboarding proof/);
 }finally{db.close()}
});
