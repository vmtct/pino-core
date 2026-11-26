// PAP-2392 · synthetic SQLite migration delta, no live data.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
const sql=readFileSync(new URL("../migrations/0203_workforce_staff_center_memberships.sql",import.meta.url),"utf8");
const delta=readFileSync(new URL("./pap2392-inactive-staff-affiliation-draft.sql",import.meta.url),"utf8");
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const t="2026-11-26T00:00:00.000Z";
function insert(db,n,s="inactive",c="a",source="HO_MANUAL_CREATE",replace=false){
  db.prepare("INSERT "+(replace?"OR REPLACE ":"")+"INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE',?,?,?,?,?,?)").run(id(n),s,c,source,"r"+n,t,"actor",t,"actor");
}
function scenario(name,fn){test(name,()=>{const db=new DatabaseSync(":memory:");try{
db.exec("PRAGMA foreign_keys=ON; CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT CHECK(status IN ('active','inactive'))); CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY); INSERT INTO workforce_staff_members VALUES('active','active'),('inactive','inactive'); INSERT INTO centers VALUES('a','active'),('b','active'),('closed','inactive'); INSERT INTO access_users VALUES('actor');");
db.exec(sql);fn(db);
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
scenario("populated upgrade changes only insert guard, no existing rows",db=>{
insert(db,1,"active","a");const tables=["workforce_staff_members","centers","access_users","workforce_staff_center_memberships"];
const snapshot=()=>JSON.stringify(tables.map(x=>db.prepare("SELECT * FROM "+x).all()));
const prior=snapshot();const other=()=>JSON.stringify(db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name<>'workforce_staff_center_membership_insert_guard' ORDER BY name").all());
const guards=other();db.exec(delta);assert.equal(snapshot(),prior);assert.equal(other(),guards);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});
