// PAP-2375 · WFM-STAFF. Isolated SQLite draft validation; no remote database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
const draft=readFileSync(new URL("../test/fixtures/pap2358/manual-staff-receipt-MIG-TBD.sql",import.meta.url),"utf8");
const membership=readFileSync(new URL("../migrations/0203_workforce_staff_center_memberships.sql",import.meta.url),"utf8");
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const at="2026-11-25T00:00:00.000Z", key="a".repeat(64), fingerprint="b".repeat(64);
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE persons(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT); CREATE TABLE person_staff_member_links(staff_member_id TEXT PRIMARY KEY,person_id TEXT UNIQUE); CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,status TEXT); CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT); CREATE TABLE access_staff_password_credentials(user_id TEXT PRIMARY KEY); INSERT INTO centers VALUES('c','active'),('other','active'); INSERT INTO access_users VALUES('actor',NULL,'active'); INSERT INTO access_roles VALUES('role','staff','active');");
  db.exec(membership); db.exec(draft);
  return db;
}
function prepare(db,n=1){
  const s="s"+n,p="p"+n,m=id(100+n),receipt=id(n);
  db.prepare("INSERT INTO workforce_staff_members VALUES(?,'active')").run(s);
  db.prepare("INSERT INTO persons VALUES(?)").run(p);
  db.prepare("INSERT INTO person_staff_member_links VALUES(?,?)").run(s,p);
  db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,'c','ACTIVE','HO_MANUAL_CREATE',?,?,'actor',?,'actor')").run(m,s,receipt,at,at);
  return [receipt,"actor","c",key,fingerprint,"PROFILE_SHA256_V1",s,p,m,null,null,at];
}
function insert(db,row,replace=false){
  return db.prepare("INSERT "+(replace?"OR REPLACE ":"")+"INTO workforce_manual_staff_creation_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(...row);
}
function scenario(name,fn){test(name,()=>{const db=fixture();try{fn(db);}finally{db.close();}});}
scenario("record-only receipt references exact affiliation and person, no account",db=>{
  insert(db,prepare(db));
  assert.equal(db.prepare("SELECT count(*) n FROM workforce_manual_staff_creation_receipts").get().n,1);
  assert.equal(db.prepare("SELECT count(*) n FROM access_users").get().n,1);
});
scenario("duplicate key and replacement fail without erasing receipt",db=>{
  const row=prepare(db); insert(db,row); assert.throws(()=>insert(db,row,true),/DUPLICATE/);
  assert.throws(()=>insert(db,prepare(db,2)),/DUPLICATE/);
  assert.equal(db.prepare("SELECT id FROM workforce_manual_staff_creation_receipts").get().id,id(1));
});
scenario("incorrect person, center, receipt source or membership fail closed",db=>{
  const row=prepare(db); for(const [i,v] of [[7,"wrong"],[2,"other"],[0,id(9)],[8,id(999)]]){const bad=[...row];bad[i]=v;assert.throws(()=>insert(db,bad),/IDENTITY_MISMATCH/);}
});
scenario("receipt is immutable",db=>{
  insert(db,prepare(db));
  assert.throws(()=>db.exec("UPDATE workforce_manual_staff_creation_receipts SET key_hash='x'"),/IMMUTABLE/);
  assert.throws(()=>db.exec("DELETE FROM workforce_manual_staff_creation_receipts"),/IMMUTABLE/);
});
scenario("failed receipt rolls back all newly created rows in caller transaction",db=>{
  db.exec("BEGIN"); const row=prepare(db); row[7]="wrong";
  assert.throws(()=>insert(db,row),/IDENTITY_MISMATCH/); db.exec("ROLLBACK");
  for(const table of ["workforce_staff_members","persons","person_staff_member_links","workforce_staff_center_memberships","workforce_manual_staff_creation_receipts"]) assert.equal(db.prepare("SELECT count(*) n FROM "+table).get().n,0);
});
scenario("account receipt requires canonical user, Center assignment, credential and matching scheme",db=>{
  const row=prepare(db); db.exec("INSERT INTO access_users VALUES('login','s1','active'); INSERT INTO access_role_assignments VALUES('a','login','role','CENTER','c','active');");
  assert.throws(()=>insert(db,row),/ACCOUNT_MISMATCH/);
  row[5]="LOGIN_HMAC_SHA256_V1";row[9]="login";row[10]="a";
  assert.throws(()=>insert(db,row),/ACCOUNT_MISMATCH/);
  db.exec("INSERT INTO access_staff_password_credentials VALUES('login');");
  db.exec("UPDATE access_role_assignments SET scope_id='other';");assert.throws(()=>insert(db,row),/ACCOUNT_MISMATCH/);
  db.exec("UPDATE access_role_assignments SET scope_id='c'; UPDATE access_roles SET role_key='founder';");assert.throws(()=>insert(db,row),/ACCOUNT_MISMATCH/);
  db.exec("UPDATE access_roles SET role_key='staff';");insert(db,row);
  assert.equal(db.prepare("SELECT access_user_id FROM workforce_manual_staff_creation_receipts").get().access_user_id,"login");
});
