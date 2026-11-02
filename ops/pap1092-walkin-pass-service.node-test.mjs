import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {OpenStudioWalkinPassService} from "../src/modules/open-studio/application/open-studio-walkin-pass-service.ts";
import {OpenStudioWalkinEvidenceService} from "../src/modules/open-studio/application/open-studio-walkin-evidence-service.ts";

const ID={
 actor:"01999999-0000-7000-8000-000000000001",parent:"01999999-0000-7000-8000-000000000002",
 student:"01999999-0000-7000-8000-000000000003",other:"01999999-0000-7000-8000-000000000004",
 center:"01999999-0000-7000-8000-000000000005",staff:"01999999-0000-7000-8000-000000000006",
 shift:"01999999-0000-7000-8000-000000000007",
};
const now="2026-10-29T05:00:00.000Z";
const migration=readFileSync(new URL("../migrations/0147_open_studio_walkin_passes.sql",import.meta.url),"utf8");
const optionalShiftMigration=readFileSync(new URL("../migrations/0156_open_studio_pass_optional_shift.sql",import.meta.url),"utf8");
const evidenceMigration=readFileSync(new URL("../migrations/0163_open_studio_walkin_e_pass_evidence.sql",import.meta.url),"utf8");
class Prepared {
 constructor(sqlite,sql,args=[]){this.sqlite=sqlite;this.sql=sql;this.args=args}
 bind(...args){return new Prepared(this.sqlite,this.sql,args)}
 async first(){return this.sqlite.prepare(this.sql).get(...this.args)??null}
 async all(){return {results:this.sqlite.prepare(this.sql).all(...this.args)}}
 async run(){const result=this.sqlite.prepare(this.sql).run(...this.args);return {meta:{changes:Number(result.changes)}}}
}
class D1Emulator {
 constructor(sqlite){this.sqlite=sqlite}
 prepare(sql){return new Prepared(this.sqlite,sql)}
 async batch(statements){
  this.sqlite.exec("BEGIN TRANSACTION");
  try{const result=[];for(const s of statements)result.push(await s.run());this.sqlite.exec("COMMIT");return result}
  catch(error){this.sqlite.exec("ROLLBACK");throw error}
 }
}
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE access_users(id TEXT PRIMARY KEY);CREATE TABLE centers(id TEXT PRIMARY KEY);"+
 "CREATE TABLE parent_users(id TEXT PRIMARY KEY,status TEXT,display_name TEXT);"+
 "CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT,display_name TEXT);"+
 "CREATE TABLE guardian_relationships(id TEXT PRIMARY KEY,parent_user_id TEXT,student_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);"+
 "CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);"+
 "CREATE TABLE subscriptions(id TEXT PRIMARY KEY,student_profile_id TEXT,lifecycle TEXT);"+
 "CREATE TABLE enrollments(id TEXT PRIMARY KEY,subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);"+
 "CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT);"+
 "CREATE TABLE workforce_timekeeping_sessions(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,status TEXT,check_in_at TEXT);");
 db.prepare("INSERT INTO access_users VALUES (?)").run(ID.actor);
 db.prepare("INSERT INTO centers VALUES (?)").run(ID.center);
 db.prepare("INSERT INTO parent_users VALUES (?,?,?)").run(ID.parent,"ACTIVE","Chị Hà");
 db.prepare("INSERT INTO student_profiles VALUES (?,?,?)").run(ID.student,"ACTIVE","An Nhiên");
 db.prepare("INSERT INTO student_profiles VALUES (?,?,?)").run(ID.other,"ACTIVE","Unrelated");
 db.prepare("INSERT INTO guardian_relationships VALUES (?,?,?,?,?,NULL)").run("gr-1",ID.parent,ID.student,"ACTIVE","2026-01-01T00:00:00.000Z");
 db.prepare("INSERT INTO student_center_affiliations VALUES (?,?)").run(ID.student,ID.center);
 db.prepare("INSERT INTO workforce_timekeeping_sessions VALUES (?,?,?,?,?)").run(ID.shift,ID.staff,ID.center,"OPEN","2026-10-29T04:00:00.000Z");
 db.exec(migration);
 db.exec(optionalShiftMigration);
 db.exec(evidenceMigration);
 const adapter=new D1Emulator(db);
 return {db,adapter,service:new OpenStudioWalkinPassService(adapter)};
}
function seedEvidence(db,pass){
 const receiptId="01999999-0000-7000-8000-000000000099";
 db.prepare("INSERT INTO open_studio_walkin_e_pass_evidence(id,pass_id,center_id,actor_user_id,staff_member_id,object_key,mime_type,byte_size,sha256,captured_with_consent,status,created_at,consumed_at) "+
  "VALUES(?,?,?,?,?,?,?,?,?,1,'STORED',?,NULL)")
  .run(receiptId,pass.id,ID.center,ID.actor,ID.staff,"qa/private/"+pass.id,"image/png",25,"a".repeat(64),now);
 return receiptId;
}
test("real D1 service SQL creates batch, assigns Path+Parent, selects linked Student and consumes once",async()=>{
 const {db,service}=fixture();
 try {
  const batch=await service.createBatch({name:"Open Studio October",quantity:3,actorId:ID.actor},now);
  assert.equal(batch.quantity,3);
  assert.equal((await service.inventory()).length,3);
  const assigned=await service.assign({parentId:ID.parent,centerId:ID.center,path:"LPA",actorId:ID.actor},now);
  assert.equal(assigned.path_code,"LPA");
  const detail=await service.lookup({code:assigned.code,centerId:ID.center},now);
  assert.equal(detail.parentName,"Chị Hà");
  assert.deepEqual(detail.students.map(s=>({id:s.id,name:s.name})),[{id:ID.student,name:"An Nhiên"}]);
  await assert.rejects(service.assign({parentId:ID.parent,centerId:ID.center,path:"AC",actorId:ID.actor},now),/already has a Pass|conflicted/);
  await assert.rejects(service.consume({code:assigned.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.staff,shiftId:ID.shift,confirmedHolder:true,studentId:ID.other},now),/not an authorized child/);
  await assert.rejects(service.consume({code:assigned.code,centerId:ID.center,actorId:ID.actor,
   staffMemberId:ID.staff,confirmedHolder:true,studentId:ID.student},now),/Stored e-pass evidence receipt is required/);
  const receiptId=seedEvidence(db,assigned);
  const used=await service.consume({code:assigned.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.staff,shiftId:ID.shift,confirmedHolder:true,studentId:ID.student,evidenceReceiptId:receiptId},now);
  assert.equal(used.status,"CONSUMED");assert.equal(used.student_id,ID.student);
  await assert.rejects(service.consume({code:assigned.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.staff,shiftId:ID.shift,confirmedHolder:true,studentId:ID.student},now),/cannot be consumed again/);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM open_studio_walkin_pass_events WHERE action='CONSUMED'").get().count,1);
  assert.equal((await service.assign({parentId:ID.parent,centerId:ID.center,path:"PH",actorId:ID.actor},now)).status,"ASSIGNED");
 }finally{db.close()}
});
test("no Shift/Center spoof or unauthorized Student; manual fallback records provenance",async()=>{
 const {db,service}=fixture();
 try{
  await service.createBatch({name:"Trial",quantity:2,actorId:ID.actor},now);
  const assigned=await service.assign({parentId:ID.parent,centerId:ID.center,path:"AC",actorId:ID.actor},now);
  await assert.rejects(service.consume({code:assigned.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.other,shiftId:ID.shift,confirmedHolder:true,manualChildName:"Fallback"},now),/Invalid optional Workforce shift context/);
  await assert.rejects(service.lookup({code:assigned.code,centerId:ID.other},now),/unavailable/);
  const receiptId=seedEvidence(db,assigned);
  const consumed=await service.consume({code:assigned.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.staff,confirmedHolder:true,manualChildName:"Walkin child",evidenceReceiptId:receiptId},now);
  assert.equal(db.prepare("SELECT shift_id FROM open_studio_walkin_passes WHERE id=?").get(consumed.id).shift_id,null);
  assert.equal(consumed.child_source,"MANUAL");assert.equal(consumed.student_id,null);
  await assert.rejects(service.revoke({passId:consumed.id,actorId:ID.actor},now),/Only unconsumed/);
 }finally{db.close()}
});

