/** PAP-2173 — real isolated SQLite schema rehearsal, not runtime ACL. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
const checksum="a".repeat(64);
const now="2026-11-19T01:00:00.000Z",expiry="2026-11-19T01:15:00.000Z";
function setup(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);");
 for(const path of ["../migrations/0005_media_foundation.sql","../migrations/0191_piner_private_post_drafts.sql","../migrations/0195_piner_post_private_attachments.sql"]){
   if(path.includes("0191"))db.exec("ALTER TABLE media_assets ADD COLUMN delivery_class TEXT NOT NULL DEFAULT 'PUBLIC' CHECK(delivery_class IN ('PUBLIC','PROTECTED_MEMBER'));");
   db.exec(readFileSync(new URL(path,import.meta.url),"utf8"));
 }
 const center=createCanonicalId(),other=createCanonicalId(),student=createCanonicalId(),actor=createCanonicalId(),post=createCanonicalId();
 db.prepare("INSERT INTO centers VALUES(?,'active'),(?,'active')").run(center,other);
 db.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").run(student);
 db.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);
 db.prepare("INSERT INTO access_users VALUES(?)").run(actor);
 db.prepare("INSERT INTO piner_post_drafts(id,student_id,center_id,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,?,?,?,?,?)").run(post,student,center,now,actor,now,actor,createCanonicalId());
 function tx(fn:()=>void){db.exec("BEGIN IMMEDIATE");try{fn();db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}}
 function bump(){const event=createCanonicalId();db.prepare("UPDATE piner_post_drafts SET version=version+1,last_audit_event_id=? WHERE id=?").run(event,post);return {event,version:Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(post)!.version)}}
 function reserve(scope=center,size=10){const id=createCanonicalId();tx(()=>{const p=bump();db.prepare("INSERT INTO piner_post_attachments(id,post_id,student_id,center_id,bucket,object_key,mime_type,byte_size,checksum_sha256,state,created_at,expires_at,updated_at,created_by_user_id,updated_by_user_id,version,post_version,last_audit_event_id) VALUES(?,?,?,?,?,?,'image/png',?,?,'RESERVED',?,?,?,?,?,1,?,?)").run(id,post,student,scope,"private-bucket","piner/posts/"+id,size,checksum,now,expiry,now,actor,actor,p.version,p.event)});return id;}
 function confirm(id:string,delivery="PROTECTED_MEMBER",at=now){const asset=createCanonicalId();tx(()=>{const p=bump();db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2','private-bucket',?,'image/png',10,?,'ready',?,?,?)").run(asset,"piner/posts/"+id,checksum,now,now,delivery);db.prepare("UPDATE piner_post_attachments SET state='READY',media_asset_id=?,storage_etag='etag',storage_version='ver',version=version+1,post_version=?,last_audit_event_id=?,updated_at=? WHERE id=?").run(asset,p.version,p.event,at,id)});return asset;}
 function revoke(id:string){tx(()=>{const p=bump();db.prepare("UPDATE piner_post_attachments SET state='REVOKED',version=version+1,post_version=?,last_audit_event_id=? WHERE id=?").run(p.version,p.event,id)})}
 return {db,center,other,student,post,actor,reserve,confirm,revoke,bump,tx};
}
void test("maximum five reservations/ready, revoked slot reusable, sixth rollback",()=>{const x=setup();const ids=Array.from({length:5},()=>x.reserve());x.confirm(ids[0]!);assert.throws(()=>x.reserve());assert.equal(x.db.prepare("SELECT version FROM piner_post_drafts").get()!.version,7);x.revoke(ids[0]!);x.reserve();assert.equal(x.db.prepare("SELECT count(*) n FROM piner_post_attachments WHERE state<>'REVOKED'").get()!.n,5);x.db.close()});
void test("wrong Center/size denied; immutable and no hard deletion",()=>{const x=setup();assert.throws(()=>x.reserve(x.other));assert.throws(()=>x.reserve(x.center,5242881));const id=x.reserve();assert.throws(()=>x.db.prepare("UPDATE piner_post_attachments SET center_id=? WHERE id=?").run(x.other,id));assert.throws(()=>x.db.prepare("DELETE FROM piner_post_attachments WHERE id=?").run(id));x.db.close()});
void test("public asset, expired or moved student cannot confirm; atomic rollback",()=>{const x=setup();const id=x.reserve();assert.throws(()=>x.confirm(id,"PUBLIC"));assert.throws(()=>x.confirm(id,"PROTECTED_MEMBER",expiry));x.db.prepare("UPDATE student_center_affiliations SET center_id=?").run(x.other);assert.throws(()=>x.confirm(id));assert.equal(x.db.prepare("SELECT count(*) n FROM media_assets").get()!.n,0);assert.equal(x.db.prepare("SELECT state FROM piner_post_attachments").get()!.state,"RESERVED");x.revoke(id);assert.throws(()=>x.confirm(id));x.db.close()});
void test("ready requires exact parent revision and matching asset; receipts scoped, revoked immutable",()=>{const x=setup();const id=x.reserve();const asset=x.confirm(id);assert.equal(x.db.prepare("SELECT media_asset_id FROM piner_post_attachments").get()!.media_asset_id,asset);const row=x.db.prepare("SELECT version,post_version FROM piner_post_attachments").get()!;const stmt=x.db.prepare("INSERT INTO piner_post_attachment_receipts VALUES(?,?,?,?,?,?,?,?,?)");stmt.run(x.actor,x.center,x.post,"CONFIRM",checksum,checksum,id,row.post_version!,row.version!);assert.throws(()=>stmt.run(x.actor,x.other,x.post,"CONFIRM",checksum,checksum,id,row.post_version!,row.version!));assert.throws(()=>x.db.prepare("UPDATE piner_post_attachments SET state='REVOKED',version=version+1 WHERE id=?").run(id));x.revoke(id);assert.throws(()=>x.confirm(id));x.db.close()});

void test("ready metadata requires both storage pins nonnull",()=>{
 const x=setup(),id=x.reserve(),asset=createCanonicalId();
 for(const [etag,version] of [[null,"ver"],["etag",null],[null,null]] as const){
  assert.throws(()=>x.tx(()=>{const p=x.bump();x.db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2','private-bucket',?,'image/png',10,?,'ready',?,?,'PROTECTED_MEMBER')").run(asset,"piner/posts/"+id,checksum,now,now);x.db.prepare("UPDATE piner_post_attachments SET state='READY',media_asset_id=?,storage_etag=?,storage_version=?,version=version+1,post_version=?,last_audit_event_id=? WHERE id=?").run(asset,etag,version,p.version,p.event,id)}));
 }
 assert.equal(x.db.prepare("SELECT count(*) n FROM media_assets").get()!.n,0);x.db.close();
});

void test("namespace cannot be claimed or repurposed, terminal reservation cannot acquire a canonical asset",()=>{
 const x=setup(),id=x.reserve(),asset=x.confirm(id);
 for(const fragment of ["object_key='other/key'","bucket='other-bucket'","delivery_class='PUBLIC'","checksum_sha256='b'","mime_type='image/jpeg'"]){
  assert.throws(()=>x.db.prepare("UPDATE media_assets SET "+fragment+" WHERE id=?").run(asset));
 }
 const orphan=x.reserve();x.revoke(orphan);
 assert.throws(()=>x.db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2','private-bucket',?,'image/png',10,?,'ready',?,?,'PROTECTED_MEMBER')").run(createCanonicalId(),"piner/posts/"+orphan,checksum,now,now));
 x.db.prepare("UPDATE media_assets SET status='archived',archived_at=? WHERE id=?").run(now,asset);
 assert.throws(()=>x.db.prepare("UPDATE media_assets SET status='ready',archived_at=NULL WHERE id=?").run(asset));
 x.db.close();
});
