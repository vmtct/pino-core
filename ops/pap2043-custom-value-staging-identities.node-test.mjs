// PAP-2043 / PAP-1665: offline exact-two admission and rollback tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { validateCustomValueDelta,reconcileCustomValueIdentities } from "./pap2043-custom-value-staging-identities.ts";
import { PERMISSION_REGISTRY as CURRENT_REGISTRY } from "../src/modules/access-control/domain/permission-registry.ts";
// PAP-2090: preserve historical exact-two tests on an explicit synthetic predecessor,
// never dispatch the retired admission against the successor registry.
const shared = CURRENT_REGISTRY.find(x=>x.key==="custom_attribute.manage");
assert.ok(shared);
const PERMISSION_REGISTRY = [
  ...CURRENT_REGISTRY.filter(x=>x.key!==shared.key),
  {...shared,key:"student.custom_attribute.manage",domain:"student"},
  {...shared,key:"identity.parent_custom_attribute.manage",domain:"identity"},
];
test("PAP-2090 successor registry rejects retired admission before any mutation",()=>{
  assert.equal(CURRENT_REGISTRY.filter(x=>x.key==="custom_attribute.manage").length,1);
  assert.throws(()=>validateCustomValueDelta(CURRENT_REGISTRY,[]),/MISSING_SOURCE/);
});
const target=PERMISSION_REGISTRY.filter(x=>x.key==="student.custom_attribute.manage"||x.key==="identity.parent_custom_attribute.manage");
const sha="a".repeat(40);
const baseline=PERMISSION_REGISTRY.find(x=>!target.includes(x));
const src=readFileSync(new URL("./pap2043-custom-value-staging-identities.ts",import.meta.url),"utf8");
const wf=readFileSync(new URL("../.github/workflows/pap2043-custom-value-staging-identities.yml",import.meta.url),"utf8");
test("exact two even with unrelated missing definitions and inert tombstones",()=>{
  assert.equal(target.length,2);
  const out=validateCustomValueDelta(PERMISSION_REGISTRY,[baseline.key,"legacy.tombstone"]);
  assert.deepEqual(out.map(x=>x.key).sort(),target.map(x=>x.key).sort());
});
test("fails closed on replay, partial admission, duplicate or altered contract",()=>{
  for(const t of target)assert.throws(()=>validateCustomValueDelta(PERMISSION_REGISTRY,[baseline.key,t.key]),/ALREADY_PRESENT_OR_PARTIAL/);
  assert.throws(()=>validateCustomValueDelta(PERMISSION_REGISTRY.filter(x=>x!==target[0]),[baseline.key]),/MISSING_SOURCE/);
  assert.throws(()=>validateCustomValueDelta(PERMISSION_REGISTRY.map(x=>x===target[0]?{...x,allowedScopes:["GLOBAL"]}:x),[baseline.key]),/SOURCE_CONTRACT_CHANGED/);
  assert.throws(()=>validateCustomValueDelta([...PERMISSION_REGISTRY,target[0]],[]),/DUPLICATE_KEY/);
  assert.throws(()=>validateCustomValueDelta(PERMISSION_REGISTRY,[baseline.key,baseline.key]),/DUPLICATE_KEY/);
});
function fixture(fault=""){
  const sql=new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE access_permissions (id TEXT PRIMARY KEY NOT NULL,permission_key TEXT UNIQUE NOT NULL,domain TEXT,display_label TEXT,description TEXT,access_kind TEXT,surface_applicability TEXT,allowed_scopes_json TEXT,contextual_policy TEXT,created_at TEXT,updated_at TEXT);
  CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT,granted_at TEXT);
  CREATE TABLE access_role_assignments(id TEXT,role_id TEXT,user_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
  CREATE TABLE access_permission_registry_revisions(registry_revision TEXT PRIMARY KEY,source_definition_count INTEGER,previous_persisted_count INTEGER,new_persisted_count INTEGER,added_keys_json TEXT,reconciled_at TEXT,reconciled_request_id TEXT UNIQUE);
  CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);
  INSERT INTO access_permissions(id,permission_key) VALUES ('existing','legacy.tombstone');
  INSERT INTO access_role_permissions VALUES ('role','existing','time');
  INSERT INTO access_role_assignments VALUES ('assignment','role','user','CENTER','center','active','time',NULL);`);
  const db={
    prepare(query){return {bind(...args){return statement(query,args)},...statement(query,[])}},
    async batch(stmts){
      if(fault==="race")sql.prepare("INSERT INTO access_permissions(id,permission_key) VALUES (?,?)").run("race","unrelated.race");
      sql.exec("BEGIN");
      try{
        const result=stmts.map((s,i)=>{if(fault==="audit" && i===3)throw Error("audit failure");return s.run()});
        sql.exec("COMMIT");return result;
      }catch(e){sql.exec("ROLLBACK");throw e;}
    }
  };
  function statement(query,args){
    return {async all(){return {results:sql.prepare(query).all(...args)}},
      async first(){return sql.prepare(query).get(...args)??null},
      run(){return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}}}};
  }
  return {sql,db};
}
test("atomic two + one revision + one audit, role rows unchanged, replay rejected",async()=>{
  const {sql,db}=fixture();
  const out=await reconcileCustomValueIdentities(db,PERMISSION_REGISTRY,sha);
  assert.equal(out.afterCount,3); assert.equal(out.addedKeys.length,2);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM access_role_permissions").get().n,1);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM access_role_assignments").get().n,1);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM audit_events").get().n,1);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM access_permission_registry_revisions").get().n,1);
  await assert.rejects(reconcileCustomValueIdentities(db,PERMISSION_REGISTRY,sha),/ALREADY_PRESENT_OR_PARTIAL/);
  sql.close();
});
for(const fault of ["race","audit"])test("rollback entire batch on "+fault,async()=>{
  const {sql,db}=fixture(fault);
  await assert.rejects(reconcileCustomValueIdentities(db,PERMISSION_REGISTRY,sha));
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM access_permissions").get().n,fault==="race"?2:1);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM audit_events").get().n,0);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM access_permission_registry_revisions").get().n,0);
  sql.close();
});
test("workflow uses existing Main/CI/CD/serving fences, dedicated staging token and exact scope",()=>{
  for(const pattern of [/workflow_dispatch:/,/pino-core-staging-worker-mutation/,/GITHUB_ACTOR.*vmtct/,/refs\/heads\/main/,/candidate-staging-deploy\.yml/,/head_sha=\$CORE_SHA/,/pino-core-staging/,/100/,/CLOUDFLARE_D1_STAGING_WRITE_TOKEN/,/PINO_TARGET_ENV: staging/,/RECONCILE_PAP2043_STAGING_EXACT_TWO_CUSTOM_VALUE_IDENTITIES_ONLY/])assert.match(wf,pattern);
  assert.doesNotMatch(wf,/workflow_call:|wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION/);
  assert.doesNotMatch(src,/ensurePermissionRegistry\s*\(|INSERT INTO access_role_permissions|INSERT INTO access_role_assignments|UPDATE access_roles|DELETE FROM access_/i);
});

test("rejects wrong domain, access kind, surface or contextual policy for either pilot",()=>{
 for(const t of target){
  for(const delta of [{domain:"staff"},{accessKind:"read"},{surfaceApplicability:"TOS"},{contextualPolicy:"unexpected"}])
   assert.throws(()=>validateCustomValueDelta(PERMISSION_REGISTRY.map(x=>x===t?{...x,...delta}:x),[baseline.key]),/SOURCE_CONTRACT_CHANGED/);
 }
});
