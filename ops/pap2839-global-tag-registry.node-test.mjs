/** PAP-2839 local SQLite integration, no environment or network binding. */
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {GlobalTagRegistry} from "../src/modules/global-tags/application/global-tag-registry.ts";
const uuid=n=>"019d1000-0001-7000-8000-"+String(n).padStart(12,"0");
const actor=uuid(1),other=uuid(2);
const draft={key:" Fixed ",label:"Fixed",color:"neutral"};
const proof=(k=1,f=k,a=actor)=>({actorId:a,requestId:uuid(3),environment:"development",replay:{
  idempotencyKeyHash:k.toString(16).padStart(64,"0"),requestFingerprint:f.toString(16).padStart(64,"0")}});
const schema=readFileSync(new URL("../migrations/0224_global_tag_registry.sql",import.meta.url),"utf8");
const base=readFileSync(new URL("../migrations/0001_platform_foundation.sql",import.meta.url),"utf8");
function setup(t){
 const sqlite=new DatabaseSync(":memory:");
 t.after(()=>sqlite.close());
 sqlite.exec(base);
 sqlite.exec("CREATE TABLE access_users(id TEXT PRIMARY KEY);");
 sqlite.prepare("INSERT INTO access_users VALUES (?),(?)").run(actor,other);
 sqlite.exec(schema);
 let queue=Promise.resolve();
 const db={
   prepare(sql){return {bind(...params){return {first:async()=>sqlite.prepare(sql).get(...params)??null,
     all:async()=>({results:sqlite.prepare(sql).all(...params)}),run:()=>sqlite.prepare(sql).run(...params)}}}},
   batch(stmts){const run=()=>{sqlite.exec("BEGIN");try{const result=stmts.map(x=>x.run());sqlite.exec("COMMIT");return result;}catch(e){sqlite.exec("ROLLBACK");throw e;}};
     const next=queue.then(run,run);queue=next.catch(()=>{});return next;}
 };
 return {sqlite,s:new GlobalTagRegistry(db)};
}
const status=(n,msg)=>e=>e.httpStatus===n&&(!msg||e.message===msg);
const counts=db=>["global_tag_definitions","audit_events","global_tag_command_receipts"].map(t=>db.prepare("SELECT count(*) n FROM "+t).get().n);
test("create normalizes, persists, reads and receipts exactly once",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);
 assert.equal(x.definition.key,"fixed");assert.equal(x.definition.version,1);assert.equal(x.replayed,false);
 assert.deepEqual(await s.get(x.definition.id),x.definition);assert.equal((await s.listActive()).length,1);assert.deepEqual(counts(sqlite),[1,1,1]);
});
test("replay returns ORIGINAL snapshot after patch, not latest state",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);
 await s.patch(proof(2),x.definition.id,{expectedVersion:1,label:"Renamed"});
 const r=await s.create(proof(),draft);
 assert.equal(r.replayed,true);assert.deepEqual(r.definition,x.definition);assert.equal((await s.get(x.definition.id)).label,"Renamed");assert.deepEqual(counts(sqlite),[1,2,2]);
});
test("same actor reused key changed fingerprint denied across operations",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);
 await assert.rejects(()=>s.patch(proof(1,3),x.definition.id,{expectedVersion:1,label:"Other"}),status(409,"TAG_IDEMPOTENCY_CONFLICT"));assert.deepEqual(counts(sqlite),[1,1,1]);
});
test("other authorized actor has separate receipt namespace",async t=>{
 const {s,sqlite}=setup(t);await s.create(proof(),draft);
 await s.create(proof(1,2,other),{...draft,key:"elective"});assert.deepEqual(counts(sqlite),[2,2,2]);
});
test("archive preserves identity and reserves key; filters active only",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);const a=await s.archive(proof(2),x.definition.id,{expectedVersion:1});
 assert.equal(a.definition.status,"ARCHIVED");assert.equal((await s.listActive()).length,0);
 assert.equal((await s.get(x.definition.id)).id,x.definition.id);
 await assert.rejects(()=>s.create(proof(3),{...draft,key:"FIXED"}),status(409,"TAG_KEY_CONFLICT"));
 await assert.rejects(()=>s.patch(proof(4),x.definition.id,{expectedVersion:2,color:"info"}),status(409,"TAG_ARCHIVED"));
 assert.deepEqual(counts(sqlite),[1,2,2]);
});
test("multiple patches on same subject preserve CAS and stable key",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);
 await s.patch(proof(2),x.definition.id,{expectedVersion:1,description:"hello"});
 const y=await s.patch(proof(3),x.definition.id,{expectedVersion:2,description:null,color:"info"});
 assert.equal(y.definition.version,3);assert.equal(y.definition.key,"fixed");assert.equal(y.definition.description,null);
 await assert.rejects(()=>s.patch(proof(4),x.definition.id,{expectedVersion:1,label:"stale"}),status(409,"TAG_VERSION_CONFLICT"));
 assert.deepEqual(counts(sqlite),[1,3,3]);
});
test("concurrent unique keys: exactly one winner",async t=>{
 const {s,sqlite}=setup(t);const r=await Promise.allSettled([s.create(proof(1),draft),s.create(proof(2),{...draft,key:"FIXED"})]);
 assert.equal(r.filter(x=>x.status==="fulfilled").length,1);assert.equal(r.find(x=>x.status==="rejected").reason.httpStatus,409);assert.deepEqual(counts(sqlite),[1,1,1]);
});
test("concurrent same request: replay original and single side effect",async t=>{
 const {s,sqlite}=setup(t);const [a,b]=await Promise.all([s.create(proof(),draft),s.create(proof(),draft)]);
 assert.deepEqual(a.definition,b.definition);assert.notEqual(a.replayed,b.replayed);assert.deepEqual(counts(sqlite),[1,1,1]);
});
test("concurrent CAS: loser cannot append ghost audit or receipt",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);
 const r=await Promise.allSettled([s.patch(proof(2),x.definition.id,{expectedVersion:1,label:"A"}),s.archive(proof(3),x.definition.id,{expectedVersion:1})]);
 assert.equal(r.filter(x=>x.status==="fulfilled").length,1);assert.equal(r.find(x=>x.status==="rejected").reason.httpStatus,409);assert.deepEqual(counts(sqlite),[1,2,2]);
});
test("audit fault aborts create",async t=>{
 const {s,sqlite}=setup(t);sqlite.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAULT'); END;");
 await assert.rejects(()=>s.create(proof(),draft),/AUDIT_FAULT/);assert.deepEqual(counts(sqlite),[0,0,0]);
});
test("receipt fault aborts patch and audit",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);
 sqlite.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON global_tag_command_receipts BEGIN SELECT RAISE(ABORT,'RECEIPT_FAULT'); END;");
 await assert.rejects(()=>s.patch(proof(2),x.definition.id,{expectedVersion:1,label:"bad"}),/RECEIPT_FAULT/);
 assert.equal((await s.get(x.definition.id)).version,1);assert.deepEqual(counts(sqlite),[1,1,1]);
});
test("database rejects direct key edit, nonmonotonic version and hard delete",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);
 for(const sql of ["UPDATE global_tag_definitions SET tag_key='other',version=2","UPDATE global_tag_definitions SET label='bad'","DELETE FROM global_tag_definitions"])
 assert.throws(()=>sqlite.exec(sql),/GLOBAL_TAG_/);
 assert.equal((await s.get(x.definition.id)).key,"fixed");
});
test("database rejects archive reactivation and receipt changes",async t=>{
 const {s,sqlite}=setup(t);const x=await s.create(proof(),draft);
 await s.archive(proof(2),x.definition.id,{expectedVersion:1});
 assert.throws(()=>sqlite.exec("UPDATE global_tag_definitions SET status='ACTIVE',version=3"),/GLOBAL_TAG_/);
 assert.throws(()=>sqlite.exec("DELETE FROM global_tag_command_receipts"),/GLOBAL_TAG_RECEIPT_IMMUTABLE/);
});
test("missing target, page bounds, production and malformed proof rejected",async t=>{
 const {s,sqlite}=setup(t);
 await assert.rejects(()=>s.archive(proof(),uuid(99),{expectedVersion:1}),status(404));
 await assert.rejects(()=>s.listActive(101),status(400));
 await assert.rejects(()=>s.create({...proof(),environment:"production"},draft),status(403));
 await assert.rejects(()=>s.create({...proof(),replay:{idempotencyKeyHash:"x",requestFingerprint:"x"}},draft),status(400));
 assert.deepEqual(counts(sqlite),[0,0,0]);
});
