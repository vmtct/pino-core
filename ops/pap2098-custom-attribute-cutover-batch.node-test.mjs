import { CUTOVER_POLICY, currentCutoverAdmission, requireReviewedCutoverAdmission } from "../src/modules/access-control/application/custom-attribute-cutover/admission";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { createRequestContext } from "../src/app/request-context";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { planCutover, SHARED_KEY } from "./pap2098-custom-attribute-cutover-plan";
import { prepareCutoverCandidate } from "./pap2098-custom-attribute-cutover-batch";
import { readCutoverSnapshot } from "./pap2098-custom-attribute-cutover-snapshot";
import { digestCutoverPlan, executeAdmittedCutoverCandidate } from "./pap2098-custom-attribute-cutover-executor";
const now="2026-11-17T01:40:00.000Z", past="2026-11-16T00:00:00.000Z";
const old=["identity.parent_custom_attribute.manage","student.custom_attribute.manage"];
const rev1=["student.intake.create_center","student.profile.edit"];
const reads=["team.bo.access","student.profile.view","membership.subscription.view","identity.parent_directory.view"];
const shared=PERMISSION_REGISTRY.find(p=>p.key===SHARED_KEY);
function fixture(){
 const sql=new DatabaseSync(":memory:");
 for(const file of ["0001_platform_foundation.sql","0008_center_identity.sql","0009_tos_access_control.sql","0016_access_permission_registry_revisions.sql","0185_founder_manager_operational_policy.sql"]){
   sql.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
 }
 const [role,founder,manager,founderRole,center,assignment,fa]=Array.from({length:7},()=>createCanonicalId());
 for(const id of [founder,manager])sql.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES (?,'active',?,?)").run(id,past,past);
 sql.prepare("INSERT INTO centers VALUES (?,'can-tho','QA','Asia/Ho_Chi_Minh','active',?,?)").run(center,past,past);
 for(const [id,key,type] of [[role,"pino-center-manager-staging","custom"],[founderRole,"founder","system"]])sql.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES (?,?,?,?,'active',?,?)").run(id,key,key,type,past,past);
 sql.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES (?,?,?,'CENTER',?,?,'active',?)").run(assignment,manager,role,center,past,past);
 sql.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at) VALUES (?,?,?,'GLOBAL',?,'active',?)").run(fa,founder,founderRole,past,past);
 sql.prepare("INSERT INTO access_bootstrap_state VALUES ('founder-v1',?,?,?,'synthetic@example.invalid')").run(past,founder,founderRole);
 sql.prepare("INSERT INTO access_founder_manager_bindings(founder_user_id,manager_role_id,status,revision) VALUES (?,?,'active',1)").run(founder,role);
 const identities=[...old.map((key,i)=>({...shared,key,domain:i===0?"identity":"student"})),...PERMISSION_REGISTRY.filter(p=>[...rev1,...reads].includes(p.key))];
 for(const p of identities){
   const id=createCanonicalId();
   sql.prepare("INSERT INTO access_permissions VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(id,p.key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,past,past);
   sql.prepare("INSERT INTO access_role_permissions VALUES (?,?,?)").run(role,id,past);
   if(rev1.includes(p.key))sql.prepare("INSERT INTO access_founder_manager_binding_permissions VALUES (?,?,?,1)").run(founder,role,id);
 }
 const snapshot={environment:"staging",identities,legacyGrantRoleKeys:["pino-center-manager-staging"],role:{id:role,key:"pino-center-manager-staging",type:"custom",status:"active",updatedAt:past,permissionKeys:identities.map(p=>p.key)},assignments:[{id:assignment,userId:manager,centerId:center,scopeType:"CENTER",centerKey:"can-tho",status:"active",userStatus:"active",centerStatus:"active",effectiveFrom:past,effectiveUntil:null}],founderBinding:{founderUserId:founder,managerRoleId:role,revision:1,status:"active",permissionKeys:rev1,revision2Rows:0}};
 const context={...createRequestContext("staging"),actor:{actorType:"user",actorId:founder,subject:"synthetic-only"}};
 const db={prepare(query){return {bind(...args){return {run(){return sql.prepare(query).run(...args)}}}}}};
 const count=(table)=>sql.prepare("SELECT COUNT(*) AS n FROM "+table).get().n;
 const batch=(stmts,fault=-1)=>{sql.exec("BEGIN");try{const result=stmts.map((s,i)=>{if(i===fault)throw Error("synthetic audit failure");return s.run()});sql.exec("COMMIT");return result}catch(e){sql.exec("ROLLBACK");throw e}};
 const state=()=>JSON.stringify(["access_permissions","access_roles","access_role_permissions","access_role_assignments","access_founder_manager_bindings","access_founder_manager_binding_permissions","access_permission_registry_revisions","audit_events"].map(t=>sql.prepare("SELECT * FROM "+t+" ORDER BY 1,2").all()));
 const prepare=(expiresAt=new Date(Date.now()+60000).toISOString())=>prepareCutoverCandidate(db,context,planCutover(PERMISSION_REGISTRY,snapshot,now),snapshot,now,{approvalReceipt:"PAP-2098#1",digest:"a".repeat(64),expiresAt});
 return {sql,snapshot,context,count,batch,state,prepare,role,assignment};
}
test("single atomic candidate preserves historic identities and unrelated grant timestamps",async()=>{
 const f=fixture(),before=f.count("access_permissions");
 const stmts=await f.prepare();assert.deepEqual(f.batch(stmts).map(x=>Number(x.changes)),[1,2,1,1,1,1,1]);
 assert.equal(f.count("access_permissions"),before+1);
 assert.equal(f.count("audit_events"),2);
 assert.equal(f.count("access_permission_registry_revisions"),1);
 assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM access_role_permissions WHERE role_id=? AND granted_at=?").get(f.role,past).n,6);
 assert.equal(f.sql.prepare("SELECT revision FROM access_founder_manager_bindings").get().revision,1);
 assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM access_permissions WHERE permission_key IN (?,?)").get(...old).n,2);
 assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM access_role_assignments WHERE role_id=?").get(f.role).n,1);
 const after=f.state();assert.throws(()=>f.batch(stmts));assert.equal(f.state(),after);
});
test("CAS rejects actual assignment drift and role grant drift before mutation",async()=>{
 for(const drift of [f=>f.sql.prepare("UPDATE access_role_assignments SET status='removed' WHERE id=?").run(f.assignment),f=>f.sql.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id=(SELECT id FROM access_permissions WHERE permission_key=?)").run(f.role,reads[0])]){
  const f=fixture(),stmts=await f.prepare();drift(f);const before=f.state();assert.throws(()=>f.batch(stmts));assert.equal(f.state(),before);
 }
});
test("late audit failure rolls back identity, role, registry receipt and first audit",async()=>{
 const f=fixture(),before=f.state(),stmts=await f.prepare();
 assert.throws(()=>f.batch(stmts,6),/synthetic audit failure/);assert.equal(f.state(),before);
});
test("nonmatching context cannot build batch",async()=>{
 const f=fixture(),proposal=planCutover(PERMISSION_REGISTRY,f.snapshot,now);
 await assert.rejects(()=>prepareCutoverCandidate({}, {...f.context,environment:"production"},proposal,f.snapshot,now,{approvalReceipt:"PAP-2098#1",digest:"a".repeat(64),expiresAt:new Date(Date.now()+60000).toISOString()}),/CONTEXT_NOT_ELIGIBLE/);
});

test("atomic CAS rejects registry, Founder binding and predecessor metadata drift",async()=>{
 for(const drift of [
  f=>f.sql.prepare("UPDATE access_permissions SET allowed_scopes_json=? WHERE permission_key=?").run('["GLOBAL"]',old[0]),
  f=>f.sql.prepare("UPDATE access_founder_manager_bindings SET revision=2").run(),
  f=>f.sql.prepare("UPDATE access_roles SET updated_at=? WHERE id=?").run(now,f.role),
  f=>f.sql.prepare("UPDATE access_role_assignments SET effective_until=? WHERE id=?").run(now,f.assignment),
  f=>f.sql.prepare("DELETE FROM access_founder_manager_binding_permissions WHERE permission_id=(SELECT id FROM access_permissions WHERE permission_key=?)").run(rev1[0]),
 ]){
   const f=fixture(),stmts=await f.prepare();drift(f);const before=f.state();
   assert.throws(()=>f.batch(stmts));assert.equal(f.state(),before);
 }
});
test("every injected statement failure rolls back the complete batch",async()=>{
 for(let fault=0;fault<7;fault++){
  const f=fixture(),before=f.state(),stmts=await f.prepare();
  assert.throws(()=>f.batch(stmts,fault),/synthetic audit failure/);
  assert.equal(f.state(),before);
 }
});
test("single read-only DB snapshot matches admitted synthetic plan and detects actual drift",async()=>{
 const f=fixture(),before=f.state(),approved=planCutover(PERMISSION_REGISTRY,f.snapshot,now);
 const db={prepare(query){assert.match(query,/^SELECT /);return {async first(){return f.sql.prepare(query).get()??null;}}}};
 const fresh=await readCutoverSnapshot(db,"staging");
 assert.deepEqual(planCutover(PERMISSION_REGISTRY,fresh,now),approved);
 assert.equal(f.state(),before);
 await assert.rejects(()=>readCutoverSnapshot(db,"production"),/STAGING_ONLY/);
 f.sql.prepare("UPDATE access_role_assignments SET status='removed' WHERE id=?").run(f.assignment);
 const drifted=await readCutoverSnapshot(db,"staging");
 assert.throws(()=>planCutover(PERMISSION_REGISTRY,drifted,now),/ASSIGNMENT_DRIFT/);
});

test("executor digest stable for readback and changes with actual cohort drift",async()=>{
 const f=fixture(),p=planCutover(PERMISSION_REGISTRY,f.snapshot,now);
 assert.match(await digestCutoverPlan(p),/^[a-f0-9]{64}$/);
 const altered=structuredClone(f.snapshot);altered.assignments[0].userId=createCanonicalId();
 assert.notEqual(await digestCutoverPlan(p),await digestCutoverPlan(planCutover(PERMISSION_REGISTRY,altered,now)));
});
test("executor rejects nonstaging, support, mismatched actor and malformed digest before DB access",async()=>{
 const f=fixture(),db={prepare(){throw Error("unexpected database access")}};
 const principal={userId:f.context.actor.actorId,staffMemberId:null,externalProvider:"local_password",externalSubject:f.context.actor.subject,email:"synthetic@example.invalid"};
 const digest="a".repeat(64);
 for(const [context,actor] of [[{...f.context,environment:"production"},principal],[f.context,{...principal,externalProvider:"support"}],[f.context,{...principal,externalSubject:"different"}]]){
   await assert.rejects(()=>executeAdmittedCutoverCandidate(db,context,actor,digest,null),/CONTEXT_NOT_ELIGIBLE/);
 }
 await assert.rejects(()=>executeAdmittedCutoverCandidate(db,f.context,principal,"bad",null),/EXACT_ADMITTED_DIGEST_REQUIRED/);
});

test("server admission remains closed by default; exact actor, digest, receipt and bounded expiry required",()=>{
 const f=fixture(),principal={userId:f.context.actor.actorId,staffMemberId:null,externalProvider:"local_password",externalSubject:f.context.actor.subject,email:"synthetic@example.invalid"};
 const digest="a".repeat(64),admission={policy:CUTOVER_POLICY,digest,founderUserId:principal.userId,approvalReceipt:"PAP-2098#1",approvedAt:now,expiresAt:"2026-11-17T01:55:00.000Z"};
 assert.equal(currentCutoverAdmission(),null);
 assert.equal(requireReviewedCutoverAdmission(f.context,principal,digest,admission,now),admission);
 for(const current of [null,{...admission,digest:"b".repeat(64)},{...admission,founderUserId:"different"},{...admission,approvalReceipt:"caller"},{...admission,expiresAt:"2026-11-17T01:40:00.000Z"},{...admission,expiresAt:"2026-11-17T02:00:00.000Z"}]){
   assert.throws(()=>requireReviewedCutoverAdmission(f.context,principal,digest,current,now),/admission required/);
 }
});

test("versioned activation binding is server-only and exact-tag fail closed",()=>{
 const sourceSha="a".repeat(40),versionTag="pap2098-cutover-"+sourceSha.slice(0,12)+"-1";
 const admission={policy:CUTOVER_POLICY,digest:"b".repeat(64),founderUserId:"synthetic",approvalReceipt:"PAP-2098#1",approvedAt:now,expiresAt:"2026-11-17T01:55:00.000Z",sourceSha,versionTag};
 const env={APP_ENV:"staging",CF_VERSION_METADATA:{id:"synthetic-version",tag:versionTag},PAP2098_STAGING_CUTOVER_ADMISSION:JSON.stringify(admission)};
 assert.equal(currentCutoverAdmission(env)?.digest,admission.digest);
 for(const denied of [{...env,APP_ENV:"production"},{...env,CF_VERSION_METADATA:{id:"synthetic-version",tag:"different"}},{...env,CF_VERSION_METADATA:{tag:versionTag}},{...env,PAP2098_STAGING_CUTOVER_ADMISSION:undefined},{...env,PAP2098_STAGING_CUTOVER_ADMISSION:"broken"},{...env,PAP2098_STAGING_CUTOVER_ADMISSION:JSON.stringify({...admission,extra:true})},{...env,PAP2098_STAGING_CUTOVER_ADMISSION:JSON.stringify({...admission,sourceSha:"c".repeat(40)})}]){
   assert.equal(currentCutoverAdmission(denied),null);
 }
});
test("database expiry rejects a delayed submission without any changes",async()=>{
 const f=fixture(),before=f.state(),stmts=await f.prepare(new Date(Date.now()-1000).toISOString());
 assert.throws(()=>f.batch(stmts)); assert.equal(f.state(),before);
});
test("crossing deadline during atomic batch rolls back at final audit",async()=>{
 const f=fixture(),before=f.state(),expires=new Date(Date.now()+60000).toISOString();
 const stmts=await f.prepare(expires);
 // Synthetic SQLite clock only: first guard sees time before expiry, final
 // statement sees exact expiry. Use actual transaction and schema constraints.
 let reads=0;
 f.sql.function("strftime",(format,value)=>{assert.equal(format,"%Y-%m-%dT%H:%M:%fZ");assert.equal(value,"now");reads++; return reads===1?new Date(Date.parse(expires)-1).toISOString():expires;});
 assert.throws(()=>f.batch(stmts)); assert.equal(reads,2); assert.equal(f.state(),before);
});
