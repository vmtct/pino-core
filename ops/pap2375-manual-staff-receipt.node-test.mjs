// PAP-2375 · WFM-STAFF. Isolated SQLite migration validation; no remote database.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
const draft=readFileSync(new URL("../migrations/0204_workforce_manual_staff_creation_receipts.sql",import.meta.url),"utf8");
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

// PAP-2375: full canonical predecessor chain with populated Staff/Person/Access graph.
// Verify that 0204 only adds its receipt schema and leaves existing rows byte-equivalent.
test("MIG-0204 populated canonical 0203 upgrade preserves existing identity and Access state",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    const migrations=new URL("../migrations/",import.meta.url);
    const names=readdirSync(migrations).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort();
    for(const name of names.filter(n=>n.slice(0,4)<="0203")) db.exec(readFileSync(new URL(name,migrations),"utf8"));
    db.exec("PRAGMA foreign_keys=ON");
    const actor=id(1),center=id(2),staff=id(3),person=id(4),membershipId=id(5),user=id(6),role=id(7),assignment=id(8);
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(actor,at,at);
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").run(center,"synthetic-upgrade","Synthetic Center",at,at);
    db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)").run(staff,"Synthetic Existing Staff","existing@example.invalid",at,at);
    db.prepare("INSERT INTO persons(id,full_name,mobile,created_at,updated_at) VALUES(?,?,?,?,?)").run(person,"Synthetic Existing Staff","+84912345678",at,at);
    db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)").run(staff,person,at);
    db.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT',?,?,?,?,?)").run(membershipId,staff,center,"synthetic-existing",at,actor,at,actor);
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").run(user,staff,at,at);
    db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)").run(role,"synthetic-role","Synthetic Role",at,at);
    db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at,created_by_user_id) VALUES(?,?,?,'CENTER',?,?,'active',?,?)").run(assignment,user,role,center,at,at,actor);
    const tables=["centers","workforce_staff_members","persons","person_staff_member_links","workforce_staff_center_memberships","access_users","access_roles","access_role_assignments","access_staff_password_credentials","audit_events"];
    const snapshot=()=>tables.map(t=>db.prepare("SELECT * FROM "+t+" ORDER BY 1").all());
    const before=snapshot();
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    db.exec(draft);
    assert.deepEqual(snapshot(),before);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.equal(db.prepare("SELECT count(*) n FROM workforce_manual_staff_creation_receipts").get().n,0);
    assert.throws(()=>insert(db,[id(9),actor,center,key,fingerprint,"PROFILE_SHA256_V1",staff,person,membershipId,null,null,at]),/IDENTITY_MISMATCH/);
    assert.deepEqual(snapshot(),before);
  }finally{db.close();}
});
