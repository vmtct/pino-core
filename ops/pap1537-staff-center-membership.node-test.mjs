// PAP-1537 · Staff-Center membership: synthetic SQLite only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const sql=readFileSync(new URL("../migrations/0203_workforce_staff_center_memberships.sql",import.meta.url),"utf8");
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const t="2026-11-24T10:00:00.000Z", e="2026-11-24T11:00:00.000Z";
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_users(id TEXT PRIMARY KEY); INSERT INTO workforce_staff_members VALUES('s','active'),('inactive','inactive'); INSERT INTO centers VALUES('a','active'),('b','active'),('closed','inactive'); INSERT INTO access_users VALUES('actor');");
  db.exec(sql);
  return db;
}
function insert(db,n,s="s",c="a",ref="r"+n,actor="actor",replace=false){
  return db.prepare("INSERT "+(replace?"OR REPLACE ":"")+"INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','HO_MANUAL_CREATE',?,?,?,?,?)").run(id(n),s,c,ref,t,actor,t,actor);
}
function end(db,n,version=1){
  return db.prepare("UPDATE workforce_staff_center_memberships SET status='ENDED',version=version+1,ended_at=?,ended_by_user_id='actor',updated_at=?,updated_by_user_id='actor' WHERE id=? AND version=?").run(e,e,id(n),version);
}
function scenario(name,fn){test(name,()=>{const db=fixture();try{fn(db);}finally{db.close();}});}
scenario("membership is independent of a staff login and supports multiple centers",db=>{insert(db,1);insert(db,2,"s","b");assert.equal(db.prepare("SELECT count(*) n FROM workforce_staff_center_memberships").get().n,2);assert.equal(db.prepare("SELECT count(*) n FROM access_users").get().n,1);});
scenario("duplicate active pair and INSERT OR REPLACE are rejected",db=>{insert(db,1);assert.throws(()=>insert(db,2),/DUPLICATE/);assert.throws(()=>insert(db,3,"s","a","r3","actor",true),/DUPLICATE/);assert.equal(db.prepare("SELECT id FROM workforce_staff_center_memberships").get().id,id(1));});
scenario("inactive or unknown Center and Staff fail at commit",db=>{for(const [s,c] of [["s","closed"],["inactive","a"],["s","missing"],["missing","a"]])assert.throws(()=>insert(db,1,s,c),/INACTIVE_PARTY/);});
scenario("unknown actor fails foreign key",db=>assert.throws(()=>insert(db,1,"s","a","r1","missing"),/FOREIGN KEY/));
scenario("membership identity and provenance are immutable",db=>{insert(db,1);for(const update of ["center_id='b'","source_reference='other'","source='AUTHORIZED_ASSIGNMENT'","created_at='2026-01-01'"])assert.throws(()=>db.exec("UPDATE workforce_staff_center_memberships SET "+update),/IMMUTABLE/);});
scenario("end transition uses CAS and preserves terminal history",db=>{insert(db,1);assert.equal(end(db,1).changes,1);assert.equal(end(db,1).changes,0);assert.throws(()=>db.exec("UPDATE workforce_staff_center_memberships SET status='ACTIVE',ended_at=NULL,ended_by_user_id=NULL,version=3"),/END_ONLY/);assert.equal(db.prepare("SELECT status FROM workforce_staff_center_memberships").get().status,"ENDED");});
scenario("reassignment adds a new episode, not an overwrite",db=>{insert(db,1);end(db,1);assert.throws(()=>insert(db,2,"s","a","r1"),/DUPLICATE/);assert.throws(()=>insert(db,1,"s","b","r2","actor",true),/DUPLICATE/);insert(db,3);assert.equal(db.prepare("SELECT count(*) n FROM workforce_staff_center_memberships WHERE center_id='a'").get().n,2);});
scenario("no hard delete and canonical foreign keys are intact",db=>{insert(db,1);end(db,1);assert.throws(()=>db.exec("DELETE FROM workforce_staff_center_memberships"),/NO_DELETE/);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);});
scenario("initial version must be 1 and end requires audit provenance",db=>{insert(db,1);assert.throws(()=>db.exec("UPDATE workforce_staff_center_memberships SET status='ENDED',version=2"),/CHECK/);assert.throws(()=>db.exec("UPDATE workforce_staff_center_memberships SET status='ENDED',version=9,ended_at='2026-11-24T11:00:00.000Z',updated_at='2026-11-24T11:00:00.000Z',ended_by_user_id='actor'"),/END_ONLY/);});

test("populated canonical parent upgrade leaves Staff, Center and Access records unchanged",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    for(const file of ["0008_center_identity.sql","0009_tos_access_control.sql","0010_workforce_identity_foundation.sql"]){
      db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
    }
    db.prepare("INSERT INTO centers VALUES(?,?,?,?,?,?,?)").run(id(1),"synthetic","Synthetic Center","Asia/Ho_Chi_Minh","active",t,t);
    db.prepare("INSERT INTO workforce_staff_members VALUES(?,?,?,?,?)").run(id(2),"Synthetic Staff","active",t,t);
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,?,?,?)").run(id(3),"active",t,t);
    const tables=["centers","workforce_staff_members","access_users","access_role_assignments","access_user_external_identities"];
    const snapshot=()=>JSON.stringify(tables.map(table=>db.prepare("SELECT * FROM "+table).all()));
    const before=snapshot();
    db.exec(sql);
    assert.equal(snapshot(),before);
    insert(db,4,id(2),id(1),"fixture",id(3));
    assert.equal(snapshot(),before);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.equal(db.prepare("SELECT count(*) n FROM workforce_staff_center_memberships").get().n,1);
  } finally {db.close();}
});
