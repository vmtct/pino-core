import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {editorialIdentityDelta,rehearseEditorialIdentityAdmission} from "./pap2404-editorial-identity-rehearsal.ts";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry.ts";
const targets=["piner.post.ho_view","piner.post.ho_manage"],sha="a".repeat(40);
function fixture(fault=""){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE access_permissions(id TEXT PRIMARY KEY NOT NULL,permission_key TEXT UNIQUE NOT NULL,domain TEXT,display_label TEXT,description TEXT,access_kind TEXT,surface_applicability TEXT,allowed_scopes_json TEXT,contextual_policy TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);
 CREATE TABLE access_bootstrap_state(bootstrap_key TEXT PRIMARY KEY,founder_role_id TEXT,founder_user_id TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT,granted_at TEXT);
 CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,role_id TEXT,user_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE access_permission_registry_revisions(registry_revision TEXT PRIMARY KEY,source_definition_count INTEGER,previous_persisted_count INTEGER,new_persisted_count INTEGER,added_keys_json TEXT,reconciled_at TEXT,reconciled_request_id TEXT UNIQUE);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);
 INSERT INTO access_permissions(id,permission_key) VALUES ('old','legacy.tombstone');
 INSERT INTO access_roles VALUES ('founder','founder','system','active'),('custom','manager','custom','active');
 INSERT INTO access_bootstrap_state VALUES ('founder-v1','founder','user');
 INSERT INTO access_role_assignments VALUES ('a','founder','user','GLOBAL',NULL,'active','2020-01-01T00:00:00Z',NULL);
 INSERT INTO access_role_permissions VALUES ('custom','old','time');`);
 const statement=(query,args)=>({async all(){return {results:sql.prepare(query).all(...args)}},async first(){return sql.prepare(query).get(...args)??null},run(){return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}}}});
 const db={prepare(query){return {bind(...args){return statement(query,args)},...statement(query,[])}},async batch(stmts){
  if(fault==="race")sql.exec("INSERT INTO access_permissions(id,permission_key) VALUES ('race','unrelated.race')");
  if(fault==="founder-race")sql.exec("UPDATE access_role_assignments SET status='inactive' WHERE id='a'");
  sql.exec("BEGIN");try{const result=stmts.map((s,i)=>{if(fault==="audit"&&i===3)throw Error("audit failure");return s.run()});sql.exec("COMMIT");return result;}catch(e){sql.exec("ROLLBACK");throw e;}
 }};
 return {sql,db};
}
const count=(sql,t)=>sql.prepare("SELECT COUNT(*) n FROM "+t).get().n;
test("exact two source identities, fail on partial/replay or altered metadata",()=>{
 assert.deepEqual(editorialIdentityDelta(PERMISSION_REGISTRY,["legacy.tombstone"]).map(p=>p.key),targets);
 for(const key of targets){assert.throws(()=>editorialIdentityDelta(PERMISSION_REGISTRY,[key]),/ALREADY_PRESENT_OR_PARTIAL/);assert.throws(()=>editorialIdentityDelta(PERMISSION_REGISTRY.map(p=>p.key===key?{...p,allowedScopes:["CENTER"]}:p),[]),/SOURCE_CONTRACT_CHANGED/);}
});
test("atomic two identities plus revision/audit; no role or assignment changes",async()=>{
 const {sql,db}=fixture();try{
  const r=await rehearseEditorialIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha);
  assert.deepEqual(r.addedKeys,targets);assert.equal(count(sql,"access_permissions"),3);assert.equal(count(sql,"access_roles"),2);assert.equal(count(sql,"access_role_permissions"),1);assert.equal(count(sql,"access_role_assignments"),1);assert.equal(count(sql,"audit_events"),1);assert.equal(count(sql,"access_permission_registry_revisions"),1);
  await assert.rejects(rehearseEditorialIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha),/ALREADY_PRESENT_OR_PARTIAL/);
 }finally{sql.close();}
});
for(const fault of ["race","founder-race","audit"])test("rollback on "+fault,async()=>{
 const {sql,db}=fixture(fault);try{
  await assert.rejects(rehearseEditorialIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha));assert.equal(count(sql,"access_permissions"),fault==="race"?2:1);assert.equal(count(sql,"audit_events"),0);assert.equal(count(sql,"access_permission_registry_revisions"),0);
 }finally{sql.close();}
});
test("production or missing canonical Founder fail before writes",async()=>{
 const {sql,db}=fixture();try{
  await assert.rejects(rehearseEditorialIdentityAdmission(db,PERMISSION_REGISTRY,"production",sha),/STAGING_EXACT_SHA_REQUIRED/);
  sql.exec("UPDATE access_role_assignments SET status='inactive'");
  await assert.rejects(rehearseEditorialIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha),/CANONICAL_FOUNDER_REQUIRED/);
  assert.equal(count(sql,"access_permissions"),1);assert.equal(count(sql,"audit_events"),0);
 }finally{sql.close();}
});
