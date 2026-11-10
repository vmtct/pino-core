// PAP-1815 / PAP-1751 / Epic PAP-650 PNR-TV — isolated SQLite admission for logical TV metadata only.
// No Viewer ACL, physical Device, legacy backfill, or TDD engine.
import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const migration=readFileSync(new URL("../migrations/0178_pinoria_tv_logical_visibility.sql",import.meta.url),"utf8");
const uuid=n=>"019d1100-0001-7000-8000-"+String(n).padStart(12,"0");
const A=uuid(1),B=uuid(2),C=uuid(3),user=uuid(10),user2=uuid(11),at="2026-11-10T07:00:00Z";
function db(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT NOT NULL); CREATE TABLE access_users(id TEXT PRIMARY KEY);");
 db.prepare("INSERT INTO centers VALUES(?,'active'),(?,'active'),(?,'inactive')").run(A,B,C);
 db.prepare("INSERT INTO access_users VALUES(?),(?)").run(user,user2);
 db.exec(migration);return db;
}
function create(d,{policyRef="tvp1-default",origin=null,name="TV chung",scope="CENTER",ids=[A,B]}={}){
 return d.prepare("INSERT INTO pinoria_tv_logical_visibility(policy_ref,origin_center_id,display_name,visibility_scope,assigned_center_ids_json,revision,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,?,?,1,?,?,?,?)").run(policyRef,origin,name,scope,JSON.stringify(ids),at,at,user,user);
}
function update(d,{policyRef="tvp1-default",name="TV đổi tên",scope="CENTER",ids=[B],expected=1}={}){
 return d.prepare("UPDATE pinoria_tv_logical_visibility SET display_name=?,visibility_scope=?,assigned_center_ids_json=?,revision=revision+1,updated_at=?,updated_by_user_id=? WHERE policy_ref=? AND revision=?").run(name,scope,JSON.stringify(ids),"2026-11-10T08:00:00Z",user2,policyRef,expected);
}
function visible(d,center){
 return d.prepare("SELECT policy_ref FROM pinoria_tv_logical_visibility v WHERE v.visibility_scope='DEFAULT' OR (v.visibility_scope='CENTER' AND EXISTS(SELECT 1 FROM json_each(v.assigned_center_ids_json) j WHERE j.value=?)) ORDER BY policy_ref").all(center).map(x=>x.policy_ref);
}
test("PAP-1751 additive isolated schema with no synthetic legacy backfill",()=>{
 const d=db();
 assert.deepEqual(d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'pinoria_tv_logical_visibility%' ORDER BY name").all().map(x=>x.name),
 ["pinoria_tv_logical_visibility","pinoria_tv_logical_visibility_audit"]);
 assert.equal(d.prepare("SELECT COUNT(*) AS n FROM pinoria_tv_logical_visibility").get().n,0);
 assert.ok(!/ALTER TABLE pinoria_tv_config|CREATE TABLE.*display/i.test(migration));
 d.close();
});
test("PAP-1751 same logical TV listed at two Centers; remove A only hides A",()=>{
 const d=db();create(d);
 assert.deepEqual(visible(d,A),["tvp1-default"]);
 assert.deepEqual(visible(d,B),["tvp1-default"]);
 assert.equal(update(d).changes,1);
 assert.deepEqual(visible(d,A),[]);assert.deepEqual(visible(d,B),["tvp1-default"]);
 assert.deepEqual(JSON.parse(d.prepare("SELECT assigned_center_ids_json FROM pinoria_tv_logical_visibility").get().assigned_center_ids_json),[B]);
 d.close();
});
test("PAP-1751 DEFAULT is list-visible independent of assignment; CENTER empty hides",()=>{
 const d=db();create(d,{scope:"DEFAULT",ids:[]});
 for(const center of [A,B])assert.deepEqual(visible(d,center),["tvp1-default"]);
 assert.equal(update(d,{scope:"CENTER",ids:[]}).changes,1);
 for(const center of [A,B])assert.deepEqual(visible(d,center),[]);
 d.close();
});
test("PAP-1751 inactive, unknown and duplicate assignment IDs refused at database boundary",()=>{
 const d=db();
 assert.throws(()=>create(d,{ids:[C]}),/PNR_TV_ASSIGNMENT_INVALID/);
 assert.throws(()=>create(d,{ids:[uuid(99)]}),/PNR_TV_ASSIGNMENT_INVALID/);
 assert.throws(()=>create(d,{ids:[A,A]}),/PNR_TV_ASSIGNMENT_INVALID/);
 assert.throws(()=>create(d,{ids:[A,"not-a-uuid"]}),/PNR_TV_ASSIGNMENT_INVALID/);
 assert.throws(()=>create(d,{scope:"DEFAULT",ids:[A]}),/PNR_TV_ASSIGNMENT_INVALID/);
 create(d,{ids:[A]});
 assert.throws(()=>update(d,{ids:[C]}),/PNR_TV_ASSIGNMENT_INVALID/);
 assert.throws(()=>update(d,{ids:[A,A]}),/PNR_TV_ASSIGNMENT_INVALID/);
 d.close();
});
test("PAP-1751 policy identity source immutable and cannot spoof another Center",()=>{
 const d=db();const src="tvp1-center-"+A;
 create(d,{policyRef:src,origin:A,ids:[A,B]});
 assert.deepEqual(visible(d,B),[src]);
 assert.throws(()=>create(d,{policyRef:"tvp1-center-"+A,origin:B}),/CHECK constraint/);
 assert.throws(()=>create(d,{policyRef:"tvp1-center-"+C,origin:C}),/PNR_TV_ORIGIN_CENTER_INVALID/);
 assert.throws(()=>d.prepare("UPDATE pinoria_tv_logical_visibility SET policy_ref=?,revision=2").run("tvp1-center-"+B),/IDENTITY_IMMUTABLE/);
 assert.throws(()=>d.prepare("DELETE FROM pinoria_tv_logical_visibility").run(),/DELETE_FORBIDDEN/);
 d.close();
});
test("PAP-1751 atomic CAS and audit append-only; stale revision creates no side effects",()=>{
 const d=db();create(d);
 assert.equal(update(d,{expected:2}).changes,0);
 assert.equal(d.prepare("SELECT count(*) AS n FROM pinoria_tv_logical_visibility_audit").get().n,1);
 assert.equal(update(d).changes,1);
 assert.equal(update(d,{expected:1}).changes,0);
 const events=d.prepare("SELECT event_kind,resulting_revision,actor_user_id,previous_json,next_json FROM pinoria_tv_logical_visibility_audit ORDER BY event_id").all();
 assert.deepEqual(events.map(x=>[x.event_kind,x.resulting_revision,x.actor_user_id]),[["CREATED",1,user],["UPDATED",2,user2]]);
 assert.equal(JSON.parse(events[1].previous_json).name,"TV chung");
 assert.equal(JSON.parse(events[1].next_json).name,"TV đổi tên");
 assert.throws(()=>d.exec("DELETE FROM pinoria_tv_logical_visibility_audit"),/AUDIT_DELETE_FORBIDDEN/);
 assert.throws(()=>d.prepare("UPDATE pinoria_tv_logical_visibility_audit SET event_kind='CREATED'").run(),/AUDIT_IMMUTABLE/);
 assert.throws(()=>d.prepare("UPDATE pinoria_tv_logical_visibility SET display_name='rogue'").run(),/REVISION_INVALID/);
 d.close();
});
test("PAP-1751 data boundary cannot forge actor audit, name, or noncanonical Policy",()=>{
 const d=db();
 assert.throws(()=>create(d,{name:" "}),/CHECK constraint/);
 assert.throws(()=>create(d,{name:" x"}),/CHECK constraint/);
 assert.throws(()=>create(d,{policyRef:"tvp1-center-"+A,origin:null}),/CHECK constraint/);
 assert.throws(()=>d.prepare("INSERT INTO pinoria_tv_logical_visibility VALUES(?,?,?,?,?,?,?,?,?,?)").run("tvp1-default",null,"Valid","CENTER","[]",1,at,at,uuid(99),user),/FOREIGN KEY/);
 create(d);
 assert.throws(()=>d.prepare("UPDATE pinoria_tv_logical_visibility SET created_by_user_id=?,revision=2").run(user2),/IDENTITY_IMMUTABLE/);
 d.close();
});
