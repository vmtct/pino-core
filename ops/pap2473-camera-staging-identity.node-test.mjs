import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { ADMISSION, ACCOUNT, DATABASE, TARGET, failureReceipt, validateAdmission, validateJiraReceipt, validateCliEnvironment, validateCameraDelta, successfulRun, validateServing, provisionCameraIdentity } from "./pap2473-camera-staging-identity.ts";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry.ts";

const sha="a".repeat(40);
const old=["staff.timekeeping.view"];
const makeAdmission=(mode="DRY_RUN")=>{
 const now=Date.now();
 return {mode,environment:"staging",account:ACCOUNT,database:DATABASE,binding:"DB",databaseName:"pino-core-staging",worker:"pino-core-staging",sha,actor:"vmtct",admission:ADMISSION,jit:{task:"PAP-2502",resource:`staging:${ACCOUNT}:DB:${DATABASE}`,sha,mode,actor:"vmtct",issuedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+300000).toISOString(),receipt:"PAP-999999",receiptId:"999999",ciRun:9,cdRun:10,workerVersion:"00000000-0000-4000-8000-000000000001",handoffRef:"gpt:synthetic-receipt"}};
};
const makeReadback=a=>{
 const j=a.jit;
 const payload={schema:"PAP_ACL_ADMISSION_RECEIPT_V1",task:j.task,resource:j.resource,environment:a.environment,permission:TARGET,scope:"CENTER",mode:j.mode,actor:j.actor,sha:j.sha,issuedAt:j.issuedAt,expiresAt:j.expiresAt,ciRun:j.ciRun,cdRun:j.cdRun,workerVersion:j.workerVersion,handoffRef:j.handoffRef};
 return {id:j.receiptId,key:j.receipt,source:"ATLASSIAN_PLUGIN",readAt:new Date().toISOString(),fields:{parent:{key:"PAP-2502"},issuetype:{subtask:true},labels:["acl-admission-receipt"],status:{statusCategory:{key:"new"}},created:j.issuedAt,description:payload}};
};
test("admission rejects wrong environment, scope, actor, source, mode and stale JIT",()=>{
 const a=makeAdmission();validateAdmission(a);
 for(const patch of [{environment:"production"},{account:"wrong"},{database:"wrong"},{binding:"WRONG"},{databaseName:"wrong"},{worker:"wrong"},{sha:"bad"},{actor:"other"},{admission:"generic"},{mode:"other"},{jit:{...a.jit,mode:"APPLY"}},{jit:{...a.jit,expiresAt:"2000-01-01T00:00:00Z"}}])assert.throws(()=>validateAdmission({...a,...patch}),/PAP2473/);
 for(const jit of [{...a.jit,task:"PAP-2473",receipt:"PAP-2473#1"},{...a.jit,task:"PAP-2473"},{...a.jit,receipt:"PAP-2473#1"},{...a.jit,receipt:"PAP-1609#1"},{...a.jit,receipt:"PAP-2502#invalid"}])assert.throws(()=>validateAdmission({...a,jit}),/FRESH_RESOURCE_JIT_REQUIRED/);
 const env={GITHUB_ACTIONS:"true",GITHUB_ACTOR:"vmtct",GITHUB_TRIGGERING_ACTOR:"vmtct",GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_RUN_ATTEMPT:"1",GITHUB_REPOSITORY:"vmtct/pino-core",GITHUB_REF:"refs/heads/main",GITHUB_SHA:sha,CORE_SHA:sha,GH_TOKEN:"synthetic",CF_PROVIDER_READ_TOKEN:"synthetic",CF_D1_TOKEN:"synthetic",PAP2473_MODE:a.mode,PINO_TARGET_ENV:"staging",CLOUDFLARE_ACCOUNT_ID:ACCOUNT,PAP2473_DATABASE_ID:DATABASE,PAP2473_ADMISSION:ADMISSION,PAP2473_RESOURCE_JIT:JSON.stringify({...a.jit,readback:makeReadback(a)})};
 assert.equal(validateCliEnvironment(env).sha,sha);
 assert.throws(()=>validateCliEnvironment({...env,PAP2473_RESOURCE_JIT:JSON.stringify(a.jit)}),/JIRA_RECEIPT_READBACK_REQUIRED/);
 assert.throws(()=>validateCliEnvironment({...env,GITHUB_RUN_ATTEMPT:"2"}),/MANUAL_GHA_MAIN_REQUIRED/);
 for(const key of ["GITHUB_ACTOR","GITHUB_TRIGGERING_ACTOR","GITHUB_EVENT_NAME","GITHUB_RUN_ATTEMPT","GITHUB_REPOSITORY","GITHUB_REF","GITHUB_SHA","GH_TOKEN","CF_PROVIDER_READ_TOKEN","CF_D1_TOKEN"])assert.throws(()=>validateCliEnvironment({...env,[key]:""}),/PAP2473/);
});
test("normalized plugin receipt child and exact binding are required before admission",()=>{
 const a=makeAdmission(),j=a.jit;
 const issue=makeReadback(a),payload=issue.fields.description;
 const description=p=>p;
 for(const patch of [{source:"other"},{readAt:"2000-01-01T00:00:00Z"},{readAt:"2099-01-01T00:00:00Z"}])assert.throws(()=>validateJiraReceipt({...issue,...patch},a),/JIRA_RECEIPT_READBACK_REQUIRED/);
 validateJiraReceipt(issue,a);
 for(const patch of [{parent:{key:"PAP-1609"}},{issuetype:{subtask:false}},{labels:[]},{status:{statusCategory:{key:"done"}}},{created:"2000-01-01T00:00:00Z"},{description:description({...payload,scope:"GLOBAL"})},{description:description({...payload,mode:"APPLY"})},{description:description({...payload,sha:"b".repeat(40)})},{description:description({...payload,ciRun:99})},{description:description({...payload,cdRun:99})},{description:description({...payload,workerVersion:"00000000-0000-4000-8000-000000000002"})},{description:description({...payload,resource:"wrong"})},{description:description({...payload,actor:"other"})},{description:description({...payload,extra:true})},{description:null}])assert.throws(()=>validateJiraReceipt({...issue,fields:{...issue.fields,...patch}},a),/JIRA_RECEIPT/);
 for(const patch of [{key:"PAP-999998"},{id:"999998"}])assert.throws(()=>validateJiraReceipt({...issue,...patch},a),/JIRA_RECEIPT_CHILD_REQUIRED/);
 for(const patch of [{receipt:"PAP-2502"},{receipt:"PAP-2502#1"},{receiptId:"0"},{ciRun:0},{cdRun:0},{workerVersion:"invalid"},{handoffRef:"short"}])assert.throws(()=>validateAdmission({...a,jit:{...j,...patch}}),/FRESH_RESOURCE_JIT_REQUIRED/);
});
test("exact delta preserves old keys and denies duplicate, missing, existing or drifted definitions",()=>{
 assert.equal(validateCameraDelta(PERMISSION_REGISTRY,old).key,TARGET);
 for(const keys of [[...old,TARGET],old.slice(1),[...old,old[0]]])assert.throws(()=>validateCameraDelta(PERMISSION_REGISTRY,keys),/PAP2473/);
 assert.throws(()=>validateCameraDelta(PERMISSION_REGISTRY.map(p=>p.key===TARGET?{...p,allowedScopes:["GLOBAL","CENTER"]}:p),old),/SOURCE_DEFINITION_DRIFT/);
});
test("only official exact push CI and workflow_run CD, plus the actual 100-percent version, qualify",()=>{
 const run={id:9,head_sha:sha,head_branch:"main",event:"push",name:"CI",status:"completed",conclusion:"success"};
 assert.equal(successfulRun([run],sha,"CI","push").id,9);
 assert.throws(()=>successfulRun([{...run,event:"workflow_dispatch"}],sha,"CI","push"),/OFFICIAL_RUN/);
 assert.throws(()=>successfulRun([run,{...run,id:10,conclusion:"failure"}],sha,"CI","push"),/OFFICIAL_RUN/);
 const id="00000000-0000-4000-8000-000000000001",annotations={"workers/message":`staging sha=${sha} run=9`};
 const deployments=[{versions:[{version_id:id,percentage:100}],annotations}];
 const version={id,annotations,resources:{bindings:[{name:"APP_ENV",type:"plain_text",text:"staging"},{name:"DB",type:"d1",id:DATABASE},{name:"STAFF_PASSWORD_PEPPER",type:"secret_text"}]}};
 validateServing(deployments,version,sha,9);
 for(const patch of [{id:"00000000-0000-4000-8000-000000000002"},{annotations:{}},{resources:{bindings:[...version.resources.bindings,{name:"G4_TEST_MODE",type:"plain_text",text:"true"}]}}])assert.throws(()=>validateServing(deployments,{...version,...patch},sha,9),/PAP2473/);
 assert.throws(()=>validateServing([{...deployments[0],versions:[{version_id:id,percentage:90}]}],version,sha,9),/ACTIVE_STAGING_SOURCE/);
});
function fixture(fault=""){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE access_permissions(id TEXT PRIMARY KEY NOT NULL,permission_key TEXT UNIQUE NOT NULL,domain TEXT,display_label TEXT,description TEXT,access_kind TEXT,surface_applicability TEXT,allowed_scopes_json TEXT,contextual_policy TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);
 CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,role_id TEXT,status TEXT);
 CREATE TABLE access_permission_registry_revisions(registry_revision TEXT PRIMARY KEY NOT NULL,source_definition_count INTEGER,previous_persisted_count INTEGER,new_persisted_count INTEGER,added_keys_json TEXT,reconciled_at TEXT,reconciled_request_id TEXT UNIQUE);
 CREATE TABLE audit_events(id TEXT PRIMARY KEY NOT NULL,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT,schema_version INTEGER);
 INSERT INTO access_roles VALUES ('r','synthetic'); INSERT INTO access_role_permissions VALUES ('r','old-0'); INSERT INTO access_role_assignments VALUES ('a','r','active');
 INSERT INTO access_permissions(id,permission_key) VALUES ('legacy','legacy.synthetic');`);
 for(const [i,k] of old.entries()){
  const p=PERMISSION_REGISTRY.find(x=>x.key===k);assert.ok(p);
  sql.prepare("INSERT INTO access_permissions VALUES(?,?,?,?,?,?,?,?,?,?,?)").run("old-"+i,p.key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,"at","at");
 }
 const statement=(query,args=[])=>({query,args,bind(...values){return statement(query,values)},async first(){return sql.prepare(query).get(...args)??null},async all(){return {success:true,results:sql.prepare(query).all(...args)}},});
 const db={prepare:statement,async batch(stmts){
  if(fault==="race")sql.exec("INSERT INTO access_permissions(id,permission_key) VALUES('raced','legacy.raced')");
  sql.exec("BEGIN IMMEDIATE");
  try{
   const result=stmts.map((s,i)=>{
    if(fault==="revision"&&i===1||fault==="audit"&&i===2)throw Error("synthetic failure");
    if(/^SELECT/i.test(s.query.trim()))return {success:true,results:sql.prepare(s.query).all(...s.args),meta:{changes:0}};
    return {success:true,results:[],meta:{changes:Number(sql.prepare(s.query).run(...s.args).changes)}};
   });
   sql.exec("COMMIT");return result;
  }catch(error){sql.exec("ROLLBACK");throw error;}
 }};
 return {sql,db};
}
const count=(sql,t)=>sql.prepare("SELECT COUNT(*) n FROM "+t).get().n;
const read=async()=>{};
test("read-only plan, exact identity and atomic receipts, existing roles and identities preserved",async()=>{
 const {sql,db}=fixture();try{
  const tables=["access_roles","access_role_permissions","access_role_assignments"];
  const snapshot=()=>JSON.stringify(tables.map(t=>sql.prepare("SELECT * FROM "+t).all()));
  const pre=snapshot();
  const dry=await provisionCameraIdentity(db,PERMISSION_REGISTRY,makeAdmission(),read);assert.equal(dry.writes,0);assert.equal(dry.task,"PAP-2502");assert.equal(count(sql,"access_permissions"),2);assert.equal(count(sql,"audit_events"),0);
  const result=await provisionCameraIdentity(db,PERMISSION_REGISTRY,makeAdmission("APPLY"),read);assert.equal(result.writes,3);assert.equal(result.task,"PAP-2502");assert.equal(count(sql,"access_permissions"),3);assert.equal(count(sql,"audit_events"),1);assert.equal(count(sql,"access_permission_registry_revisions"),1);assert.equal(snapshot(),pre);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM access_permissions WHERE permission_key=?").get("piner.post.diary.compose").n,0);
  await assert.rejects(provisionCameraIdentity(db,PERMISSION_REGISTRY,makeAdmission("APPLY"),read),/ALREADY_PRESENT/);
 }finally{sql.close();}
});
for(const fault of ["race","revision","audit"])test("atomic rollback on "+fault,async()=>{
 const {sql,db}=fixture(fault);try{
  await assert.rejects(provisionCameraIdentity(db,PERMISSION_REGISTRY,makeAdmission("APPLY"),read));
  assert.equal(count(sql,"access_permissions"),fault==="race"?3:2);
  assert.equal(count(sql,"audit_events"),0);assert.equal(count(sql,"access_permission_registry_revisions"),0);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM access_permissions WHERE permission_key=?").get(TARGET).n,0);
 }finally{sql.close();}
});
test("workflow remains manually scoped and segregates read/write credentials",()=>{
 const w=readFileSync(new URL("../.github/workflows/pap2473-camera-staging-identity.yml",import.meta.url),"utf8");
 assert.match(w,/on:\r?\n  workflow_dispatch:/);
 assert.doesNotMatch(w,/^\s{2}(push|pull_request|schedule|workflow_call):/m);
 for(const s of ["pino-core-staging-d1-mutation","pino-core-staging-worker-mutation","CLOUDFLARE_D1_STAGING_READ_TOKEN","CLOUDFLARE_D1_STAGING_WRITE_TOKEN","PAP2473_RESOURCE_JIT","pap2473-camera-staging-identity.node-test.mjs"])assert.ok(w.includes(s),s);
 assert.doesNotMatch(w,/CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN|pino-core-production|sync-permission-registry|JIRA_ACL_RECEIPT_READ_EMAIL|JIRA_ACL_RECEIPT_READ_TOKEN/);
 assert.ok(w.includes('GITHUB_RUN_ATTEMPT'));
});

test("actual numbered Core schema preserves canonical identities and grants; audit failure rolls back",async()=>{
 const {readdirSync}=await import("node:fs");
 const {createCanonicalId}=await import("../src/platform/ids/canonical-id.ts");
 const sql=new DatabaseSync(":memory:");
 try{
  sql.exec("PRAGMA foreign_keys=ON");
  const root=new URL("../migrations/",import.meta.url);
  for(const name of readdirSync(root).filter(n=>n.endsWith(".sql")).sort())sql.exec(readFileSync(new URL(name,root),"utf8"));
  const user=createCanonicalId(),role=createCanonicalId(),assignment=createCanonicalId(),at="2026-01-01T00:00:00.000Z";
  sql.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(user,at,at);
  sql.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'pap2473_synthetic','Synthetic','custom','active',?,?)").run(role,at,at);
  sql.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at,created_by_user_id) VALUES(?,?,?,'GLOBAL',?,'active',?,?)").run(assignment,user,role,at,at,user);
  for(const k of [...old,"team.bo.access"]){
   const p=PERMISSION_REGISTRY.find(x=>x.key===k),id=createCanonicalId();assert.ok(p);
   sql.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,p.key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,at,at);
   if(k==="team.bo.access")sql.prepare("INSERT INTO access_role_permissions VALUES(?,?,?)").run(role,id,at);
  }
  const statement=(query,args=[])=>({query,args,bind(...values){return statement(query,values)},async first(){return sql.prepare(query).get(...args)??null},async all(){return {success:true,results:sql.prepare(query).all(...args)}}});
  const db={prepare:statement,async batch(stmts){
   sql.exec("BEGIN IMMEDIATE");
   try{const result=stmts.map(s=>/^SELECT/i.test(s.query.trim())?{success:true,results:sql.prepare(s.query).all(...s.args),meta:{changes:0}}:{success:true,results:[],meta:{changes:Number(sql.prepare(s.query).run(...s.args).changes)}});sql.exec("COMMIT");return result;}
   catch(error){sql.exec("ROLLBACK");throw error;}
  }};
  const tables=["access_roles","access_role_permissions","access_role_assignments","access_users","access_bootstrap_state"];
  const snapshot=()=>JSON.stringify(tables.map(t=>sql.prepare("SELECT * FROM "+t+" ORDER BY 1").all()));
  const pre=snapshot(),permissions=count(sql,"access_permissions"),revisions=count(sql,"access_permission_registry_revisions"),audits=count(sql,"audit_events");
  sql.exec("CREATE TRIGGER pap2473_test_audit_fail BEFORE INSERT ON audit_events WHEN NEW.action='ACCESS_PERMISSION_REGISTRY_CHANGED' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
  await assert.rejects(provisionCameraIdentity(db,PERMISSION_REGISTRY,makeAdmission("APPLY"),read),/synthetic audit failure/);
  assert.equal(count(sql,"access_permissions"),permissions);assert.equal(count(sql,"access_permission_registry_revisions"),revisions);assert.equal(count(sql,"audit_events"),audits);assert.equal(snapshot(),pre);
  sql.exec("DROP TRIGGER pap2473_test_audit_fail");
  const result=await provisionCameraIdentity(db,PERMISSION_REGISTRY,makeAdmission("APPLY"),read);
  assert.equal(result.outcome,"PASS");assert.equal(sql.prepare("SELECT COUNT(*) n FROM access_permissions WHERE permission_key=?").get("piner.post.diary.compose").n,0);assert.equal(count(sql,"access_permissions"),permissions+1);assert.equal(count(sql,"access_permission_registry_revisions"),revisions+1);assert.equal(count(sql,"audit_events"),audits+1);assert.equal(snapshot(),pre);
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{sql.close();}
});

test("stop diagnostics retain only internal guard codes and fixed phase; provider text stays redacted", () => {
  const a=makeAdmission();
  let failure;
  try { validateAdmission({...a, environment:"production"}); } catch(error) { failure=error; }
  assert.equal(failureReceipt(failure,"ADMISSION").reason,"PAP2473_STAGING_TARGET_REQUIRED");
  assert.equal(failureReceipt(failure,"ADMISSION").outcome,"STOP_CANONICAL_READBACK_REQUIRED");
  assert.equal(failureReceipt(failure,"ADMISSION").phase,"ADMISSION");
  for(const error of [new Error("PAP2473_SENSITIVE_RAW_TEXT"),new Error("provider token synthetic-private-data"),"raw synthetic data",null]) {
    const receipt=failureReceipt(error,"PROVIDER_VERSION");
    assert.equal(receipt.reason,"UNCLASSIFIED_FAILURE");
    assert.equal(receipt.phase,"PROVIDER_VERSION");
    assert.ok(!JSON.stringify(receipt).includes("synthetic"));
    assert.ok(!JSON.stringify(receipt).includes("SENSITIVE"));
  }
  const d1=failureReceipt(new Error("PRE_GA_D1_REST_QUERY_FAILED:synthetic-private-data"),"D1_PROVISION");
  assert.equal(d1.reason,"D1_REST_FAILURE");
  assert.ok(!JSON.stringify(d1).includes("synthetic"));
  assert.match(d1.instruction,/Do not replay/);
});

test("full synthetic source census adds only Camera and excludes separate absent Diary from subset revision",async()=>{
 const {sql,db}=fixture();
 try{
  const diary="piner.post.diary.compose";
  assert.ok(PERMISSION_REGISTRY.some(p=>p.key===diary));
  const present=new Set(sql.prepare("SELECT permission_key FROM access_permissions").all().map(r=>r.permission_key));
  for(const [i,p] of PERMISSION_REGISTRY.entries()){
   if(p.key===TARGET||p.key===diary||present.has(p.key))continue;
   sql.prepare("INSERT INTO access_permissions VALUES(?,?,?,?,?,?,?,?,?,?,?)").run("fixture-"+i,p.key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,"at","at");
  }
  const before=sql.prepare("SELECT * FROM access_permissions ORDER BY permission_key").all();
  const plan=await provisionCameraIdentity(db,PERMISSION_REGISTRY,makeAdmission(),read);
  assert.equal(plan.writes,0);
  const result=await provisionCameraIdentity(db,PERMISSION_REGISTRY,makeAdmission("APPLY"),read);
  assert.equal(result.writes,3);
  const after=sql.prepare("SELECT * FROM access_permissions ORDER BY permission_key").all();
  assert.deepEqual(after.filter(r=>r.permission_key!==TARGET),before);
  assert.equal(after.filter(r=>r.permission_key===diary).length,0);
  const {permissionRegistryRevision}=await import("../src/modules/access-control/application/permission-registry-revision.ts");
  assert.equal(result.registryRevision,await permissionRegistryRevision(PERMISSION_REGISTRY.filter(p=>p.key!==diary)));
  assert.notEqual(result.registryRevision,await permissionRegistryRevision(PERMISSION_REGISTRY));
  assert.deepEqual(JSON.parse(sql.prepare("SELECT added_keys_json FROM access_permission_registry_revisions").get().added_keys_json),[TARGET]);
 }finally{sql.close();}
});

// PAP-2502: retain exact temporal and zero-write fences before any future receipt format change.
test("admission freshness boundaries and bound JIT fields remain fail closed",()=>{
 const t=Date.parse("2026-12-02T00:00:00.000Z");
 const a=makeAdmission();
 const at=n=>new Date(t+n).toISOString();
 const valid={...a.jit,issuedAt:at(-300000),expiresAt:at(600000)};
 validateAdmission({...a,jit:valid},t);
 for(const patch of [
  {issuedAt:at(-300001),expiresAt:at(599999)},
  {issuedAt:at(1),expiresAt:at(600000)},
  {expiresAt:at(0)},
  {expiresAt:at(600001)},
  {issuedAt:"not-a-time"},
  {expiresAt:"not-a-time"},
  {resource:"staging:other:DB:other"},
  {sha:"b".repeat(40)},
  {actor:"other"}
 ])assert.throws(()=>validateAdmission({...a,jit:{...valid,...patch}},t),/FRESH_RESOURCE_JIT_REQUIRED/);
});
test("invalid admission and failed initial evidence recheck never access storage",async()=>{
 let accesses=0,rechecks=0;
 const db=new Proxy({}, {get(){accesses++;throw Error("unexpected storage access");}});
 const a=makeAdmission("APPLY");
 await assert.rejects(provisionCameraIdentity(db,PERMISSION_REGISTRY,{...a,jit:{...a.jit,resource:"wrong"}},async()=>{rechecks++;}),/FRESH_RESOURCE_JIT_REQUIRED/);
 assert.equal(rechecks,0);assert.equal(accesses,0);
 await assert.rejects(provisionCameraIdentity(db,PERMISSION_REGISTRY,a,async()=>{rechecks++;throw Error("synthetic evidence drift");}),/synthetic evidence drift/);
 assert.equal(rechecks,1);assert.equal(accesses,0);
});
test("failed second evidence recheck after read-only plan never begins a batch",async()=>{
 const {sql,db}=fixture();try{
  let rechecks=0,batches=0;
  const guarded={...db,batch(){batches++;throw Error("unexpected batch");}};
  await assert.rejects(provisionCameraIdentity(guarded,PERMISSION_REGISTRY,makeAdmission("APPLY"),async()=>{if(++rechecks===2)throw Error("synthetic serving drift");}),/synthetic serving drift/);
  assert.equal(rechecks,2);assert.equal(batches,0);
  assert.equal(count(sql,"access_permissions"),2);
  assert.equal(count(sql,"access_permission_registry_revisions"),0);
  assert.equal(count(sql,"audit_events"),0);
 }finally{sql.close();}
});
