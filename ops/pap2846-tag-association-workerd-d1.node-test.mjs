/** PAP-2846: actual local workerd D1 qualification; no remote bindings or credentials. */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { TagAssociationKernel, tagRecordFilter, prepareTagRecordCasFence, prepareTagRecordDeleteCleanup } from "../src/modules/global-tags/application/tag-association-kernel.ts";

const id=n=>"019d1000-0001-7000-8000-"+String(n).padStart(12,"0");
const actor=id(1),other=id(2),tag=id(10),tag2=id(11),tag3=id(12),at="2026-12-15T00:00:00.000Z";
const mission=n=>({kind:"learning_mission",id:id(n)});
const specialty=n=>({kind:"learning_specialty_v2",id:id(n)});
const proof=(k=1,f=k,a=actor)=>({actorId:a,requestId:id(3),environment:"development",replay:{
  idempotencyKeyHash:k.toString(16).padStart(64,"0"),requestFingerprint:f.toString(16).padStart(64,"0")}});
const attach=(expectedVersion=1,tagId=tag)=>({operation:"attach",expectedVersion,tagId});
const detach=(expectedVersion=2,tagId=tag)=>({operation:"detach",expectedVersion,tagId});
const err=(code,httpStatus=409)=>e=>e.code===code&&e.httpStatus===httpStatus;
const source=p=>readFileSync(new URL(p,import.meta.url),"utf8");

