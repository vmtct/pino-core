// PAP-2041: real SQLite queries against focused canonical-schema fixtures; no live data.
import { DatabaseSync } from "node:sqlite";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PinoriaDressingAvatarReadService } from "../src/modules/pinoria/application/pinoria-dressing-avatar-read-service.ts";
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const image=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=","base64");
const sha=createHash("sha256").update(image).digest("hex");
function fixture() {
 const db=new DatabaseSync(":memory:");
 const fixtureAt="2026-11-16T03:00:00.000Z";
 db.exec(`
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE persons(id TEXT PRIMARY KEY,full_name TEXT,gender TEXT,mobile TEXT,birth_year INTEGER,birth_month INTEGER,birth_day INTEGER,
  birth_precision TEXT NOT NULL DEFAULT 'UNKNOWN',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT,source_registration_id TEXT,created_at TEXT,updated_at TEXT,version INTEGER);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT NOT NULL UNIQUE,
  link_source TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE person_student_profile_explicit_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT NOT NULL UNIQUE,
  link_source TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE VIEW student_profile_identity_view AS
  SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,
   p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,s.created_at,s.updated_at,s.version
  FROM student_profiles s JOIN person_student_profile_links link ON link.student_profile_id=s.id JOIN persons p ON p.id=link.person_id
  UNION ALL
  SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,
   p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,s.created_at,s.updated_at,s.version
  FROM student_profiles s JOIN person_student_profile_explicit_links link ON link.student_profile_id=s.id JOIN persons p ON p.id=link.person_id;
 CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,center_id TEXT,checked_out_at TEXT);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);
 CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT);
 CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,display_name TEXT,revision INTEGER,asset_key TEXT,asset_mime_type TEXT,asset_byte_size INTEGER,asset_sha256 TEXT,status TEXT,item_type TEXT,check_in_item INTEGER,slot TEXT);
 CREATE TABLE pinoria_self_item_ownership(self_id TEXT,item_id TEXT,status TEXT,PRIMARY KEY(self_id,item_id));
 `);
 db.prepare("INSERT INTO centers VALUES (?,?)").run(id(1),"active");
 db.prepare("INSERT INTO centers VALUES (?,?)").run(id(2),"active");
 db.prepare("INSERT INTO persons(id,full_name,created_at,updated_at) VALUES (?,?,?,?)").run(id(5),"QA Learner",fixtureAt,fixtureAt);
 db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES (?,? ,NULL,?,?,1)")
  .run(id(4),"ACTIVE",fixtureAt,fixtureAt);
 db.prepare("INSERT INTO student_visits VALUES (?,?,?,NULL)").run(id(3),id(4),id(1));
 db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES (?,?,?,?)")
  .run(id(4),id(5),"STUDENT_PINORIA_PROVISIONING",fixtureAt);
 db.prepare("INSERT INTO student_center_affiliations VALUES (?,?)").run(id(4),id(1));
 db.prepare("INSERT INTO pinoria_selfs VALUES (?,?,?)").run(id(6),id(5),"ACTIVE");
 const item=(n,name,status="PUBLISHED",type="WEARABLE",key="item/"+n,hash=sha,check=1)=>db.prepare("INSERT INTO pinoria_items VALUES (?,?,1,?,'image/png',?,?,?,?,?,'BACK')").run(id(n),name,key,image.length,hash,status,type,check);
 item(10,"A owned");item(11,"B revoked");item(12,"C available");item(13,"D available","PUBLISHED","ACCESSORY");item(14,"E available");item(15,"AA draft","DRAFT");item(16,"AA set","PUBLISHED","SET");item(17,"AA invalid","PUBLISHED","WEARABLE","item/17","bad");item(18,"AA unmarked","PUBLISHED","WEARABLE","item/18",sha,0);item(19,"AA unset","PUBLISHED","WEARABLE","item/19",sha,null);
 db.prepare("INSERT INTO pinoria_self_item_ownership VALUES (?,?,?)").run(id(6),id(10),"ACTIVE");
 db.prepare("INSERT INTO pinoria_self_item_ownership VALUES (?,?,?)").run(id(6),id(11),"REVOKED");
 let reads=0, media=0, auth=0;const conn={prepare(sql){assert.match(sql,/^WITH eligible/);reads++;return{bind(...args){return{async all(){return{results:db.prepare(sql).all(...args)}}}}}}};
 const f={db,item,scope:{centerId:id(1),visitId:id(3)},get counts(){return{reads,media,auth}},onMedia:null,missing:new Set(),corrupt:new Set(),denied:false};
 const bucket={async get(key){media++;f.onMedia?.();if(f.missing.has(key))return null;const bytes=f.corrupt.has(key)?Buffer.alloc(image.length):image;return{size:image.length,httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:sha},async arrayBuffer(){return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}}}};
 const svc=new PinoriaDressingAvatarReadService(conn,bucket);
 f.read=(scope=f.scope)=>svc.read(scope,async bound=>{auth++;if(f.denied)throw Error("denied");assert.deepEqual(bound,scope);assert(Object.isFrozen(bound));});
 f.verify=(includeImages=false)=>svc.verifyGiftOffers(f.scope,async bound=>{auth++;if(f.denied)throw Error("denied");assert.deepEqual(bound,f.scope);assert(Object.isFrozen(bound));},includeImages);
 return f;
}
async function withF(run){const f=fixture();try{await run(f)}finally{f.db.close()}}
test("three distinct canonical items, no owned/draft/set/invalid fields; correct content",()=>withF(async f=>{
 const x=await f.read();assert.deepEqual(x.map(i=>i.itemId),[id(11),id(12),id(13)]);assert.equal(new Set(x.map(i=>i.itemId)).size,3);
 for(const i of x){assert.deepEqual(Object.keys(i),["itemId","displayName","image"]);assert.deepEqual(Object.keys(i.image),["mimeType","bytesBase64"]);assert.equal(i.image.bytesBase64,image.toString("base64"))}assert.deepEqual(f.counts,{reads:2,media:3,auth:2});
}));
test("authorization denial precedes all reads",()=>withF(async f=>{f.denied=true;await assert.rejects(f.read(),/denied/);assert.deepEqual(f.counts,{reads:0,media:0,auth:1})}));
test("wrong Center, unknown visit and malformed identity fail closed",()=>withF(async f=>{assert.deepEqual(await f.read({...f.scope,centerId:id(2)}),[]);assert.deepEqual(await f.read({...f.scope,visitId:id(90)}),[]);assert.deepEqual(await f.read({...f.scope,visitId:"bad"}),[]);assert.equal(f.counts.media,0)}));
test("closed Visit, revoked affiliation, inactive Self, inactive Center fail closed",()=>withF(async f=>{
 f.db.prepare("UPDATE student_visits SET checked_out_at='now'").run();assert.deepEqual(await f.read(),[]);f.db.exec("UPDATE student_visits SET checked_out_at=NULL;UPDATE pinoria_selfs SET status='INACTIVE'");assert.deepEqual(await f.read(),[]);f.db.exec("UPDATE pinoria_selfs SET status='ACTIVE';UPDATE centers SET status='inactive'");assert.deepEqual(await f.read(),[]);f.db.exec("UPDATE centers SET status='active';DELETE FROM student_center_affiliations");assert.deepEqual(await f.read(),[]);assert.equal(f.counts.media,0);
}));
test("ambiguous Self never exposes catalog",()=>withF(async f=>{f.db.prepare("INSERT INTO pinoria_selfs VALUES (?,?,?)").run(id(7),id(5),"ACTIVE");assert.deepEqual(await f.read(),[])}));
test("unknown ownership state excluded; one or zero available safe",()=>withF(async f=>{f.db.prepare("INSERT INTO pinoria_self_item_ownership VALUES (?,?,?)").run(id(6),id(12),"UNKNOWN");f.db.exec("UPDATE pinoria_items SET status='DRAFT' WHERE display_name IN ('D available','E available')");assert.deepEqual((await f.read()).map(i=>i.itemId),[id(11)]);f.db.exec("UPDATE pinoria_self_item_ownership SET status='ACTIVE' WHERE status='REVOKED'");assert.deepEqual(await f.read(),[])}));
test("missing and corrupt media omitted, never backfilled with fake items",()=>withF(async f=>{f.missing.add("item/11");f.corrupt.add("item/12");assert.deepEqual((await f.read()).map(i=>i.itemId),[id(13)])}));
test("ownership changes during media read suppress stale item",()=>withF(async f=>{f.onMedia=()=>{f.onMedia=null;f.db.prepare("INSERT INTO pinoria_self_item_ownership VALUES (?,?,?)").run(id(6),id(12),"ACTIVE")};assert(!(await f.read()).some(i=>i.itemId===id(12)))}));
test("effective published flag revoked during media read suppresses stale candidate",()=>withF(async f=>{f.onMedia=()=>{f.onMedia=null;f.db.prepare("UPDATE pinoria_items SET check_in_item=0 WHERE id=?").run(id(12))};assert(!(await f.read()).some(i=>i.itemId===id(12)))}));
test("unmarked catalog stays empty, with no fallback or media reads",()=>withF(async f=>{f.db.exec("UPDATE pinoria_items SET check_in_item=0");assert.deepEqual(await f.read(),[]);assert.equal(f.counts.media,0)}));
test("Visit closes during media read, no projection escapes",()=>withF(async f=>{f.onMedia=()=>{f.onMedia=null;f.db.exec("UPDATE student_visits SET checked_out_at='now'")};assert.deepEqual(await f.read(),[])}));
test("authorization rechecked after media read",()=>withF(async f=>{f.onMedia=()=>{f.denied=true};await assert.rejects(f.read(),/denied/)}));
test("read-only leaves canonical tables unchanged",()=>withF(async f=>{const snap=()=>JSON.stringify(["persons","student_profiles","person_student_profile_links","student_visits","pinoria_items","pinoria_selfs","pinoria_self_item_ownership"].map(t=>f.db.prepare("SELECT * FROM "+t).all()));const before=snap();await f.read();assert.equal(snap(),before)}));

