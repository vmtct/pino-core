/** PAP-2846 isolated SQLite atomic harness. No remote credentials or binding. */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { TagAssociationKernel, tagRecordFilter, prepareTagRecordCasFence, prepareTagRecordDeleteCleanup } from "../src/modules/global-tags/application/tag-association-kernel.ts";
const u=n=>"019d1000-0001-7000-8000-"+String(n).padStart(12,"0");
const actor=u(1),other=u(2),tag=u(10),tag2=u(11),tag3=u(12),at="2026-12-15T00:00:00.000Z";
const ref={kind:"learning_mission",id:u(20)}, another={kind:"learning_mission",id:u(21)},spec={kind:"learning_specialty_v2",id:u(22)};
const proof=(k=1,f=k,a=actor)=>({actorId:a,requestId:u(3),environment:"development",replay:{
  idempotencyKeyHash:k.toString(16).padStart(64,"0"),requestFingerprint:f.toString(16).padStart(64,"0")}});
const attach=(version=1,tagId=tag)=>({operation:"attach",expectedVersion:version,tagId});
const detach=(version=2,tagId=tag)=>({operation:"detach",expectedVersion:version,tagId});
const replace=(version,tagIds)=>({operation:"replace",expectedVersion:version,tagIds});
const err=(code,status=409)=>e=>e.code===code&&e.httpStatus===status;
function setup(t) {
 const sqlite=new DatabaseSync(":memory:");t.after(()=>sqlite.close());
 const source=p=>readFileSync(new URL(p,import.meta.url),"utf8");
 sqlite.exec(source("../migrations/0001_platform_foundation.sql"));
 sqlite.exec("CREATE TABLE access_users(id TEXT PRIMARY KEY);");
 sqlite.prepare("INSERT INTO access_users VALUES (?),(?)").run(actor,other);
 sqlite.exec(source("../migrations/0224_global_tag_registry.sql"));
 sqlite.exec(source("./pap2846-tag-association-schema.candidate.sql"));
 sqlite.exec(`CREATE TABLE synthetic_records(kind TEXT,id TEXT,center TEXT,status TEXT,version INTEGER,PRIMARY KEY(kind,id));
  CREATE TABLE synthetic_acl(actor TEXT,center TEXT,can_manage INTEGER,PRIMARY KEY(actor,center));
  CREATE TABLE synthetic_events(kind TEXT,id TEXT,version INTEGER,payload TEXT CHECK(json_valid(payload)));
  CREATE TABLE synthetic_published(kind TEXT,id TEXT,version INTEGER,tag_snapshot TEXT);`);
 const seed=sqlite.prepare("INSERT INTO global_tag_definitions VALUES(?,?,?,NULL,'neutral','ACTIVE',1,?,?,?,?)");
 for(const [tid,key] of [[tag,"fixed"],[tag2,"elective"],[tag3,"special"]])seed.run(tid,key,key,at,actor,at,actor);
 for(const [r,center] of [[ref,"QA"],[another,"OTHER"],[spec,"QA"]])
  sqlite.prepare("INSERT INTO synthetic_records VALUES(?,?,?,'DRAFT',1)").run(r.kind,r.id,center);
 sqlite.prepare("INSERT INTO synthetic_acl VALUES(?,?,1),(?,?,1)").run(actor,"QA",other,"OTHER");
 let queue=Promise.resolve(),hook=null;
 function stmt(sql,params=[]) {return {sql,bind(...p){return stmt(sql,p)},first:async()=>sqlite.prepare(sql).get(...params)??null,
   execute(){const q=sqlite.prepare(sql);return /^\s*SELECT\b/i.test(sql)?{success:true,results:q.all(...params)}:{success:true,results:[],meta:{changes:q.run(...params).changes}};}};}
 const db={prepare:sql=>stmt(sql),batch(stmts){const run=()=>{if(hook&&stmts.some(s=>s.sql.startsWith("UPDATE synthetic_records"))){const h=hook;hook=null;h();}
   sqlite.exec("BEGIN");try{const out=stmts.map(s=>s.execute());sqlite.exec("COMMIT");return out;}catch(e){sqlite.exec("ROLLBACK");throw e;}};
   const next=queue.then(run,run);queue=next.catch(()=>{});return next;}};
 const condition=mode=>"EXISTS(SELECT 1 FROM synthetic_acl a WHERE a.actor=? AND a.center=r.center"+(mode==="manage"?" AND a.can_manage=1":"")+")"+(mode==="manage"?" AND r.status='DRAFT'":"");
 const adapter=k=>({kind:k,authorizedRecord:(db,ctx,r,mode)=>db.prepare("SELECT r.version FROM synthetic_records r WHERE r.kind=? AND r.id=? AND "+condition(mode)).bind(k,r.id,ctx.actorId),
   commitFence:(db,ctx,r)=>db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM synthetic_records r WHERE r.kind=? AND r.id=? AND "+condition("manage")+") THEN 1 ELSE abs(-9223372036854775808) END").bind(k,r.id,ctx.actorId),
   prepareRecordMutation:(db,ctx,before,after)=>({recordCas:db.prepare("UPDATE synthetic_records AS r SET version=version+1 WHERE kind=? AND id=? AND version=? AND "+condition("manage")).bind(k,before.record.id,before.version,ctx.actorId),
    afterCas:[db.prepare("INSERT INTO synthetic_events VALUES(?,?,?,CASE WHEN changes()=1 THEN ? ELSE '!' END)").bind(k,before.record.id,after.version,JSON.stringify(after.tagIds))]})});
 const kernel=new TagAssociationKernel(db,[adapter(ref.kind),adapter(spec.kind)]);
 const counts=()=>["global_tag_associations","global_tag_association_receipts","audit_events","synthetic_events"].map(n=>sqlite.prepare("SELECT count(*) n FROM "+n).get().n);
 const ver=(r=ref)=>sqlite.prepare("SELECT version FROM synthetic_records WHERE kind=? AND id=?").get(r.kind,r.id)?.version;
 const archive=(tid=tag)=>sqlite.prepare("UPDATE global_tag_definitions SET status='ARCHIVED',version=version+1 WHERE id=?").run(tid);
 const race=fn=>{hook=fn;};
 return {sqlite,db,kernel,adapter,counts,ver,archive,race};
}
test("typed attach, detach, authorized projection and native atomic event",async t=>{
 const {kernel,counts,ver}=setup(t);const a=await kernel.execute(proof(),ref,attach());
 assert.deepEqual(a.snapshot.tagIds,[tag]);assert.equal(a.snapshot.version,2);
 assert.deepEqual((await kernel.read(proof(),ref)).tags.map(x=>x.id),[tag]);
 assert.deepEqual(counts(),[1,1,1,1]);await kernel.execute(proof(2),ref,detach());
 assert.deepEqual(counts(),[0,2,2,2]);assert.equal(ver(),3);
});
test("exact replay preserves original result after later changes; changed fingerprint/target denied",async t=>{
 const {kernel,counts}=setup(t);const a=await kernel.execute(proof(),ref,attach());await kernel.execute(proof(2),ref,detach());
 assert.deepEqual(await kernel.execute(proof(),ref,attach()),{snapshot:a.snapshot,replayed:true});
 await assert.rejects(()=>kernel.execute(proof(1,3),ref,attach()),err("TAG_ASSOCIATION_IDEMPOTENCY_CONFLICT"));
 await assert.rejects(()=>kernel.execute(proof(),spec,attach()),err("TAG_ASSOCIATION_IDEMPOTENCY_CONFLICT"));assert.deepEqual(counts(),[0,2,2,2]);
});
test("unknown kind, missing record, cross-Center, invalid UUID and production denied",async t=>{
 const {kernel,counts}=setup(t);
 await assert.rejects(()=>kernel.execute(proof(),{kind:"arbitrary_table",id:ref.id},attach()),err("TAG_RECORD_KIND_UNADMITTED",400));
 await assert.rejects(()=>kernel.read(proof(),{...ref,id:u(99)}),err("TAG_RECORD_DENIED",403));
 await assert.rejects(()=>kernel.execute(proof(),another,attach()),err("TAG_RECORD_DENIED",403));
 await assert.rejects(()=>kernel.read(proof(1,1,other),ref),err("TAG_RECORD_DENIED",403));
 await assert.rejects(()=>kernel.execute(proof(),ref,attach(1,"bad")),err("TAG_ASSOCIATION_ID_INVALID",400));
 await assert.rejects(()=>kernel.execute({...proof(),environment:"production"},ref,attach()),err("TAG_ASSOCIATION_ENVIRONMENT_DENIED",403));
 assert.deepEqual(counts(),[0,0,0,0]);
});
test("duplicate, no-change, unknown tag, stale version reject without effects",async t=>{
 const {kernel,counts}=setup(t);await kernel.execute(proof(),ref,attach());
 await assert.rejects(()=>kernel.execute(proof(2),ref,attach(2)),err("TAG_ASSOCIATION_DUPLICATE"));
 await assert.rejects(()=>kernel.execute(proof(3),ref,replace(2,[tag,tag])),err("TAG_ASSOCIATION_DUPLICATE"));
 await assert.rejects(()=>kernel.execute(proof(4),ref,replace(2,[tag])),err("TAG_ASSOCIATION_NO_CHANGE"));
 await assert.rejects(()=>kernel.execute(proof(5),ref,attach(2,u(99))),err("TAG_ASSOCIATION_TAG_NOT_ACTIVE"));
 await assert.rejects(()=>kernel.execute(proof(6),ref,attach(1,tag2)),err("TAG_RECORD_VERSION_CONFLICT"));
 assert.deepEqual(counts(),[1,1,1,1]);
});
test("archive preserves historical link, exact replay and authorized detach; cannot attach archived",async t=>{
 const {kernel,counts,archive}=setup(t);const a=await kernel.execute(proof(),ref,attach());archive();
 assert.equal((await kernel.read(proof(),ref)).tags[0].status,"ARCHIVED");
 assert.deepEqual(await kernel.execute(proof(),ref,attach()),{snapshot:a.snapshot,replayed:true});
 await assert.rejects(()=>kernel.execute(proof(2),spec,attach()),err("TAG_ASSOCIATION_TAG_NOT_ACTIVE"));
 await kernel.execute(proof(3),ref,replace(2,[tag,tag2]));await kernel.execute(proof(4),ref,detach(3));
 assert.deepEqual((await kernel.read(proof(),ref)).tags.map(x=>x.id),[tag2]);assert.deepEqual(counts(),[1,3,3,3]);
});
test("archive/attach race rolls back record version, link, audit and receipt",async t=>{
 const {kernel,race,archive,counts,ver}=setup(t);race(()=>archive());
 await assert.rejects(()=>kernel.execute(proof(),ref,attach()),err("TAG_ASSOCIATION_TAG_NOT_ACTIVE"));
 assert.equal(ver(),1);assert.deepEqual(counts(),[0,0,0,0]);
});
test("revocation before commit and revoked replay are denied",async t=>{
 const {kernel,race,sqlite,counts}=setup(t);
 const revoke=()=>sqlite.prepare("DELETE FROM synthetic_acl WHERE actor=?").run(actor);
 race(revoke);await assert.rejects(()=>kernel.execute(proof(),ref,attach()),err("TAG_RECORD_DENIED",403));assert.deepEqual(counts(),[0,0,0,0]);
 sqlite.prepare("INSERT INTO synthetic_acl VALUES(?,'QA',1)").run(actor);
 await kernel.execute(proof(),ref,attach());revoke();
 await assert.rejects(()=>kernel.execute(proof(),ref,attach()),err("TAG_RECORD_DENIED",403));assert.deepEqual(counts(),[1,1,1,1]);
});
test("concurrent CAS and concurrent exact replay remain single-effect",async t=>{
 const {kernel,counts}=setup(t);const [a,b]=await Promise.all([kernel.execute(proof(),ref,attach()),kernel.execute(proof(),ref,attach())]);
 assert.deepEqual(a.snapshot,b.snapshot);assert.notEqual(a.replayed,b.replayed);
 const r=await Promise.allSettled([kernel.execute(proof(2),ref,attach(2,tag2)),kernel.execute(proof(3),ref,attach(2,tag3))]);
 assert.equal(r.filter(x=>x.status==="fulfilled").length,1);assert.equal(r.find(x=>x.status==="rejected").reason.code,"TAG_RECORD_VERSION_CONFLICT");assert.deepEqual(counts(),[2,2,2,2]);
});
test("native audit or receipt fault atomically rolls back CAS and links",async t=>{
 const {kernel,sqlite,counts,ver}=setup(t);
 sqlite.exec("CREATE TRIGGER synthetic_fault BEFORE INSERT ON synthetic_events BEGIN SELECT RAISE(ABORT,'AUDIT_FAULT'); END;");
 await assert.rejects(()=>kernel.execute(proof(),ref,attach()),/AUDIT_FAULT/);assert.equal(ver(),1);assert.deepEqual(counts(),[0,0,0,0]);
 sqlite.exec("DROP TRIGGER synthetic_fault; CREATE TRIGGER receipt_fault BEFORE INSERT ON global_tag_association_receipts BEGIN SELECT RAISE(ABORT,'RECEIPT_FAULT'); END;");
 await assert.rejects(()=>kernel.execute(proof(),ref,attach()),/RECEIPT_FAULT/);assert.equal(ver(),1);assert.deepEqual(counts(),[0,0,0,0]);
});
test("owning delete cleans links atomically; delete/attach race fails closed; receipt history stays",async t=>{
 const {kernel,db,adapter,counts,sqlite,race}=setup(t);await kernel.execute(proof(),ref,attach());
 await db.batch([adapter(ref.kind).commitFence(db,proof(),ref),db.prepare("DELETE FROM synthetic_records WHERE kind=? AND id=? AND version=2").bind(ref.kind,ref.id),
  prepareTagRecordCasFence(db),prepareTagRecordDeleteCleanup(db,ref)]);
 assert.deepEqual(counts(),[0,1,1,1]);await assert.rejects(()=>kernel.execute(proof(),ref,attach()),err("TAG_RECORD_DENIED",403));
 race(()=>sqlite.prepare("DELETE FROM synthetic_records WHERE kind=? AND id=?").run(spec.kind,spec.id));
 await assert.rejects(()=>kernel.execute(proof(2),spec,attach()),err("TAG_RECORD_DENIED",403));assert.deepEqual(counts(),[0,1,1,1]);
});
test("native filter applies ACL before paging; no global record lookup; publication snapshot frozen",async t=>{
 const {kernel,sqlite}=setup(t);await kernel.execute(proof(),ref,attach());await kernel.execute(proof(2,2,other),another,attach());await kernel.execute(proof(3),spec,attach());
 const f=tagRecordFilter(ref.kind,tag);
 const read=who=>sqlite.prepare("SELECT tag_record.id FROM synthetic_records tag_record WHERE tag_record.kind=? AND EXISTS(SELECT 1 FROM synthetic_acl a WHERE a.actor=? AND a.center=tag_record.center) AND "+f.sql+" ORDER BY tag_record.id LIMIT 1").all(ref.kind,who,...f.params).map(x=>x.id);
 assert.deepEqual(read(actor),[ref.id]);assert.deepEqual(read(other),[another.id]);
 sqlite.prepare("INSERT INTO synthetic_published VALUES(?,?,2,?)").run(spec.kind,spec.id,JSON.stringify([tag]));
 sqlite.prepare("UPDATE synthetic_records SET status='ACTIVE' WHERE id=?").run(spec.id);
 await assert.rejects(()=>kernel.execute(proof(4),spec,attach(2,tag2)),err("TAG_RECORD_DENIED",403));
 assert.equal(sqlite.prepare("SELECT tag_snapshot FROM synthetic_published").get().tag_snapshot,JSON.stringify([tag]));
});
test("schema blocks direct duplicate, archived insert, link rewrite and receipt mutation",async t=>{
 const {kernel,sqlite,archive}=setup(t);await kernel.execute(proof(),ref,attach());
 const insert=sqlite.prepare("INSERT INTO global_tag_associations VALUES(?,?,?,?,?)");
 assert.throws(()=>insert.run(ref.kind,ref.id,tag,at,actor),/UNIQUE/);
 archive();assert.throws(()=>insert.run(spec.kind,spec.id,tag,at,actor),/NOT_ACTIVE/);
 assert.throws(()=>sqlite.exec("UPDATE global_tag_associations SET created_at='bad'"),/IMMUTABLE/);
 assert.throws(()=>sqlite.exec("DELETE FROM global_tag_association_receipts"),/IMMUTABLE/);
});
