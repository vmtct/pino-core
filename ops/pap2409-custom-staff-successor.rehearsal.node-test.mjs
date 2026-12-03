/** PAP-2409 / PAP-2512: SQL-ready design rehearsal only. No migration ordinal or live database. */
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync,readdirSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";

const migrations=new URL("../migrations/",import.meta.url);
const at="2026-12-02T00:00:00.000Z";
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
import {historical,successor} from "./pap2409-custom-staff-successor.rehearsal.mjs";
function fixture(){
 const db=new DatabaseSync(":memory:");
 for(const name of readdirSync(migrations).filter(n=>/^\d{4}_.+\.sql$/.test(n)&&n.slice(0,4)<="0219").sort())db.exec(readFileSync(new URL(name,migrations),"utf8"));
 db.exec("PRAGMA foreign_keys=ON");
 return db;
}
function apply(db){db.exec("BEGIN");try{db.exec(successor);db.exec("COMMIT");}catch(e){db.exec("ROLLBACK");throw e;}}
function role(db,n,key,type="custom",label=key){db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)").run(id(n),key,label,type,at,at);}
function count(db,t){return db.prepare("SELECT count(*) n FROM "+t).get().n;}
function triggers(db){return db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'access_%' ORDER BY name").all();}
function setup(db){
 db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(id(20),at,at);
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'synthetic-center','Synthetic Center','Asia/Ho_Chi_Minh','active',?,?)").run(id(21),at,at);
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'inactive-center','Inactive Center','Asia/Ho_Chi_Minh','inactive',?,?)").run(id(22),at,at);
}
function assign(db,n,scope,center){db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,?,?,?,'active',?)").run(id(n),id(20),id(1),scope,center,at,at);}
function scenario(name,fn){test(name,()=>{const db=fixture();try{fn(db)}finally{db.close()}});}
scenario("PAP-2512 successor preserves unrelated triggers and existing rows; no seeded roles/grants/assignments",db=>{
 role(db,5,"other");role(db,6,"founder","system","Founder");
 const before=triggers(db).filter(x=>!historical.includes(x.name));
 const rows=db.prepare("SELECT * FROM access_roles ORDER BY id").all();
 const counts=["access_roles","access_role_permissions","access_role_assignments","audit_events"].map(t=>count(db,t));
 apply(db);
 assert.deepEqual(triggers(db).filter(x=>!x.name.startsWith("access_staff_custom_")),before);
 assert.deepEqual(db.prepare("SELECT * FROM access_roles ORDER BY id").all(),rows);
 assert.deepEqual(["access_roles","access_role_permissions","access_role_assignments","audit_events"].map(t=>count(db,t)),counts);
 assert.throws(()=>db.exec("UPDATE access_roles SET status='archived' WHERE role_key='founder'"),/founder role is protected/i);
 assert.throws(()=>db.exec("DELETE FROM access_roles WHERE role_key='founder'"),/founder role is protected/i);
});
scenario("PAP-2512 unexpected protected Staff aborts atomically without changing existing guard or rows",db=>{
 role(db,1,"staff","system","Staff");
 const before=triggers(db),rows=db.prepare("SELECT * FROM access_roles").all();
 assert.throws(()=>apply(db),/CHECK constraint/i);
 assert.deepEqual(triggers(db),before);
 assert.deepEqual(db.prepare("SELECT * FROM access_roles").all(),rows);
 assert.throws(()=>db.exec("DELETE FROM access_roles WHERE role_key='staff'"),/STAFF_FOUNDATION_IMMUTABLE/);
});
scenario("PAP-2512 only canonical custom Staff identity, empty grants and no automatic assignments",db=>{
 apply(db);
 assert.throws(()=>role(db,1,"staff","system","Staff"),/STAFF_CUSTOM_IDENTITY/);
 assert.throws(()=>role(db,1," Staff "),/STAFF_CUSTOM_IDENTITY/);
 role(db,1,"staff","custom","Staff");
 assert.equal(db.prepare("SELECT role_type FROM access_roles WHERE id=?").get(id(1)).role_type,"custom");
 assert.equal(count(db,"access_role_permissions"),0);assert.equal(count(db,"access_role_assignments"),0);
 assert.throws(()=>role(db,2,"staff"),/STAFF_CUSTOM_IDENTITY/);
 assert.throws(()=>db.exec("INSERT OR REPLACE INTO access_roles SELECT * FROM access_roles WHERE role_key='staff'"),/STAFF_CUSTOM_IDENTITY/);
 assert.throws(()=>db.prepare("INSERT OR REPLACE INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id(1),"other","Other","custom","active",at,at),/STAFF_CUSTOM_IDENTITY/);
});
scenario("PAP-2512 ordinary custom metadata and archive; no key/type rewrite, physical delete or resurrection",db=>{
 apply(db);role(db,1,"staff","custom","Staff");role(db,5,"other");
 db.exec("UPDATE access_roles SET display_name='Custom Staff' WHERE role_key='staff'");
 assert.equal(db.prepare("SELECT display_name FROM access_roles WHERE id=?").get(id(1)).display_name,"Custom Staff");
 for(const sql of ["UPDATE access_roles SET role_key='other-staff' WHERE role_key='staff'","UPDATE access_roles SET role_type='system' WHERE role_key='staff'","UPDATE access_roles SET role_key='staff' WHERE role_key='other'"])assert.throws(()=>db.exec(sql),/STAFF_CUSTOM_IDENTITY/);
 assert.throws(()=>db.exec("DELETE FROM access_roles WHERE role_key='staff'"),/STAFF_CUSTOM_ARCHIVE_ONLY/);
 db.prepare("UPDATE access_roles SET status='archived',archived_at=? WHERE role_key='staff'").run(at);
 assert.throws(()=>db.exec("UPDATE access_roles SET status='active',archived_at=NULL WHERE role_key='staff'"),/STAFF_CUSTOM_IDENTITY/);
});
scenario("PAP-2512 existing Center-only assignment boundary and assigned-role archive protection remain",db=>{
 apply(db);setup(db);role(db,1,"staff","custom","Staff");
 assert.throws(()=>assign(db,30,"GLOBAL",null),/STAFF_CUSTOM_CENTER_SCOPE/);
 assert.throws(()=>assign(db,30,"CENTER",id(22)),/STAFF_CUSTOM_CENTER_SCOPE/);
 assert.throws(()=>assign(db,30,"CENTER",id(29)),/STAFF_CUSTOM_CENTER_SCOPE/);
 assign(db,30,"CENTER",id(21));
 assert.equal(count(db,"access_role_assignments"),1);
 assert.throws(()=>db.prepare("UPDATE access_roles SET status='archived',archived_at=? WHERE role_key='staff'").run(at),/STAFF_CUSTOM_IDENTITY/);
 assert.throws(()=>db.prepare("UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL WHERE id=?").run(id(30)),/STAFF_FOUNDATION_CENTER_SCOPE/);
 db.prepare("UPDATE access_role_assignments SET status='removed',removed_at=? WHERE id=?").run(at,id(30));
 assert.throws(()=>db.prepare("UPDATE access_role_assignments SET status='active',removed_at=NULL WHERE id=?").run(id(30)),/STAFF_FOUNDATION_CENTER_SCOPE/);
});
scenario("PAP-2512 unrelated custom role and role guards remain unchanged",db=>{
 apply(db);role(db,5,"other","custom","Other");
 db.exec("UPDATE access_roles SET display_name='Edited' WHERE role_key='other'");
 assert.equal(db.prepare("SELECT display_name FROM access_roles WHERE id=?").get(id(5)).display_name,"Edited");
 assert.equal(count(db,"access_role_permissions"),0);
 assert.equal(count(db,"access_role_assignments"),0);
});
