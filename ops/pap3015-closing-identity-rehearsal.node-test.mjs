import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {closingIdentityDelta,rehearseClosingIdentityAdmission} from "./pap3015-closing-identity-rehearsal.ts";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry.ts";
const targets=["delivery.class_closing.view_self","delivery.class_closing.confirm_self","delivery.class_closing.view","delivery.class_closing.review"],sha="a".repeat(40);
function fixture(fault=""){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE access_permissions(id TEXT PRIMARY KEY NOT NULL,permission_key TEXT UNIQUE NOT NULL,domain TEXT,display_label TEXT,description TEXT,access_kind TEXT,surface_applicability TEXT,allowed_scopes_json TEXT,contextual_policy TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_bootstrap_state(bootstrap_key TEXT PRIMARY KEY,founder_role_id TEXT,founder_user_id TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT,granted_at TEXT);
 CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,role_id TEXT,user_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE access_permission_registry_revisions(registry_revision TEXT PRIMARY KEY,source_definition_count INTEGER,previous_persisted_count INTEGER,new_persisted_count INTEGER,added_keys_json TEXT,reconciled_at TEXT,reconciled_request_id TEXT UNIQUE);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);
 INSERT INTO access_permissions(id,permission_key) VALUES ('old','legacy.tombstone');
 INSERT INTO access_roles VALUES ('founder','founder','system','active'),('custom','manager','custom','active');
 INSERT INTO access_users VALUES ('user','active');
 INSERT INTO access_bootstrap_state VALUES ('founder-v1','founder','user');
 INSERT INTO access_role_assignments VALUES ('a','founder','user','GLOBAL',NULL,'active','2020-01-01T00:00:00Z',NULL);
 INSERT INTO access_role_permissions VALUES ('custom','old','time');`);
 const statement=(query,args)=>({async all(){return {results:sql.prepare(query).all(...args)}},async first(){return sql.prepare(query).get(...args)??null},run(){return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}}}});
 const db={prepare(query){return {bind(...args){return statement(query,args)},...statement(query,[])}},async batch(stmts){
  if(fault==="race")sql.exec("INSERT INTO access_permissions(id,permission_key) VALUES ('race','unrelated.race')");
  if(fault==="founder-race")sql.exec("UPDATE access_role_assignments SET status='inactive' WHERE id='a'");
  sql.exec("BEGIN");try{const result=stmts.map((s,i)=>{if(fault==="audit"&&i===5)throw Error("audit failure");return s.run()});sql.exec("COMMIT");return result;}catch(e){sql.exec("ROLLBACK");throw e;}
 }};
 return {sql,db};
}
const count=(sql,t)=>sql.prepare("SELECT COUNT(*) n FROM "+t).get().n;
test("exact four source identities, fail on partial/replay or altered metadata",()=>{
 assert.deepEqual(closingIdentityDelta(PERMISSION_REGISTRY,["legacy.tombstone"]).map(p=>p.key),targets);
 for(const key of targets){assert.throws(()=>closingIdentityDelta(PERMISSION_REGISTRY,[key]),/ALREADY_PRESENT_OR_PARTIAL/);assert.throws(()=>closingIdentityDelta(PERMISSION_REGISTRY.map(p=>p.key===key?{...p,allowedScopes:["GLOBAL","CENTER"]}:p),[]),/SOURCE_CONTRACT_CHANGED/);}
});
test("atomic four identities plus revision/audit; no role or assignment changes",async()=>{
 const {sql,db}=fixture();try{
  const r=await rehearseClosingIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha);
  assert.deepEqual(r.addedKeys,targets);assert.equal(count(sql,"access_permissions"),5);assert.equal(count(sql,"access_roles"),2);assert.equal(count(sql,"access_role_permissions"),1);assert.equal(count(sql,"access_role_assignments"),1);assert.equal(count(sql,"audit_events"),1);assert.equal(count(sql,"access_permission_registry_revisions"),1);
  await assert.rejects(rehearseClosingIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha),/ALREADY_PRESENT_OR_PARTIAL/);
 }finally{sql.close();}
});
for(const fault of ["race","founder-race","audit"])test("rollback on "+fault,async()=>{
 const {sql,db}=fixture(fault);try{
  await assert.rejects(rehearseClosingIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha));assert.equal(count(sql,"access_permissions"),fault==="race"?2:1);assert.equal(count(sql,"audit_events"),0);assert.equal(count(sql,"access_permission_registry_revisions"),0);
 }finally{sql.close();}
});
test("production or missing canonical Founder fail before writes",async()=>{
 const {sql,db}=fixture();try{
  await assert.rejects(rehearseClosingIdentityAdmission(db,PERMISSION_REGISTRY,"production",sha),/STAGING_EXACT_SHA_REQUIRED/);
  sql.exec("UPDATE access_role_assignments SET status='inactive'");
  await assert.rejects(rehearseClosingIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha),/CANONICAL_FOUNDER_REQUIRED/);
  assert.equal(count(sql,"access_permissions"),1);assert.equal(count(sql,"audit_events"),0);
 }finally{sql.close();}
});

test("PAP-3015 actual numbered schema: audit failure rollback, exact admission and immutable receipts",async()=>{
 const {readFileSync,readdirSync}=await import("node:fs");
 const {createCanonicalId}=await import("../src/platform/ids/canonical-id.ts");
 const sql=new DatabaseSync(":memory:");
 try{
  sql.exec("PRAGMA foreign_keys=ON");
  const root=new URL("../migrations/",import.meta.url);
  for(const name of readdirSync(root).filter(n=>n.endsWith(".sql")).sort())sql.exec(readFileSync(new URL(name,root),"utf8"));
  const user=createCanonicalId(),founder=createCanonicalId(),custom=createCanonicalId(),old=createCanonicalId(),assignment=createCanonicalId(),at="2026-01-01T00:00:00.000Z";
  sql.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(user,at,at);
  const role=sql.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)");
  role.run(founder,"founder","Founder","system",at,at);role.run(custom,"pap3015_test","Synthetic QA","custom",at,at);
  sql.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at,created_by_user_id) VALUES(?,?,?,'GLOBAL',?,'active',?,?)").run(assignment,user,founder,at,at,user);
  sql.prepare("INSERT INTO access_bootstrap_state VALUES('founder-v1',?,?,?,?)").run(at,user,founder,"synthetic@example.invalid");
  const legacy=PERMISSION_REGISTRY.find(p=>p.key==="team.bo.access");assert.ok(legacy);
  sql.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(old,legacy.key,legacy.domain,legacy.displayLabel,legacy.description,legacy.accessKind,legacy.surfaceApplicability,JSON.stringify(legacy.allowedScopes),legacy.contextualPolicy,at,at);
  sql.prepare("INSERT INTO access_role_permissions VALUES(?,?,?)").run(custom,old,at);
  const statement=(query,args)=>({async all(){return {results:sql.prepare(query).all(...args)}},async first(){return sql.prepare(query).get(...args)??null},run(){return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}}}});
  const db={prepare(query){return {bind(...args){return statement(query,args)},...statement(query,[])}},async batch(stmts){sql.exec("BEGIN");try{const result=stmts.map(s=>s.run());sql.exec("COMMIT");return result;}catch(e){sql.exec("ROLLBACK");throw e;}}};
  const tables=["access_roles","access_role_assignments","access_role_permissions","access_bootstrap_state"];
  const before=()=>JSON.stringify(tables.map(t=>sql.prepare("SELECT * FROM "+t+" ORDER BY 1").all()));
  const preserved=before(),initial=count(sql,"access_permissions"),revisions=count(sql,"access_permission_registry_revisions"),audits=count(sql,"audit_events");
  sql.exec("CREATE TRIGGER pap3015_reject_test_audit BEFORE INSERT ON audit_events WHEN NEW.action='ACCESS_PERMISSION_REGISTRY_CHANGED' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
  await assert.rejects(rehearseClosingIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha),/synthetic audit failure/);
  assert.equal(count(sql,"access_permissions"),initial);assert.equal(count(sql,"access_permission_registry_revisions"),revisions);assert.equal(count(sql,"audit_events"),audits);assert.equal(before(),preserved);
  sql.exec("DROP TRIGGER pap3015_reject_test_audit");
  const receipt=await rehearseClosingIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha);
  assert.deepEqual(receipt.addedKeys,targets);assert.equal(count(sql,"access_permissions"),initial+4);assert.equal(count(sql,"access_permission_registry_revisions"),revisions+1);assert.equal(count(sql,"audit_events"),audits+1);assert.equal(before(),preserved);
  assert.throws(()=>sql.prepare("UPDATE access_permission_registry_revisions SET source_definition_count=0 WHERE registry_revision=?").run(receipt.registryRevision),/immutable/);
  assert.throws(()=>sql.prepare("DELETE FROM access_permission_registry_revisions WHERE registry_revision=?").run(receipt.registryRevision),/immutable/);
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{sql.close();}
});


test("PAP-3015 rejects cross-scope, altered kind/surface/context and duplicate source or persisted keys",()=>{
 for(const key of targets){
  const p=PERMISSION_REGISTRY.find(row=>row.key===key);assert.ok(p);
  for(const patch of [{allowedScopes:["GLOBAL","CENTER"]},{accessKind:p.accessKind==="read"?"mutation":"read"},{surfaceApplicability:p.surfaceApplicability==="TOS"?"BO":"TOS"},{contextualPolicy:p.contextualPolicy===null?"SELF_STAFF_ONLY":null},{domain:"piner"}])assert.throws(()=>closingIdentityDelta(PERMISSION_REGISTRY.map(x=>x===p?{...x,...patch}:x),[]),/SOURCE_CONTRACT_CHANGED/);
  assert.throws(()=>closingIdentityDelta(PERMISSION_REGISTRY.filter(x=>x!==p),[]),/MISSING_SOURCE/);
 }
 assert.throws(()=>closingIdentityDelta([...PERMISSION_REGISTRY,PERMISSION_REGISTRY[0]],[]),/INVALID_KEY_SET/);
 assert.throws(()=>closingIdentityDelta(PERMISSION_REGISTRY,["legacy.tombstone","legacy.tombstone"]),/INVALID_KEY_SET/);
});
test("PAP-3015 inactive Founder User is denied before writes",async()=>{
 const {sql,db}=fixture();try{
  sql.exec("UPDATE access_users SET status='inactive'");
  await assert.rejects(rehearseClosingIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha),/CANONICAL_FOUNDER_REQUIRED/);
  assert.equal(count(sql,"access_permissions"),1);assert.equal(count(sql,"audit_events"),0);
 }finally{sql.close();}
});
