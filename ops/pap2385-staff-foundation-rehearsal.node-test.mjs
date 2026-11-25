import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
const candidate=readFileSync(new URL("../migrations/0207_staff_foundation_role.sql",import.meta.url),"utf8");
const at="2026-11-25T00:00:00.000Z";
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const migrations=new URL("../migrations/",import.meta.url);
function fixture(){
 const db=new DatabaseSync(":memory:");
 for(const name of readdirSync(migrations).filter(n=>/^\d{4}_.+\.sql$/.test(n)&&n.slice(0,4)<="0206").sort())db.exec(readFileSync(new URL(name,migrations),"utf8"));
 db.exec("PRAGMA foreign_keys=ON");
 return db;
}
function apply(db){db.exec("BEGIN");try{db.exec(candidate);db.exec("COMMIT");}catch(error){db.exec("ROLLBACK");throw error;}}
function role(db,n,key,type="custom",label=key){db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)").run(id(n),key,label,type,at,at);}
function permission(db,n,key,surface="TOS"){db.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,'staff',?,?,'read',?,'[\"CENTER\"]','SELF_STAFF_ONLY',?,?)").run(id(n),key,key,key,surface,at,at);}
function grant(db,n){db.prepare("INSERT INTO access_role_permissions VALUES(?,?,?)").run(id(1),id(n),at);}
function assign(db,n,scope,center){db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,?,?,?,'active',?)").run(id(n),id(20),id(1),scope,center,at,at);}
function setup(db){
 db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(id(20),at,at);
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'synthetic-center','Synthetic Center','Asia/Ho_Chi_Minh','active',?,?)").run(id(21),at,at);
 permission(db,2,"staff.profile.view_self");permission(db,3,"staff.schedule.view_self");permission(db,4,"staff.profile.update_self");
}
function scenario(name,fn){test(name,()=>{const db=fixture();try{fn(db);}finally{db.close();}});}
scenario("fresh predecessor can migrate with no permissions, roles or assignments seeded",db=>{
 apply(db);for(const t of ["access_roles","access_role_permissions","access_role_assignments"])assert.equal(db.prepare("SELECT count(*) n FROM "+t).get().n,0);
 setup(db);role(db,1,"staff","system","Staff");grant(db,2);grant(db,3);assert.equal(db.prepare("SELECT count(*) n FROM access_role_assignments").get().n,0);
});
scenario("preexisting normalized custom collision aborts without converting any row",db=>{
 role(db,1,"Staff");assert.throws(()=>apply(db),/CHECK/);assert.equal(db.prepare("SELECT role_type FROM access_roles WHERE id=?").get(id(1)).role_type,"custom");
 assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='access_staff_foundation_role_insert'").get().n,0);
});
scenario("reserved key, nondeletion and no replace or rename",db=>{
 apply(db);setup(db);assert.throws(()=>role(db,1,"staff"),/STAFF_FOUNDATION_RESERVED/);assert.throws(()=>role(db,1," Staff "),/STAFF_FOUNDATION_RESERVED/);
 role(db,1,"staff","system","Staff");assert.throws(()=>role(db,5,"staff","system","Staff"),/STAFF_FOUNDATION_RESERVED/);
 assert.throws(()=>db.exec("DELETE FROM access_roles WHERE role_key='staff'"),/STAFF_FOUNDATION_IMMUTABLE/);
 assert.throws(()=>db.exec("UPDATE access_roles SET status='archived' WHERE role_key='staff'"),/STAFF_FOUNDATION_IMMUTABLE/);
 assert.throws(()=>db.exec("INSERT OR REPLACE INTO access_roles SELECT * FROM access_roles WHERE role_key='staff'"),/STAFF_FOUNDATION_RESERVED/);
 assert.throws(()=>db.prepare("INSERT OR REPLACE INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id(1),"replacement","Replacement","custom","active",at,at),/STAFF_FOUNDATION_RESERVED/);
 role(db,5,"other");assert.throws(()=>db.exec("UPDATE access_roles SET role_key='staff' WHERE role_key='other'"),/STAFF_FOUNDATION_IMMUTABLE/);
 db.exec("UPDATE access_roles SET display_name='Other' WHERE role_key='other'");assert.equal(db.prepare("SELECT display_name FROM access_roles WHERE role_key='other'").get().display_name,"Other");
});
scenario("exact two permissions; incomplete composition and non-Center scope denied",db=>{
 apply(db);setup(db);role(db,1,"staff","system","Staff");grant(db,2);
 assert.throws(()=>assign(db,10,"CENTER",id(21)),/STAFF_FOUNDATION_CENTER_SCOPE/);
 assert.throws(()=>grant(db,4),/STAFF_FOUNDATION_GRANTS/);grant(db,3);
 assert.throws(()=>grant(db,3),/STAFF_FOUNDATION_GRANTS/);
 assert.throws(()=>db.exec("DELETE FROM access_role_permissions"),/STAFF_FOUNDATION_GRANTS/);
 assert.throws(()=>db.exec("UPDATE access_role_permissions SET granted_at='changed'"),/STAFF_FOUNDATION_GRANTS/);
 for(const scope of ["GLOBAL","PATH","RUNNING_CLASS"])assert.throws(()=>assign(db,10,scope,scope==="GLOBAL"?null:id(21)),/STAFF_FOUNDATION_CENTER_SCOPE/);
 assert.throws(()=>assign(db,10,"CENTER",id(99)),/STAFF_FOUNDATION_CENTER_SCOPE/);
 assign(db,10,"CENTER",id(21));assert.throws(()=>db.exec("UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL"),/STAFF_FOUNDATION_CENTER_SCOPE/);
 db.exec("UPDATE access_role_assignments SET status='removed'");assert.equal(db.prepare("SELECT status FROM access_role_assignments").get().status,"removed");
 assert.throws(()=>db.exec("UPDATE access_role_assignments SET status='active' WHERE status='removed'"),/STAFF_FOUNDATION_CENTER_SCOPE/);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});
scenario("populated unrelated roles and grants preserved byte-for-byte",db=>{
 setup(db);role(db,5,"other");db.prepare("INSERT INTO access_role_permissions VALUES(?,?,?)").run(id(5),id(4),at);
 const snapshot=()=>["access_roles","access_role_permissions","access_users","centers","access_permissions","access_role_assignments"].map(t=>db.prepare("SELECT * FROM "+t+" ORDER BY 1").all());
 const before=snapshot();apply(db);assert.deepEqual(snapshot(),before);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});
