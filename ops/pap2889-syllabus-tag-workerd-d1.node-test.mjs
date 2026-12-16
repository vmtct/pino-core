import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {resolveFounderTagRecord} from "../src/app/founder-tag-record-resolver.ts";
import {syllabusTagResource} from "../src/modules/catalog/application/syllabus-tag-authority.ts";
import {dispatchFounderGlobalTags} from "../src/transport/founder/founder-global-tags.ts";

const id=n=>"019d2889-0001-7000-8000-"+String(n).padStart(12,"0");
const [founder,role,assignment,path,curriculum,active,archived,retired,published,draft,archivedVersion,tag,other,otherAssignment,retiredVersion]=Array.from({length:15},(_,i)=>id(i+1));
const at="2000-01-01T00:00:00.000Z";
const actor={actorType:"founder",subject:founder};
const ctx={environment:"development",requestId:id(90),actor};
const root="global-tags/associations";
const S="learning_syllabus", V="learning_syllabus_version";
const refs=[[S,active],[S,archived],[V,published],[V,draft],[V,archivedVersion]];
const source=name=>readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
const http=(n,msg)=>e=>e.httpStatus===n&&(!msg||e.message===msg);

test("PAP-2889 — actual Workerd D1 and native Founder dispatch preserve Syllabus lifecycle and owner scope",async t=>{
  const worker=new Miniflare(convertV4MiniflareOptions({
    modules:true,script:"export default {fetch(){return new Response('local-only')}}",
    compatibilityDate:"2025-01-01",d1Databases:{DB:"pap2889-synthetic-local-only"},
    d1Persist:false,host:"127.0.0.1",port:0,
  }));
  t.after(()=>worker.dispose());
  const db=await worker.getD1Database("DB"),sqlite=new DatabaseSync(":memory:");
  try{
    sqlite.exec(source("0001_platform_foundation.sql"));
    sqlite.exec(`CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT,staff_member_id TEXT);
      CREATE TABLE access_roles(id TEXT PRIMARY KEY,status TEXT,role_key TEXT,role_type TEXT);
      CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,status TEXT,scope_type TEXT,scope_id TEXT,effective_from TEXT,effective_until TEXT);
      CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT);
      CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);
      CREATE TABLE path_programs(id TEXT PRIMARY KEY,status TEXT,code TEXT);
      CREATE TABLE media_assets(id TEXT PRIMARY KEY,status TEXT,delivery_class TEXT);`);
    sqlite.exec(source("0061_shared_learning_syllabus_catalog.sql"));
    sqlite.exec(source("0065_shared_learning_syllabus_profiles_f1.sql"));
    sqlite.exec(source("0224_global_tag_registry.sql"));
    sqlite.exec(source("0225_global_tag_associations.sql"));
    sqlite.exec(source("0226_global_tag_association_cutover.sql"));
    const schema=sqlite.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
    await db.batch(schema.map(row=>db.prepare(row.sql)));
  }finally{sqlite.close();}
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  await run("INSERT INTO access_users VALUES (?,'active',NULL),(?,'active',NULL)",founder,other);
  await run("INSERT INTO access_roles VALUES (?,'active','founder','system')",role);
  await run("INSERT INTO access_role_assignments VALUES (?,?,?,'active','GLOBAL',NULL,?,NULL),(?,?,?,'active','PATH',?,?,NULL)",assignment,founder,role,at,otherAssignment,other,role,path,at);
  await run("INSERT INTO path_programs VALUES (?,'ACTIVE','qa-path')",path);
  await run("INSERT INTO learning_curriculum_owners VALUES (?,'qa-curriculum','ACTIVE',?,?)",curriculum,at,at);
  for(const [r,type,owner] of [[active,"HOUSE_PATH",path],[archived,"HOUSE_CURRICULUM",curriculum],[retired,"TOPPI_PROGRAM",id(80)]]){
    await run("INSERT INTO learning_syllabi(id,owner_type,owner_id,code,created_by_user_id,created_at) VALUES (?,?,?,?,?,?)",r,type,owner,r,founder,at);
  }
  for(const [r,parent,n,state] of [[published,active,1,"PUBLISHED"],[draft,active,2,"DRAFT"],[archivedVersion,archived,1,"PUBLISHED"],[retiredVersion,retired,1,"PUBLISHED"]]){
    await run("INSERT INTO learning_syllabus_versions(id,syllabus_id,version_number,state,title,tags_json,created_by_user_id,created_at,updated_at,published_by_user_id,published_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",r,parent,n,state,"QA only",'["legacy-snapshot"]',founder,at,at,state==="PUBLISHED"?founder:null,state==="PUBLISHED"?at:null);
  }
  await run("UPDATE learning_syllabi SET lifecycle='ARCHIVED',revision=2,archived_by_user_id=?,archived_at=?,archive_reason='QA archive' WHERE id=?",founder,at,archived);
  await run("INSERT INTO global_tag_definitions VALUES (?,'qa-syllabus','QA tag',NULL,'neutral','ACTIVE',1,?,?,?,?)",tag,at,founder,at,founder);
  const call=(method,path,body,key,a=actor)=>dispatchFounderGlobalTags({DB:db,APP_ENV:"development"},{method,path,body,idempotencyKey:key},a,{...ctx,actor:a});
  const read=([kind,r])=>call("GET",root+"/"+kind+"/"+r);
  const bulk=(items,key)=>call("POST",root,{items},key);
  const item=([kind,r],operation,expectedVersion)=>({kind,id:r,operation,expectedVersion,...(operation==="replace"?{tagIds:[]}:{tagId:tag})});
  const native=()=>Promise.all(["learning_syllabi","learning_syllabus_versions"].map(table=>db.prepare("SELECT * FROM "+table+" ORDER BY id").all().then(x=>x.results)));
  const before=await native();
  assert.deepEqual(await syllabusTagResource(db,{kind:S,id:active}),{pathId:path});
  assert.deepEqual(await syllabusTagResource(db,{kind:V,id:archivedVersion}),{});
  for(const ref of refs)assert.equal((await read(ref)).body.data.version,0);
  for(const ref of [[S,retired],[V,retiredVersion],[S,id(99)]])await assert.rejects(read(ref),http(403,"TAG_RECORD_DENIED"));
  await assert.rejects(call("GET",root+"/"+S+"/"+active,undefined,undefined,{actorType:"founder",subject:other}),http(403));
  await assert.rejects(call("GET",root+"/"+S+"/not-uuid"),http(400));
  const attach=refs.map(ref=>item(ref,"attach",0));
  await assert.rejects(bulk([...attach.slice(0,2),item([V,retiredVersion],"attach",0)],"denied-last"),http(403));
  const a=await bulk(attach,"attach"),r=await bulk(attach,"attach");
  assert.ok(a.body.data.items.every(x=>x.replayed===false&&x.snapshot.version===1));
  assert.deepEqual(r.body.data.items,a.body.data.items.map(x=>({...x,replayed:true})));
  const out=refs.map((ref,i)=>item(ref,i%2?"replace":"detach",1));
  await assert.rejects(bulk(out.map((x,i)=>i===4?{...x,expectedVersion:0}:x),"stale"),http(409));
  for(const ref of refs)assert.equal((await read(ref)).body.data.version,1);
  const d=await bulk(out,"remove");assert.ok(d.body.data.items.every(x=>x.snapshot.version===2&&x.snapshot.tagIds.length===0));
  assert.deepEqual((await bulk(out,"remove")).body.data.items,d.body.data.items.map(x=>({...x,replayed:true})));
  assert.deepEqual(await native(),before);
  for(const [table,count] of [["global_tag_associations",0],["global_tag_association_receipts",10],["global_tag_write_permits",0]])
    assert.equal((await db.prepare("SELECT count(*) n FROM "+table).first()).n,count);
  await assert.rejects(run("DELETE FROM learning_syllabi WHERE id=?",active),/SYLLABUS_HISTORY_IMMUTABLE/);
  await assert.rejects(run("DELETE FROM learning_syllabus_versions WHERE id=?",draft),/SYLLABUS_HISTORY_IMMUTABLE/);
  await assert.rejects(run("UPDATE learning_syllabus_versions SET tags_json='[]' WHERE id=?",published),/SYLLABUS_PUBLISHED_IMMUTABLE/);
  const queued=resolveFounderTagRecord(ctx,V,published);
  assert.ok(await queued.authorizedRecord(db,"manage").first());
  await assert.rejects(db.batch([db.prepare("UPDATE access_role_assignments SET status='removed' WHERE id=?").bind(assignment),queued.commitFence(db,{idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)})]),/overflow/i);
  assert.equal((await db.prepare("SELECT status FROM access_role_assignments WHERE id=?").bind(assignment).first()).status,"active");
  await run("UPDATE access_role_assignments SET status='removed' WHERE id=?",assignment);
  await assert.rejects(queued.commitFence(db,{idempotencyKeyHash:"a".repeat(64),requestFingerprint:"b".repeat(64)}).first(),/overflow/i);
  await assert.rejects(read([V,published]),http(403));
});