async function setup(t,associationSet=false,central=false){
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('local-only')}}",
    compatibilityDate:"2025-01-01",d1Databases:{DB:"pap2846-synthetic-local-only"},d1Persist:false,host:"127.0.0.1",port:0}));
  t.after(async()=>await mf.dispose());
  const DB=await mf.getD1Database("DB");
  // SQLite only enumerates full schema statements; every assertion executes on workerd D1.
  const parser=new DatabaseSync(":memory:");
  let statements;
  try{
    parser.exec(source("../migrations/0001_platform_foundation.sql"));
    parser.exec("CREATE TABLE access_users(id TEXT PRIMARY KEY);");
    parser.exec(source("../migrations/0224_global_tag_registry.sql"));
    parser.exec(source("../migrations/0225_global_tag_associations.sql"));
    if(associationSet)parser.exec(source("./pap2873-association-version-candidate.sql"));
    if(central)parser.exec(source("./pap2876-single-writer-candidate.sql"));
    parser.exec("CREATE TABLE synthetic_records(kind TEXT,id TEXT,center TEXT,status TEXT,version INTEGER,PRIMARY KEY(kind,id));"+
      "CREATE TABLE synthetic_acl(actor TEXT,center TEXT,can_manage INTEGER,PRIMARY KEY(actor,center));"+
      "CREATE TABLE synthetic_events(kind TEXT,id TEXT,version INTEGER,payload TEXT CHECK(json_valid(payload)));"+
      "CREATE TABLE synthetic_published(kind TEXT,id TEXT,version INTEGER,tag_snapshot TEXT);");
    statements=parser.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all().map(x=>x.sql);
  }finally{parser.close();}
  await DB.batch(statements.map(sql=>DB.prepare(sql)));
  const run=(sql,...params)=>DB.prepare(sql).bind(...params).run();
  const first=(sql,...params)=>DB.prepare(sql).bind(...params).first();
  for(const a of [actor,other]) await run("INSERT INTO access_users VALUES(?)",a);
  for(const [tid,key] of [[tag,"fixed"],[tag2,"elective"],[tag3,"special"]])
    await run("INSERT INTO global_tag_definitions VALUES(?,?,?,NULL,'neutral','ACTIVE',1,?,?,?,?)",tid,key,key,at,actor,at,actor);
  for(const [r,center] of [[mission(20),"QA"],[mission(21),"OTHER"],[specialty(22),"QA"],[mission(23),"QA"],[mission(24),"QA"],[mission(25),"QA"]])
    await run("INSERT INTO synthetic_records VALUES(?,?,?,'DRAFT',1)",r.kind,r.id,center);
  await run("INSERT INTO synthetic_acl VALUES(?,?,1),(?,?,1)",actor,"QA",other,"OTHER");
  let hook=null;
  const db={prepare:DB.prepare.bind(DB),batch:async statements=>{
    // Snapshot/read batches contain 2-3 statements; the kernel write batch contains >=9.
    if(hook&&statements.length>=9){const h=hook;hook=null;await h();}
    return DB.batch(statements);
  }};
  const condition=mode=>"EXISTS(SELECT 1 FROM synthetic_acl a WHERE a.actor=? AND a.center=r.center"+
    (mode==="manage"?" AND a.can_manage=1":"")+")"+(mode==="manage"?" AND r.status='DRAFT'":"");
  const adapter=k=>({kind:k,
    authorizedRecord:(db,ctx,r,mode)=>db.prepare("SELECT r.version FROM synthetic_records r WHERE r.kind=? AND r.id=? AND "+condition(mode)).bind(k,r.id,ctx.actorId),
    commitFence:(db,ctx,r)=>db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM synthetic_records r WHERE r.kind=? AND r.id=? AND "+condition("manage")+") THEN 1 ELSE abs(-9223372036854775808) END").bind(k,r.id,ctx.actorId),
    prepareRecordMutation:(db,ctx,before,after)=>({
      recordCas:db.prepare("UPDATE synthetic_records AS r SET version=version+1 WHERE kind=? AND id=? AND version=? AND "+condition("manage")).bind(k,before.record.id,before.version,ctx.actorId),
      afterCas:[db.prepare("INSERT INTO synthetic_events VALUES(?,?,?,CASE WHEN changes()=1 THEN ? ELSE '!' END)").bind(k,before.record.id,after.version,JSON.stringify(after.tagIds))]
    })});
  const adapters=[adapter("learning_mission"),adapter("learning_specialty_v2")];
  const legacy=new TagAssociationKernel(db,adapters);
  const kernel=associationSet?new TagAssociationKernel(db,adapters,undefined,"association-set"):legacy;
  const counts=()=>Promise.all(["global_tag_associations","global_tag_association_receipts","audit_events","synthetic_events"].map(async n=>(await first("SELECT count(*) n FROM "+n)).n));
  const version=async r=>(await first("SELECT version FROM synthetic_records WHERE kind=? AND id=?",r.kind,r.id))?.version;
  return {DB,db,kernel,legacy,adapter,run,first,counts,version,race:fn=>{hook=fn;}};
}

test("workerd D1: native typed links, idempotent replay, CAS and record ACL",async t=>{
  const {kernel,counts,version}=await setup(t);const r=mission(20);
  const a=await kernel.execute(proof(),r,attach());
  assert.deepEqual(a.snapshot.tagIds,[tag]);assert.equal(a.snapshot.version,2);
  assert.deepEqual((await kernel.read(proof(),r)).tags.map(x=>x.id),[tag]);
  assert.deepEqual(await kernel.execute(proof(),r,attach()),{snapshot:a.snapshot,replayed:true});
  await assert.rejects(()=>kernel.execute(proof(1,9),r,attach()),err("TAG_ASSOCIATION_IDEMPOTENCY_CONFLICT"));
  await assert.rejects(()=>kernel.execute(proof(2),r,attach()),err("TAG_RECORD_VERSION_CONFLICT"));
  await assert.rejects(()=>kernel.execute(proof(2),r,attach(2)),err("TAG_ASSOCIATION_DUPLICATE"));
  await assert.rejects(()=>kernel.execute(proof(2),mission(21),attach()),err("TAG_RECORD_DENIED",403));
  await assert.rejects(()=>kernel.read(proof(2,2,other),r),err("TAG_RECORD_DENIED",403));
  await assert.rejects(()=>kernel.execute(proof(2),specialty(22),attach(1,id(99))),err("TAG_ASSOCIATION_TAG_NOT_ACTIVE"));
  assert.deepEqual(await counts(),[1,1,1,1]);
  await kernel.execute(proof(2),r,detach());assert.equal(await version(r),3);
  assert.deepEqual(await counts(),[0,2,2,2]);
  assert.deepEqual(await kernel.execute(proof(),r,attach()),{snapshot:a.snapshot,replayed:true});
});