test("actual full migrated SQLite schema, canonical fixture and immutable projection",async()=>{
 const {readdirSync,readFileSync}=await import("node:fs");
 const db=new DatabaseSync(":memory:");
 try{
  const files=readdirSync(new URL("../migrations/",import.meta.url)).filter(f=>f.endsWith(".sql")).sort();
  for(const file of files)db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
  const at="2026-11-16T03:00:00.000Z";
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  run("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)",id(90),at,at);
  run("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'pap2041-local','QA Center','Asia/Ho_Chi_Minh','active',?,?)",id(1),at,at);
  run("INSERT INTO persons(id,full_name,birth_precision,created_at,updated_at) VALUES(?,'QA Learner','UNKNOWN',?,?)",id(5),at,at);
  run("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)",id(4),at,at);
  run("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)",id(4),id(5),at);
  run("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','pap2041-local',?)",id(4),id(1),at);
  run("INSERT INTO pinoria_selfs(id,person_id,created_at,updated_at) VALUES(?,?,?,?)",id(6),id(5),at,at);
  run("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at) VALUES(?,?,?,?,?,?)",id(3),id(4),id(1),at,at,at);
  for(const n of [10,11,12,13,14])run("INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,revision,created_by_user_id,created_at,updated_at,published_at) VALUES(?,?,?,'WEARABLE','HAIR','PUBLISHED',?,'image/png',?,?,0,0,1,1,?,?,?,?)",id(n),"pap2041-"+n,"QA Item "+n,"pinoria/item/uploads/"+n,image.length,sha,id(90),at,at,at);
  assert.equal(db.prepare("SELECT count(*) n FROM pinoria_items WHERE check_in_item<>0").get().n,0);
  for(const n of [10,11,12,13,14])run("UPDATE pinoria_items SET check_in_item=1 WHERE id=?",id(n));
  run("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,updated_at) VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'QA',?,?)",id(6),id(10),id(90),at,at);
  const conn={prepare(sql){assert.match(sql,/^WITH eligible/);return{bind(...args){return{all:async()=>({results:db.prepare(sql).all(...args)})}}}}};
  const bucket={async get(key){assert.match(key,/^pinoria\/item\/uploads\//);return{size:image.length,httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:sha},async arrayBuffer(){return image.buffer.slice(image.byteOffset,image.byteOffset+image.byteLength)}}}};
  const service=new PinoriaDressingAvatarReadService(conn,bucket);
  const scope={centerId:id(1),visitId:id(3)};
  let checks=0;const authorize=async actual=>{assert.deepEqual(actual,scope);checks++};
  const before=db.prepare("SELECT total_changes() n").get().n;
  assert.deepEqual((await service.read(scope,authorize)).map(i=>i.itemId),[id(11),id(12),id(13)]);
  assert.equal(checks,2);
  assert.equal(db.prepare("SELECT total_changes() n").get().n,before);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  run("UPDATE student_profiles SET status=?,version=version+1,updated_at=? WHERE id=?","INACTIVE",at,id(4));
  assert.deepEqual(await service.read(scope,authorize),[]);
  assert(files.length >= 184);
 }finally{db.close()}
});

test("Gift offer proof uses same canonical candidates and verified R2 bytes; worker has no encoded media",()=>withF(async f=>{f.missing.add("item/11");const v=await f.verify();assert.deepEqual(v.offers.candidates.map(i=>i.itemId),[id(11),id(12),id(13)]);assert.deepEqual(v.offers.rendered.map(i=>i.itemId),[id(12),id(13)]);assert.deepEqual(v.items,[]);assert.equal(v.offers.rendered[0].slot,"BACK");assert.equal(v.offers.rendered[0].sha,sha);const d=await f.verify(true);assert.deepEqual(d.items.map(i=>i.itemId),[id(12),id(13)]);assert.equal(d.items[0].image.bytesBase64,image.toString("base64"));}));
test("Gift offer proof rejects whole stale candidate set and late ACL loss",()=>withF(async f=>{f.onMedia=()=>{f.onMedia=null;f.db.prepare("UPDATE pinoria_items SET revision=2 WHERE id=?").run(id(12))};assert.equal(await f.verify(),null);f.onMedia=()=>{f.denied=true};await assert.rejects(f.verify(),/denied/);}));

test("same visit survives reload and CMS rename, new visits vary the subset",()=>withF(async f=>{
 const initial=await f.read();
 const ids=items=>items.map(x=>x.itemId);
 f.db.prepare("UPDATE pinoria_items SET display_name=? WHERE id=?").run("🎁 Nón Lá Ánh Trăng",initial[0].itemId);
 const reload=await f.read();
 assert.deepEqual(ids(reload),ids(initial));
 assert.equal(reload[0].displayName,"🎁 Nón Lá Ánh Trăng");
 assert.deepEqual((await f.verify(true)).items,reload);
 const groups=new Set();
 for(let n=101;n<2500;n+=101){
   f.db.prepare("UPDATE student_visits SET id=?").run(id(n));
   const items=await f.read({...f.scope,visitId:id(n)});
   assert.equal(new Set(ids(items)).size,3);
   groups.add(ids(items).sort().join(","));
 }
 assert.ok(groups.size>1);
}));
