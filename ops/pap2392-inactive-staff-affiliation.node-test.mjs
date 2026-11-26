// PAP-2392 · synthetic SQLite migration delta, no live data.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
const sql=readFileSync(new URL("../migrations/0203_workforce_staff_center_memberships.sql",import.meta.url),"utf8");
const receiptSql=readFileSync(new URL("../migrations/0204_workforce_manual_staff_creation_receipts.sql",import.meta.url),"utf8");
const delta=readFileSync(new URL("../migrations/0210_inactive_manual_staff_affiliation.sql",import.meta.url),"utf8");
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const t="2026-11-26T00:00:00.000Z";
function insert(db,n,s="inactive",c="a",source="HO_MANUAL_CREATE",replace=false){
  db.prepare("INSERT "+(replace?"OR REPLACE ":"")+"INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE',?,?,?,?,?,?)").run(id(n),s,c,source,"r"+n,t,"actor",t,"actor");
}
function scenario(name,fn){test(name,()=>{const db=new DatabaseSync(":memory:");try{
db.exec("PRAGMA foreign_keys=ON; CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT CHECK(status IN ('active','inactive'))); CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT); CREATE TABLE persons(id TEXT PRIMARY KEY); CREATE TABLE person_staff_member_links(staff_member_id TEXT PRIMARY KEY,person_id TEXT UNIQUE); CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,status TEXT); CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT); CREATE TABLE access_staff_password_credentials(user_id TEXT PRIMARY KEY); INSERT INTO workforce_staff_members VALUES('active','active'),('inactive','inactive'); INSERT INTO centers VALUES('a','active'),('b','active'),('closed','inactive'); INSERT INTO access_users VALUES('actor',NULL,'active');");
db.exec(sql);db.exec(receiptSql);fn(db);
}finally{db.close();}});}
scenario("old guard denies inactive; delta admits manual affiliation without activating Staff or changing access",db=>{
assert.throws(()=>insert(db,1),/INACTIVE_PARTY/);db.exec(delta);insert(db,1);
assert.equal(db.prepare("SELECT status FROM workforce_staff_members WHERE id='inactive'").get().status,"inactive");
assert.equal(db.prepare("SELECT status FROM workforce_staff_center_memberships").get().status,"ACTIVE");
assert.equal(db.prepare("SELECT count(*) n FROM access_users").get().n,1);
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});
scenario("unauthorized assignment source stays active-only; unknown Staff and inactive or missing Center rejected",db=>{
db.exec(delta);
for(const [s,c,source] of [["inactive","a","AUTHORIZED_ASSIGNMENT"],["missing","a","HO_MANUAL_CREATE"],["inactive","closed","HO_MANUAL_CREATE"],["inactive","missing","HO_MANUAL_CREATE"],["active","closed","AUTHORIZED_ASSIGNMENT"]])assert.throws(()=>insert(db,1,s,c,source),/INACTIVE_PARTY/);
insert(db,2,"active","a","AUTHORIZED_ASSIGNMENT");insert(db,3,"active","b");
});
scenario("duplicate, immutable, end-only and no-delete guards retained",db=>{
db.exec(delta);insert(db,1);
assert.throws(()=>insert(db,2),/DUPLICATE/);assert.throws(()=>insert(db,3,"inactive","a","HO_MANUAL_CREATE",true),/DUPLICATE/);
assert.throws(()=>db.exec("UPDATE workforce_staff_center_memberships SET center_id='b'"),/IMMUTABLE/);
assert.throws(()=>db.exec("DELETE FROM workforce_staff_center_memberships"),/NO_DELETE/);
db.prepare("UPDATE workforce_staff_center_memberships SET status='ENDED',version=2,ended_at=?,updated_at=?,ended_by_user_id='actor'").run(t,t);
assert.throws(()=>db.exec("UPDATE workforce_staff_center_memberships SET status='ACTIVE',version=3,ended_at=NULL,ended_by_user_id=NULL"),/END_ONLY/);
});
scenario("populated upgrade preserves existing rows and unaffected triggers",db=>{
insert(db,1,"active","a");const tables=["workforce_staff_members","centers","access_users","workforce_staff_center_memberships"];
const snapshot=()=>JSON.stringify(tables.map(x=>db.prepare("SELECT * FROM "+x).all()));
const prior=snapshot();const other=()=>JSON.stringify(db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name NOT IN ('workforce_staff_center_membership_insert_guard','workforce_manual_staff_receipt_inactive_guard') ORDER BY name").all());
const guards=other();db.exec(delta);assert.equal(snapshot(),prior);assert.equal(other(),guards);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});


function receiptFixture(db,n,staff){
  const person="p"+n,receipt=id(n),membership=id(100+n);
  db.prepare("INSERT INTO persons VALUES(?)").run(person);
  db.prepare("INSERT INTO person_staff_member_links VALUES(?,?)").run(staff,person);
  db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,'a','ACTIVE','HO_MANUAL_CREATE',?,?,'actor',?,'actor')").run(membership,staff,receipt,t,t);
  return [receipt,"actor","a",String(n).repeat(64),"b".repeat(64),"PROFILE_SHA256_V1",staff,person,membership,null,null,t];
}
const receiptInsert="INSERT INTO workforce_manual_staff_creation_receipts(id,actor_user_id,center_id,key_hash,request_fingerprint,fingerprint_scheme,staff_member_id,person_id,membership_id,access_user_id,assignment_id,committed_at";
scenario("legacy immutable receipt remains unknown initial status; new inactive receipt is immutable and replayable after activation",db=>{
  const old=receiptFixture(db,1,"active");db.prepare(receiptInsert+") VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(...old);
  const historical=db.prepare("SELECT * FROM workforce_manual_staff_creation_receipts").get();
  db.exec(delta);
  assert.deepEqual({...db.prepare("SELECT * FROM workforce_manual_staff_creation_receipts").get()},{...historical,initial_staff_status:null});
  const row=receiptFixture(db,2,"inactive");
  assert.throws(()=>db.prepare(receiptInsert+") VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(...row),/INACTIVE_RECORD_ONLY/);
  const stmt=db.prepare(receiptInsert+",initial_staff_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)");
  assert.throws(()=>stmt.run(...row,"active"),/INACTIVE_RECORD_ONLY|CHECK/);
  stmt.run(...row,"inactive");
  db.exec("UPDATE workforce_staff_members SET status='active' WHERE id='inactive'");
  assert.equal(db.prepare("SELECT initial_staff_status FROM workforce_manual_staff_creation_receipts WHERE id=?").get(id(2)).initial_staff_status,"inactive");
  assert.throws(()=>db.exec("UPDATE workforce_manual_staff_creation_receipts SET initial_staff_status=NULL"),/IMMUTABLE/);
  assert.throws(()=>db.exec("DELETE FROM workforce_manual_staff_creation_receipts"),/IMMUTABLE/);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});
scenario("new receipt rejects active Staff and old account scheme",db=>{
  db.exec(delta);const active=receiptFixture(db,1,"active"),inactive=receiptFixture(db,2,"inactive");
  const stmt=db.prepare(receiptInsert+",initial_staff_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)");
  assert.throws(()=>stmt.run(...active,"inactive"),/INACTIVE_RECORD_ONLY/);
  inactive[5]="LOGIN_HMAC_SHA256_V1";
  assert.throws(()=>stmt.run(...inactive,"inactive"),/INACTIVE_RECORD_ONLY/);
});