test("workerd D1: concurrent exact replay and competing version CAS",async t=>{
  const {kernel,counts,version}=await setup(t);const r=mission(20);
  const results=await Promise.all([kernel.execute(proof(),r,attach()),kernel.execute(proof(),r,attach())]);
  assert.deepEqual(results[0].snapshot,results[1].snapshot);
  assert.deepEqual(results.map(x=>x.replayed).sort(),[false,true]);
  const both=await Promise.allSettled([kernel.execute(proof(2),r,attach(2,tag2)),kernel.execute(proof(3),r,attach(2,tag3))]);
  assert.equal(both.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(both.find(x=>x.status==="rejected").reason.code,"TAG_RECORD_VERSION_CONFLICT");
  assert.equal(await version(r),3);assert.deepEqual(await counts(),[2,2,2,2]);
});

test("workerd D1: native audit/receipt failure rolls back all effects",async t=>{
  const {kernel,run,counts,version}=await setup(t);const r=mission(20);
  await run("CREATE TRIGGER synthetic_fault BEFORE INSERT ON synthetic_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAULT'); END");
  await assert.rejects(()=>kernel.execute(proof(),r,attach()),/AUDIT_FAULT/);
  assert.equal(await version(r),1);assert.deepEqual(await counts(),[0,0,0,0]);
  await run("DROP TRIGGER synthetic_fault");
  await run("CREATE TRIGGER receipt_fault BEFORE INSERT ON global_tag_association_receipts BEGIN SELECT RAISE(ABORT,'RECEIPT_FAULT'); END");
  await assert.rejects(()=>kernel.execute(proof(),r,attach()),/RECEIPT_FAULT/);
  assert.equal(await version(r),1);assert.deepEqual(await counts(),[0,0,0,0]);
});

test("workerd D1: archive, revocation and delete races fail closed",async t=>{
  const {kernel,run,counts,version,race}=await setup(t);const r=mission(20);
  const archive=()=>run("UPDATE global_tag_definitions SET status='ARCHIVED',version=version+1 WHERE id=?",tag);
  race(archive);await assert.rejects(()=>kernel.execute(proof(),r,attach()),err("TAG_ASSOCIATION_TAG_NOT_ACTIVE"));
  assert.equal(await version(r),1);assert.deepEqual(await counts(),[0,0,0,0]);
  const revoke=()=>run("DELETE FROM synthetic_acl WHERE actor=?",actor);
  race(revoke);await assert.rejects(()=>kernel.execute(proof(2),r,attach(1,tag2)),err("TAG_RECORD_DENIED",403));
  assert.equal(await version(r),1);assert.deepEqual(await counts(),[0,0,0,0]);
  await run("INSERT INTO synthetic_acl VALUES(?,'QA',1)",actor);
  const s=specialty(22);race(()=>run("DELETE FROM synthetic_records WHERE kind=? AND id=?",s.kind,s.id));
  await assert.rejects(()=>kernel.execute(proof(3),s,attach(1,tag2)),err("TAG_RECORD_DENIED",403));
  assert.deepEqual(await counts(),[0,0,0,0]);
  await kernel.execute(proof(4),r,attach(1,tag2));await revoke();
  await assert.rejects(()=>kernel.execute(proof(4),r,attach(1,tag2)),err("TAG_RECORD_DENIED",403));
  assert.deepEqual(await counts(),[1,1,1,1]);
});

test("workerd D1: archive history, owner cleanup, ACL filter and publication snapshot",async t=>{
  const {DB,db,kernel,adapter,run,first,counts}=await setup(t);
  const r=mission(20),otherR=mission(21),s=specialty(22);
  await kernel.execute(proof(),r,attach());
  await kernel.execute(proof(2,2,other),otherR,attach());
  await kernel.execute(proof(3),s,attach());
  const f=tagRecordFilter(r.kind,tag);
  const query=who=>DB.prepare("SELECT tag_record.id FROM synthetic_records tag_record WHERE tag_record.kind=? AND EXISTS(SELECT 1 FROM synthetic_acl a WHERE a.actor=? AND a.center=tag_record.center) AND "+f.sql+" ORDER BY tag_record.id LIMIT 1").bind(r.kind,who,...f.params).all();
  assert.deepEqual((await query(actor)).results.map(x=>x.id),[r.id]);
  assert.deepEqual((await query(other)).results.map(x=>x.id),[otherR.id]);
  await run("INSERT INTO synthetic_published VALUES(?,?,2,?)",s.kind,s.id,JSON.stringify([tag]));
  await run("UPDATE synthetic_records SET status='ACTIVE' WHERE id=?",s.id);
  await assert.rejects(()=>kernel.execute(proof(4),s,attach(2,tag2)),err("TAG_RECORD_DENIED",403));
  assert.equal((await first("SELECT tag_snapshot FROM synthetic_published")).tag_snapshot,JSON.stringify([tag]));
  await run("UPDATE global_tag_definitions SET status='ARCHIVED',version=version+1 WHERE id=?",tag);
  assert.equal((await kernel.read(proof(),r)).tags[0].status,"ARCHIVED");
  await assert.rejects(()=>kernel.execute(proof(4),mission(23),attach()),err("TAG_ASSOCIATION_TAG_NOT_ACTIVE"));
  await kernel.execute(proof(5),r,detach());
  await db.batch([adapter(otherR.kind).commitFence(db,proof(6,6,other),otherR),
    DB.prepare("DELETE FROM synthetic_records WHERE kind=? AND id=? AND version=2").bind(otherR.kind,otherR.id),
    prepareTagRecordCasFence(db),prepareTagRecordDeleteCleanup(db,otherR)]);
  assert.deepEqual(await counts(),[1,4,4,4]);
  await assert.rejects(()=>kernel.read(proof(7,7,other),otherR),err("TAG_RECORD_DENIED",403));
});

test("V2 tag-set CAS migrates legacy links without changing the business record",async t=>{
 const {kernel,legacy,DB,version,counts}=await setup(t,true);const r=mission(20);
 const old=await legacy.execute(proof(1),r,attach());
 await DB.prepare(source("./pap2873-association-version-candidate.sql")).run();
 // Rehearse reversing the additive schema before any V2 writer is enabled.
 await DB.prepare("DROP TABLE global_tag_association_versions").run();
 assert.deepEqual((await legacy.read(proof(),r)).tags.map(x=>x.id),[tag]);
 assert.deepEqual(await legacy.execute(proof(1),r,attach()),{snapshot:old.snapshot,replayed:true});
 await DB.prepare(source("./pap2873-association-version-candidate.sql")).run();
 assert.deepEqual((await kernel.read(proof(),r)).tags.map(x=>x.id),[tag]);
 assert.equal((await kernel.read(proof(),r)).version,0);
 assert.equal(await version(r),2);
 await assert.rejects(()=>kernel.execute(proof(1),r,attach(0,tag2)),err("TAG_ASSOCIATION_IDEMPOTENCY_CONFLICT"));
 const [first,second]=await Promise.all([
   kernel.execute(proof(2),r,attach(0,tag2)),kernel.execute(proof(2),r,attach(0,tag2)),
 ]);
 assert.equal(first.snapshot.version,1);
 assert.deepEqual(first.snapshot.tagIds,[tag,tag2]);
 assert.deepEqual(second.snapshot,first.snapshot);
 assert.deepEqual([first.replayed,second.replayed].sort(),[false,true]);
 assert.equal(await version(r),2);
 assert.deepEqual(await counts(),[2,2,2,1]);
 await assert.rejects(()=>kernel.execute(proof(3),r,attach(0,tag3)),err("TAG_RECORD_VERSION_CONFLICT"));
 await assert.rejects(()=>kernel.execute(proof(2,4),r,attach(1,tag3)),err("TAG_ASSOCIATION_IDEMPOTENCY_CONFLICT"));
 const prior=await DB.prepare("SELECT result_json FROM global_tag_association_receipts WHERE idempotency_key_hash=?")
   .bind(proof(1).replay.idempotencyKeyHash).first();
 assert.deepEqual(JSON.parse(prior.result_json),old.snapshot);
});

test("V2 keeps tag-set CAS atomic with audit, receipts and revocation fences",async t=>{
 const {kernel,run,version,counts,race}=await setup(t,true);const r=mission(20);
 await run("CREATE TRIGGER v2_receipt_fault BEFORE INSERT ON global_tag_association_receipts BEGIN SELECT RAISE(ABORT,'V2_RECEIPT_FAULT'); END");
 await assert.rejects(()=>kernel.execute(proof(1),r,attach(0)),/V2_RECEIPT_FAULT/);
 assert.equal((await kernel.read(proof(),r)).version,0);
 assert.deepEqual(await counts(),[0,0,0,0]);
 await run("DROP TRIGGER v2_receipt_fault");
 race(()=>run("DELETE FROM synthetic_acl WHERE actor=?",actor));
 await assert.rejects(()=>kernel.execute(proof(1),r,attach(0)),err("TAG_RECORD_DENIED",403));
 await run("INSERT INTO synthetic_acl VALUES(?,'QA',1)",actor);
 const competing=await Promise.allSettled([kernel.execute(proof(1),r,attach(0)),kernel.execute(proof(2),r,attach(0,tag2))]);
 assert.equal(competing.filter(x=>x.status==="fulfilled").length,1);
 assert.equal(competing.find(x=>x.status==="rejected").reason.code,"TAG_RECORD_VERSION_CONFLICT");
 const saved=await kernel.read(proof(),r);
 await run("UPDATE global_tag_definitions SET status='ARCHIVED',version=version+1 WHERE id=?",saved.tags[0].id);
 assert.equal((await kernel.read(proof(),r)).tags[0].status,"ARCHIVED");
 await kernel.execute(proof(3),r,detach(1,saved.tags[0].id));
 assert.equal((await kernel.read(proof(),r)).version,2);
 assert.equal(await version(r),1);
 assert.deepEqual(await counts(),[0,2,2,0]);
 await assert.rejects(()=>kernel.execute(proof(4),r,attach(2,saved.tags[0].id)),err("TAG_ASSOCIATION_TAG_NOT_ACTIVE"));
 await assert.rejects(()=>kernel.execute(proof(5),r,{operation:"replace",expectedVersion:2,tagIds:[]}),err("TAG_ASSOCIATION_NO_CHANGE"));
 const disappearing=specialty(22);
 race(()=>run("DELETE FROM synthetic_records WHERE kind=? AND id=?",disappearing.kind,disappearing.id));
 await assert.rejects(()=>kernel.execute(proof(6),disappearing,attach(0,tag3)),err("TAG_RECORD_DENIED",403));
 assert.deepEqual(await counts(),[0,2,2,0]);
});

test("V2 tag revision survives a concurrent business edit and stays isolated by record kind",async t=>{
  const {kernel,run,version,race}=await setup(t,true);const r=mission(20),other=specialty(20);
  await run("INSERT INTO synthetic_records VALUES(?,?,?,'DRAFT',31)",other.kind,other.id,"QA");
  race(()=>run("UPDATE synthetic_records SET version=version+1 WHERE kind=? AND id=?",r.kind,r.id));
  const changed=await kernel.execute(proof(1),r,attach(0));
  assert.equal(changed.snapshot.version,1);
  assert.equal(await version(r),2);
  assert.equal((await kernel.read(proof(),other)).version,0);
  assert.deepEqual((await kernel.read(proof(),other)).tags,[]);
  await kernel.execute(proof(2),other,attach(0,tag2));
  assert.equal((await kernel.read(proof(),other)).version,1);
  assert.equal(await version(other),31);
  assert.deepEqual((await kernel.read(proof(),r)).tags.map(x=>x.id),[tag]);
});

test("central bulk writes two kinds atomically and replays with one receipt per item",async t=>{
  const {kernel,legacy,first,version,counts}=await setup(t,true,true);
  const m=mission(20), s=specialty(22);
  const request=[{target:m,command:attach(0)},{target:s,command:attach(0,tag2)}];
  const both=await Promise.all([kernel.executeBulk(proof(80),request),kernel.executeBulk(proof(80),request)]);
  assert.deepEqual(both.map(batch=>batch.map(item=>item.replayed)).sort(),[[false,false],[true,true]]);
  assert.deepEqual(both[0].map(item=>item.snapshot.tagIds),[[tag],[tag2]]);
  assert.deepEqual(await counts(),[2,2,2,0]);
  assert.equal(await version(m),1);
  assert.equal(await version(s),1);
  assert.equal((await first("SELECT count(*) AS n FROM global_tag_write_permits")).n,0);
  await assert.rejects(kernel.executeBulk(proof(80),request.slice(0,1)),err("TAG_ASSOCIATION_IDEMPOTENCY_CONFLICT"));
  await assert.rejects(kernel.executeBulk(proof(81),[request[0],request[0]]),err("TAG_ASSOCIATION_BULK_DUPLICATE_RECORD",400));
  await assert.rejects(kernel.executeBulk(proof(81),Array(9).fill(request[0])),err("TAG_ASSOCIATION_BULK_SIZE_INVALID",400));
  await assert.rejects(legacy.execute(proof(82),m,attach(1,tag3)),/GLOBAL_TAG_CENTRAL_WRITER_REQUIRED/);
  assert.equal(await version(m),1);
  assert.deepEqual(await counts(),[2,2,2,0]);
});

test("a denied or failed later bulk item rolls back earlier links, receipts and revisions",async t=>{
  const {kernel,run,first,counts}=await setup(t,true,true);
  const m=mission(20), s=specialty(22), request=[{target:m,command:attach(0)},{target:s,command:attach(0,tag2)}];
  await assert.rejects(kernel.executeBulk(proof(90),[request[0],{target:mission(21),command:attach(0)}]),err("TAG_RECORD_DENIED",403));
  await run("CREATE TRIGGER reject_second_bulk_receipt BEFORE INSERT ON global_tag_association_receipts WHEN NEW.record_kind='learning_specialty_v2' BEGIN SELECT RAISE(ABORT,'BULK_TEST_ROLLBACK'); END");
  await assert.rejects(kernel.executeBulk(proof(90),request),/BULK_TEST_ROLLBACK/);
  assert.deepEqual(await counts(),[0,0,0,0]);
  assert.equal((await kernel.read(proof(),m)).version,0);
  assert.equal((await kernel.read(proof(),s)).version,0);
  assert.equal((await first("SELECT count(*) AS n FROM global_tag_write_permits")).n,0);
  await run("DROP TRIGGER reject_second_bulk_receipt");
  assert.equal((await kernel.executeBulk(proof(90),request)).length,2);
  await assert.rejects(kernel.executeBulk(proof(91),[
    {target:m,command:detach(1)},{target:s,command:detach(0,tag2)},
  ]),err("TAG_RECORD_VERSION_CONFLICT"));
  assert.deepEqual(await counts(),[2,2,2,0]);
});
