import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {OpenStudioWalkinPassService} from "../src/modules/open-studio/application/open-studio-walkin-pass-service.ts";

const IDS={
 center:"01999999-0000-7000-8000-000000000005",
 actor:"01999999-0000-7000-8000-000000000001",
 parent:"01999999-0000-7000-8000-000000000002",
 contact:"01999999-0000-7000-8000-000000000003"
};
const now="2026-10-31T15:00:00.000Z";
class Statement{
 constructor(db,sql,args=[]){this.db=db;this.sql=sql;this.args=args}
 bind(...args){return new Statement(this.db,this.sql,args)}
 async first(){return this.db.prepare(this.sql).get(...this.args)??null}
 async all(){return {results:this.db.prepare(this.sql).all(...this.args)}}
 async run(){const result=this.db.prepare(this.sql).run(...this.args);return {meta:{changes:Number(result.changes)}}}
}
class D1{constructor(db){this.db=db}prepare(sql){return new Statement(this.db,sql)}}
function fixture({verified=true,retired=false,parentStatus="ACTIVE",contactType="PHONE"}={}){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE parent_users(id TEXT PRIMARY KEY,display_name TEXT,status TEXT);"+
 "CREATE TABLE parent_contact_identifiers(id TEXT PRIMARY KEY,parent_user_id TEXT,identifier_type TEXT,normalized_value TEXT,verified_at TEXT,retired_at TEXT);"+
 "CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);");
 db.prepare("INSERT INTO parent_users VALUES(?,?,?)").run(IDS.parent,"Chị Trúc",parentStatus);
 db.prepare("INSERT INTO parent_contact_identifiers VALUES(?,?,?,?,?,?)").run(IDS.contact,IDS.parent,contactType,contactType==="PHONE"?"+84912345678":"example@pino.invalid",verified?"2026-10-01T00:00:00.000Z":null,retired?"2026-10-15T00:00:00.000Z":null);
 return {db,service:new OpenStudioWalkinPassService(new D1(db))};
}
function input(contactValue="0912345678",identifierType="PHONE"){
 return {centerId:IDS.center,actorId:IDS.actor,contactValue,identifierType,environment:"staging"};
}
test("verified exact contact reveals only masked candidate; audit stores no contact",async()=>{
 const {db,service}=fixture();
 try{
  const result=await service.identifyParentByVerifiedContact(input(),now);
  assert.equal(result.candidate.parentId,IDS.parent);
  assert.equal(result.candidate.contactIdentifierId,IDS.contact);
  assert.equal(result.candidate.parentName,"Chị Trúc");
  assert.ok(!result.candidate.maskedContact.includes("123456"));
  assert.equal(JSON.stringify(result).includes("0912345678"),false);
  const rows=db.prepare("SELECT * FROM audit_events").all();
  assert.equal(rows.length,1);
  assert.equal(rows[0].actor_id,IDS.actor);
  assert.equal(rows[0].subject_id,IDS.center);
  assert.equal(rows[0].action,"OPEN_STUDIO_VERIFIED_CONTACT_LOOKUP");
  assert.equal(JSON.stringify(rows).includes("0912345678"),false);
  assert.equal(JSON.stringify(rows).includes("+84912345678"),false);
 }finally{db.close()}
});
test("unknown, unverified, retired and inactive Parent are indistinguishable",async()=>{
 for(const opts of [{},{verified:false},{retired:true},{parentStatus:"ARCHIVED"}]){
  const {db,service}=fixture(opts);
  try{
   const unknown=Object.keys(opts).length===0;
   const result=await service.identifyParentByVerifiedContact(input(unknown?"0900000000":"0912345678"),now);
   assert.deepEqual(result,{candidate:null});
   assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_events").get().n,1);
  }finally{db.close()}
 }
});
test("exact email lookup normalizes; malformed values fail closed",async()=>{
 const {db,service}=fixture({contactType:"EMAIL"});
 try{
  const found=await service.identifyParentByVerifiedContact(input("Example@Pino.Invalid","EMAIL"),now);
  assert.equal(found.candidate.parentId,IDS.parent);
  assert.equal(found.candidate.maskedContact,"e•••@pino.invalid");
  await assert.rejects(service.identifyParentByVerifiedContact(input("not-an-email","EMAIL"),now),/Parent identity input is invalid/);
 }finally{db.close()}
});
test("atomic audit-based Center and actor limit blocks after six attempts",async()=>{
 const {db,service}=fixture();
 try{
  for(let i=0;i<6;i++)await service.identifyParentByVerifiedContact(input(),now);
  await assert.rejects(service.identifyParentByVerifiedContact(input(),now),/temporarily unavailable/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_events").get().n,6);
  const other={...input(),centerId:"01999999-0000-7000-8000-000000000008"};
  assert.ok((await service.identifyParentByVerifiedContact(other,now)).candidate);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_events").get().n,7);
 }finally{db.close()}
});

test("proof binding accepts only matching recent successful exact-contact lookup",async()=>{
 const {db,service}=fixture();
 try{
  const matched=await service.identifyParentByVerifiedContact(input(),now);
  assert.ok(matched.candidate);
  const cand=matched.candidate;
  const args={centerId:IDS.center,actorId:IDS.actor,requestId:cand.lookupRequestId,
   parentId:cand.parentId,contactIdentifierId:cand.contactIdentifierId};
  await service.requireVerifiedContactLookup(args,now);
  await assert.rejects(service.requireVerifiedContactLookup({...args,parentId:"01999999-0000-7000-8000-000000000008"},now),/does not match/);
  await assert.rejects(service.requireVerifiedContactLookup({...args,actorId:"01999999-0000-7000-8000-000000000008"},now),/recognition required/);
  await assert.rejects(service.requireVerifiedContactLookup({...args,centerId:"01999999-0000-7000-8000-000000000008"},now),/recognition required/);
  await assert.rejects(service.requireVerifiedContactLookup({...args,requestId:"01999999-0000-7000-8000-000000000008"},now),/recognition required/);
  await assert.rejects(service.requireVerifiedContactLookup(args,"2026-10-31T15:16:00.000Z"),/recognition required/);
  const missing=await service.identifyParentByVerifiedContact(input("0900000000"),now);
  assert.deepEqual(missing,{candidate:null});
 }finally{db.close()}
});
