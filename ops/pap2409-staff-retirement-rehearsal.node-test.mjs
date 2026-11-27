import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const dir=new URL("../migrations/",import.meta.url);
const draft=readFileSync(new URL("../migrations/0213_staff_foundation_retirement.sql",import.meta.url),"utf8");
const at="2026-11-27T00:00:00.000Z";
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
function fixture(){
  const db=new DatabaseSync(":memory:");
  for(const name of readdirSync(dir).filter(n=>/^\d{4}_.+\.sql$/.test(n)&&n<"0213_").sort())db.exec(readFileSync(new URL(name,dir),"utf8"));
  db.exec("PRAGMA foreign_keys=ON");
  return db;
}
function role(db,n,key,type="custom",label=key){
  db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)").run(id(n),key,label,type,at,at);
}
function apply(db){
  db.exec("BEGIN");
  try{db.exec(draft);db.exec("COMMIT");}
  catch(error){db.exec("ROLLBACK");throw error;}
}
function snap(db){
  return ["access_roles","access_role_permissions","access_role_assignments","access_users","access_bootstrap_state","audit_events"].map(t=>db.prepare("SELECT * FROM "+t+" ORDER BY 1").all());
}
function triggers(db){return db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").all();}
function scenario(name,fn){test(name,()=>{const db=fixture();try{fn(db);}finally{db.close();}});}

scenario("retirement on fresh predecessor seeds nothing and enables ordinary custom identity",db=>{
  const before=snap(db);apply(db);assert.deepEqual(snap(db),before);
  role(db,1,"staff","custom","Staff");
  assert.throws(()=>role(db,2,"staff"),/UNIQUE/);
  assert.throws(()=>role(db,2," Staff "),/STAFF_CUSTOM_IDENTITY_REQUIRED/);
  assert.throws(()=>db.exec("UPDATE access_roles SET role_type='system' WHERE role_key='staff'"),/STAFF_CUSTOM_IDENTITY_REQUIRED/);
  db.exec("UPDATE access_roles SET display_name='Staff revised',description='Test' WHERE role_key='staff'");
  assert.equal(db.prepare("SELECT display_name FROM access_roles WHERE role_key='staff'").get().display_name,"Staff revised");
  assert.equal(db.prepare("SELECT count(*) n FROM access_role_permissions").get().n,0);
  assert.equal(db.prepare("SELECT count(*) n FROM access_role_assignments").get().n,0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});

scenario("unexpected legacy Staff foundation aborts without row or schema changes",db=>{
  role(db,1,"staff","system","Staff");
  const before=snap(db),schema=triggers(db);
  assert.throws(()=>apply(db),/CHECK/);
  assert.deepEqual(snap(db),before);
  assert.deepEqual(triggers(db),schema);
});

scenario("representative unrelated roles and Founder guards remain unchanged",db=>{
  role(db,5,"founder","system","Founder");
  role(db,6,"manager","custom","Manager");
  const before=snap(db),unrelated=triggers(db).filter(r=>!r.name.startsWith("access_staff_foundation_"));
  apply(db);
  assert.deepEqual(snap(db),before);
  assert.deepEqual(triggers(db).filter(r=>!r.name.startsWith("access_staff_custom_identity_")),unrelated);
  assert.throws(()=>db.exec("UPDATE access_roles SET status='archived' WHERE role_key='founder'"),/founder role is protected/);
  assert.throws(()=>db.exec("DELETE FROM access_roles WHERE role_key='founder'"),/founder role is protected/);
  assert.throws(()=>role(db,1,"staff","system","Staff"),/STAFF_CUSTOM_IDENTITY_REQUIRED/);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});
