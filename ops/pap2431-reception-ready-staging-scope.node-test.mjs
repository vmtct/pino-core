import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { ACCOUNT,DATABASE,ADMISSION,TARGETS,reconcileReceptionScopes,validateAdmission } from "./pap2431-reception-ready-staging-scope.ts";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry.ts";
import { createCanonicalId } from "../src/platform/ids/canonical-id.ts";
const now=Date.now(),sha="a".repeat(40);
const admission=(mode="DRY_RUN")=>({mode,environment:"staging",account:ACCOUNT,database:DATABASE,binding:"DB",databaseName:"pino-core-staging",worker:"pino-core-staging",sha,actor:"vmtct",admission:ADMISSION,jit:{task:"PAP-2431",resource:"staging:"+ACCOUNT+":DB:"+DATABASE,sha,mode,actor:"vmtct",issuedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+300000).toISOString(),receipt:"PAP-2431#1"}});
function fixture(fault="") {
  const sql=new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON");
  const root=new URL("../migrations/",import.meta.url);
  for(const name of readdirSync(root).filter(n=>n.endsWith(".sql")).sort())sql.exec(readFileSync(new URL(name,root),"utf8"));
  const user=createCanonicalId(),role=createCanonicalId(),at="2026-01-01T00:00:00.000Z";
  sql.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(user,at,at);
  sql.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'pap2431_synthetic','Synthetic','custom','active',?,?)").run(role,at,at);
  sql.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at,created_by_user_id) VALUES(?,?,?,'GLOBAL',?,'active',?,?)").run(createCanonicalId(),user,role,at,at,user);
  sql.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at,created_by_user_id) VALUES(?,?,?,'CENTER',?,?,'active',?,?)").run(createCanonicalId(),user,role,createCanonicalId(),at,at,user);
  for(const k of [...TARGETS,"piner.post.view"]){
    const p=PERMISSION_REGISTRY.find(x=>x.key===k),id=createCanonicalId(); assert.ok(p);
    sql.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,p.key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(TARGETS.includes(k)?["GLOBAL","CENTER"]:p.allowedScopes),p.contextualPolicy,at,at);
    if(TARGETS.includes(k))sql.prepare("INSERT INTO access_role_permissions VALUES(?,?,?)").run(role,id,at);
  }
  const statement=(query,args=[])=>({query,args,bind(...values){return statement(query,values)},async first(){return sql.prepare(query).get(...args)??null},async all(){return {success:true,results:sql.prepare(query).all(...args)}}});
  const db={prepare:statement,async batch(stmts){
    if(fault==="race")sql.exec("UPDATE access_permissions SET updated_at='raced' WHERE permission_key='piner.post.view'");
    sql.exec("BEGIN IMMEDIATE");
    try {const result=stmts.map((s,i)=>{if(fault==="audit"&&i===1)throw Error("synthetic audit failure");return /^SELECT/i.test(s.query.trim())?{success:true,results:sql.prepare(s.query).all(...s.args),meta:{changes:0}}:{success:true,results:[],meta:{changes:Number(sql.prepare(s.query).run(...s.args).changes)}}});sql.exec("COMMIT");return result;}
    catch(error){sql.exec("ROLLBACK");throw error;}
  }};
  return {sql,db};
}
const read=async()=>{};
const count=(sql,t)=>sql.prepare("SELECT COUNT(*) n FROM "+t).get().n;
const preserved=(sql)=>JSON.stringify(["access_roles","access_role_permissions","access_role_assignments","access_users","access_permission_registry_revisions"].map(t=>sql.prepare("SELECT * FROM "+t+" ORDER BY 1").all()));
const rows=(sql)=>sql.prepare("SELECT * FROM access_permissions ORDER BY permission_key").all();
test("exact three dry-run and atomic reconciliation preserve historical assignments, identities, other rows and revisions",async()=>{
 const {sql,db}=fixture();try{
  const initial=rows(sql),pre=preserved(sql);
  assert.equal((await reconcileReceptionScopes(db,PERMISSION_REGISTRY,admission(),read)).writes,0);
  assert.deepEqual(rows(sql),initial);assert.equal(count(sql,"audit_events"),0);
  const result=await reconcileReceptionScopes(db,PERMISSION_REGISTRY,admission("APPLY"),read);
  assert.equal(result.writes,4);assert.equal(preserved(sql),pre);
  const after=rows(sql);assert.equal(after.length,initial.length);
  for(let i=0;i<after.length;i++){const r=after[i],old=initial[i];if(TARGETS.includes(r.permission_key)){assert.equal(r.allowed_scopes_json,'["CENTER"]');assert.deepEqual({...r,allowed_scopes_json:old.allowed_scopes_json,updated_at:old.updated_at},{...old});}else assert.deepEqual(r,old);}
  assert.equal(count(sql,"audit_events"),1);assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
  await assert.rejects(reconcileReceptionScopes(db,PERMISSION_REGISTRY,admission("APPLY"),read),/TARGET_PRESTATE_DRIFT|PRIOR_RECONCILIATION/);
 }finally{sql.close();}
});
for(const fault of ["race","audit"])test("atomic fail closed: "+fault,async()=>{
 const {sql,db}=fixture(fault);try{const pre=preserved(sql);
 await assert.rejects(reconcileReceptionScopes(db,PERMISSION_REGISTRY,admission("APPLY"),read));
 assert.equal(preserved(sql),pre);assert.equal(count(sql,"audit_events"),0);
 assert.ok(rows(sql).filter(r=>TARGETS.includes(r.permission_key)).every(r=>r.allowed_scopes_json==='["GLOBAL","CENTER"]'));
 }finally{sql.close();}
});
test("wrong target, partial state, other drift and wrong environment rejected",async()=>{
 const {sql,db}=fixture();try{
 assert.throws(()=>validateAdmission({...admission(),environment:"production"}));
 await assert.rejects(reconcileReceptionScopes(db,PERMISSION_REGISTRY.map(p=>p.key===TARGETS[0]?{...p,allowedScopes:["GLOBAL","CENTER"]}:p),admission(),read),/SOURCE_DEFINITION_DRIFT/);
 sql.prepare("UPDATE access_permissions SET display_label='Drift' WHERE permission_key='piner.post.view'").run();
 await assert.rejects(reconcileReceptionScopes(db,PERMISSION_REGISTRY,admission(),read),/UNRELATED_DEFINITION_DRIFT/);
 assert.equal(count(sql,"audit_events"),0);
 }finally{sql.close();}
});
test("workflow is manual staging-only with separate scoped credentials",()=>{
 const w=readFileSync(new URL("../.github/workflows/pap2431-reception-ready-staging-scope.yml",import.meta.url),"utf8");
 assert.match(w,/on:\r?\n  workflow_dispatch:/);
 assert.doesNotMatch(w,/^\s{2}(push|pull_request|schedule|workflow_call):/m);
 for(const k of [ADMISSION,"pino-core-staging-d1-mutation","pino-core-staging-worker-mutation","CLOUDFLARE_D1_STAGING_READ_TOKEN","CLOUDFLARE_D1_STAGING_WRITE_TOKEN","PAP2431_RESOURCE_JIT"])assert.ok(w.includes(k));
 assert.doesNotMatch(w,/CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN|pino-core-production/);
});