test("Center-only revocation denies unassigned stock, foreign Center and replay; Founder retains GLOBAL stock correction",async()=>{
 const {db,service}=fixture();
 try{
  await service.createBatch({name:"Center ACL negative checks",quantity:3,actorId:ID.actor},now);
  const firstAvailable=(await service.inventory()).find(p=>p.status==="AVAILABLE");
  assert.ok(firstAvailable);
  await assert.rejects(
   service.revoke({passId:firstAvailable.id,actorId:ID.actor,centerId:ID.center},now),
   /unavailable for Center-scoped revoke/
  );
  const assigned=await service.assign({parentId:ID.parent,centerId:ID.center,path:"LPA",actorId:ID.actor},now);
  await assert.rejects(
   service.revoke({passId:assigned.id,actorId:ID.actor,centerId:ID.other},now),
   /unavailable for Center-scoped revoke/
  );
  assert.equal((await service.getPassById(assigned.id)).status,"ASSIGNED");
  assert.equal(db.prepare("SELECT count(*) AS total FROM open_studio_walkin_pass_events WHERE action='REVOKED'").get().total,0);
  const revoked=await service.revoke({passId:assigned.id,actorId:ID.actor,centerId:ID.center},now);
  assert.equal(revoked.status,"REVOKED");
  await assert.rejects(
   service.revoke({passId:assigned.id,actorId:ID.actor,centerId:ID.center},now),
   /unavailable for Center-scoped revoke/
  );
  assert.equal(db.prepare("SELECT count(*) AS total FROM open_studio_walkin_pass_events WHERE action='REVOKED'").get().total,1);
  const globalAvailable=(await service.inventory()).find(p=>p.status==="AVAILABLE");
  assert.ok(globalAvailable);
  const globalRevoked=await service.revoke({passId:globalAvailable.id,actorId:ID.actor},now);
  assert.equal(globalRevoked.status,"REVOKED");
  assert.equal(db.prepare("SELECT count(*) AS total FROM open_studio_walkin_pass_events WHERE action='REVOKED'").get().total,2);
 }finally{db.close()}
});

test("Center-scoped immutable Pass history returns own events only in chronological order",async()=>{
 const {db,service}=fixture();
 try{
  await service.createBatch({name:"Read-only history",quantity:2,actorId:ID.actor},now);
  const assigned=await service.assign({parentId:ID.parent,centerId:ID.center,path:"PH",actorId:ID.actor},now);
  await assert.rejects(service.history({passId:assigned.id,centerId:ID.other}),/unavailable in this Center/);
  const before=await service.history({passId:assigned.id,centerId:ID.center});
  assert.equal(before.length,1);
  assert.equal(before[0].action,"ASSIGNED");
  assert.equal(before[0].center_id,ID.center);
  await service.revoke({passId:assigned.id,actorId:ID.actor,centerId:ID.center},new Date(Date.parse(now)+1000).toISOString());
  const events=await service.history({passId:assigned.id,centerId:ID.center});
  assert.deepEqual(events.map(e=>e.action),["ASSIGNED","REVOKED"]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM open_studio_walkin_pass_events WHERE pass_id=?").get(assigned.id).n,2);
  await assert.rejects(service.history({passId:ID.other,centerId:ID.center}),/unavailable in this Center/);
 }finally{db.close()}
});

test("PAP-1313: protected R2 evidence receipt is mandatory, scoped and one-use",async()=>{
 const {db,service}=fixture();
 const objects=new Map();
 const bucket={
  async put(key,bytes,options){objects.set(key,{bytes,options})},
  async delete(key){objects.delete(key)}
 };
 const writer=new OpenStudioWalkinEvidenceService(new D1Emulator(db),bucket);
 const image="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL0kQAAAABJRU5ErkJggg==";
 try{
  await service.createBatch({name:"PAP-1313 capture",quantity:1,actorId:ID.actor},now);
  const pass=await service.assign({parentId:ID.parent,centerId:ID.center,path:"AC",actorId:ID.actor},now);
  await assert.rejects(service.consume({code:pass.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.staff,
   confirmedHolder:true,studentId:ID.student},now),/Stored e-pass evidence receipt is required/);
  assert.throws(()=>db.prepare("UPDATE open_studio_walkin_passes SET status='CONSUMED',consumed_by_user_id=? WHERE id=?").run(ID.actor,pass.id),
   /OS_E_PASS_EVIDENCE_REQUIRED/);
  const base={code:pass.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.staff,
   mimeType:"image/png",base64:image,capturedWithConsent:true};
  await assert.rejects(writer.store({...base,capturedWithConsent:false},now),/consent/);
  await assert.rejects(writer.store({...base,mimeType:"image/jpeg"},now),/mismatched/);
  assert.equal(objects.size,0);
  const receipt=await writer.store(base,now);
  assert.equal(receipt.status,"STORED");
  assert.equal(receipt.passId,pass.id);
  assert.equal("objectKey" in receipt,false);
  assert.equal(objects.size,1);
  const object=[...objects.values()][0];
  assert.equal(object.options.httpMetadata.cacheControl,"private, no-store");
  await assert.rejects(service.consume({code:pass.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.other,
    confirmedHolder:true,studentId:ID.student,evidenceReceiptId:receipt.receiptId},now),/Stored e-pass evidence receipt is required/);
  const consumed=await service.consume({code:pass.code,centerId:ID.center,actorId:ID.actor,
    staffMemberId:ID.staff,confirmedHolder:true,studentId:ID.student,evidenceReceiptId:receipt.receiptId},now);
  assert.equal(consumed.status,"CONSUMED");
  assert.equal(db.prepare("SELECT status FROM open_studio_walkin_e_pass_evidence WHERE id=?").get(receipt.receiptId).status,"CONSUMED");
  await assert.rejects(service.consume({code:pass.code,centerId:ID.center,actorId:ID.actor,staffMemberId:ID.staff,
    confirmedHolder:true,studentId:ID.student,evidenceReceiptId:receipt.receiptId},now),/cannot be consumed again/);
  await assert.rejects(writer.store(base,now),/Assigned Pass required/);
 }finally{db.close()}
});

test("PAP-1331 losing consume CAS cannot mark evidence CONSUMED",async()=>{
 const {db,adapter,service}=fixture();
 try{
  await service.createBatch({name:"PAP-1331 race",quantity:1,actorId:ID.actor},now);
  const pass=await service.assign({parentId:ID.parent,centerId:ID.center,path:"AC",actorId:ID.actor},now);
  const receiptId=seedEvidence(db,pass);
  const prior="2026-10-29T04:59:59.000Z";
  const runBatch=adapter.batch.bind(adapter);
  // Another consume wins after preflight, before our conditional Pass update.
  adapter.batch=async statements=>{
   db.prepare("UPDATE open_studio_walkin_passes SET status='CONSUMED',consumed_at=?,consumed_by_user_id=?,student_id=?,child_source='LINKED',child_name=? WHERE id=?")
     .run(prior,ID.actor,ID.student,"An Nhiên",pass.id);
   return runBatch(statements);
  };
  await assert.rejects(service.consume({code:pass.code,centerId:ID.center,actorId:ID.actor,
   staffMemberId:ID.staff,confirmedHolder:true,studentId:ID.student,evidenceReceiptId:receiptId},now),
   /conflict/i);
  assert.equal(db.prepare("SELECT status FROM open_studio_walkin_e_pass_evidence WHERE id=?")
    .get(receiptId).status,"STORED");
  assert.equal(db.prepare("SELECT COUNT(*) count FROM open_studio_walkin_pass_events WHERE action='CONSUMED'")
    .get().count,0);
  assert.equal(db.prepare("SELECT consumed_at FROM open_studio_walkin_passes WHERE id=?")
    .get(pass.id).consumed_at,prior);
 }finally{db.close()}
});

test("PAP-1331 same actor and identical timestamp still cannot consume losing receipt",async()=>{
 const {db,adapter,service}=fixture();
 try{
  await service.createBatch({name:"PAP-1331 same timestamp",quantity:1,actorId:ID.actor},now);
  const pass=await service.assign({parentId:ID.parent,centerId:ID.center,path:"LPA",actorId:ID.actor},now);
  const receiptId=seedEvidence(db,pass);
  const runBatch=adapter.batch.bind(adapter);
  adapter.batch=async statements=>{
   db.prepare("UPDATE open_studio_walkin_passes SET status='CONSUMED',consumed_at=?,consumed_by_user_id=?,student_id=?,child_source='LINKED',child_name=? WHERE id=?")
     .run(now,ID.actor,ID.student,"An Nhiên",pass.id);
   return runBatch(statements);
  };
  await assert.rejects(service.consume({code:pass.code,centerId:ID.center,actorId:ID.actor,
   staffMemberId:ID.staff,confirmedHolder:true,studentId:ID.student,evidenceReceiptId:receiptId},now),
   /conflict/i);
  assert.equal(db.prepare("SELECT status FROM open_studio_walkin_e_pass_evidence WHERE id=?").get(receiptId).status,"STORED");
  assert.equal(db.prepare("SELECT COUNT(*) count FROM open_studio_walkin_pass_events WHERE action='CONSUMED'").get().count,0);
 }finally{db.close()}
});
