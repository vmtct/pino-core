/** PAP-3015: offline exact-four admission rehearsal only. No remote connector or CLI. */
import {createRequestContext} from "../src/app/request-context";
import {createAuditEvent} from "../src/platform/audit/audit-factory";
import {AuditRepository} from "../src/platform/audit/audit-repository";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {D1AtomicWriter} from "../src/platform/persistence/atomic-writer";
import {permissionRegistryRevision} from "../src/modules/access-control/application/permission-registry-revision";
import type {PermissionDefinition} from "../src/modules/access-control/domain/types";
const targets=Object.freeze(["delivery.class_closing.view_self","delivery.class_closing.confirm_self","delivery.class_closing.view","delivery.class_closing.review"]);
const authority="PAP3015_STAGING_EXACT_FOUR_CLOSING_IDENTITIES";
function assert(v:unknown,reason:string):asserts v {if(!v)throw new Error("PAP3015_"+reason);}
function keys(values:readonly string[]){
 assert(values.every(k=>/^[a-z0-9_.-]+$/.test(k))&&new Set(values).size===values.length,"INVALID_KEY_SET");
 return [...values].sort();
}
export function closingIdentityDelta(source:readonly PermissionDefinition[],persisted:readonly string[]){
 keys(source.map(p=>p.key));const before=new Set(keys(persisted));
 return targets.map(key=>{
  const p=source.find(x=>x.key===key);
  assert(p,"MISSING_SOURCE");
  assert(!before.has(key),"ALREADY_PRESENT_OR_PARTIAL");
  assert(p.domain==="delivery"&&p.surfaceApplicability===(key.endsWith("_self")?"TOS":"BO")&&p.contextualPolicy===(key.endsWith("_self")?"SELF_STAFF_ONLY":null)&&
   p.accessKind===(key.endsWith(".view")||key.endsWith(".view_self")?"read":"mutation")&&
   JSON.stringify(p.allowedScopes)===JSON.stringify(["CENTER"]),"SOURCE_CONTRACT_CHANGED");
  return p;
 });
}
const founderSql=`SELECT b.founder_user_id,b.founder_role_id FROM access_bootstrap_state b
 JOIN access_users u ON u.id=b.founder_user_id AND u.status='active'
 JOIN access_roles r ON r.id=b.founder_role_id
 JOIN access_role_assignments a ON a.role_id=r.id AND a.user_id=b.founder_user_id
 WHERE b.bootstrap_key='founder-v1' AND r.role_key='founder' AND r.role_type='system' AND r.status='active'
 AND a.scope_type='GLOBAL' AND a.scope_id IS NULL AND a.status='active'
 AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)`;
async function readKeys(db:D1Database){return keys((await db.prepare("SELECT permission_key FROM access_permissions ORDER BY permission_key").all<{permission_key:string}>()).results.map(r=>r.permission_key));}
async function snapshot(db:D1Database){
 const roles=await db.prepare("SELECT * FROM access_roles ORDER BY id").all();
 const grants=await db.prepare("SELECT * FROM access_role_permissions ORDER BY role_id,permission_id").all();
 const assignments=await db.prepare("SELECT * FROM access_role_assignments ORDER BY id").all();
 const bootstrap=await db.prepare("SELECT * FROM access_bootstrap_state ORDER BY bootstrap_key").all();
 return JSON.stringify([roles.results,grants.results,assignments.results,bootstrap.results]);
}
/** Caller supplies isolated D1 adapter only; this candidate has no executable remote path. */
export async function rehearseClosingIdentityAdmission(db:D1Database,source:readonly PermissionDefinition[],environment:string,sha:string){
 assert(environment==="staging"&&/^[0-9a-f]{40}$/.test(sha),"STAGING_EXACT_SHA_REQUIRED");
 const at=new Date().toISOString(),ctx=createRequestContext("staging");
 const founders=(await db.prepare(founderSql).bind(at,at).all<{founder_user_id:string;founder_role_id:string}>()).results;
 assert(founders.length===1,"CANONICAL_FOUNDER_REQUIRED");const founder=founders[0]!;
 const before=await readKeys(db),delta=closingIdentityDelta(source,before),prior=await snapshot(db);
 const expected=keys([...before,...targets]),revision=await permissionRegistryRevision(source.filter(p=>expected.includes(p.key)));
 const statements=delta.map((p,index)=>{
  const id=createCanonicalId<"access_permission">();
  // Exact sorted key-set and same active Founder preconditions inside the transaction.
  const firstId=index===0?`CASE WHEN (SELECT group_concat(permission_key,char(10)) FROM (SELECT permission_key FROM access_permissions ORDER BY permission_key))=?
   AND (SELECT COUNT(*) FROM (${founderSql}) f WHERE f.founder_user_id=? AND f.founder_role_id=?)=1 THEN ? ELSE NULL END`:"?";
  return db.prepare(`INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at)
   VALUES (${firstId},?,?,?,?,?,?,?,?,?,?)`).bind(...(index===0?[before.join("\n"),at,at,founder.founder_user_id,founder.founder_role_id,id]:[id]),p.key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,at,at);
 });
 statements.push(db.prepare("INSERT INTO access_permission_registry_revisions(registry_revision,source_definition_count,previous_persisted_count,new_persisted_count,added_keys_json,reconciled_at,reconciled_request_id) VALUES (?,?,?,?,?,?,?)")
  .bind(revision,source.length,before.length,expected.length,JSON.stringify(targets),at,ctx.requestId));
 statements.push(new AuditRepository(db).prepareAppend(createAuditEvent(ctx,"ACCESS_PERMISSION_REGISTRY_CHANGED","access_permission_registry",null,
  {registryRevision:revision,addedKeys:targets,authority,sourceSha:sha,jiraTask:"PAP-3015",epic:"PAP-759",roleGrantsPerformed:false},{type:"system",id:null},at)));
 const result=await new D1AtomicWriter(db).commit(statements);
 assert(result.length===6&&result.every(r=>r.meta?.changes===1),"ATOMIC_SIX_REQUIRED");
 assert(JSON.stringify(await readKeys(db))===JSON.stringify(expected),"KEY_READBACK_FAILED");
 assert(await snapshot(db)===prior,"ROLE_OR_ASSIGNMENT_CHANGED");
 const rows=(await db.prepare("SELECT permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy FROM access_permissions WHERE permission_key IN (?,?,?,?) ORDER BY permission_key").bind(...targets).all<{permission_key:string;domain:string;display_label:string;description:string;access_kind:string;surface_applicability:string;allowed_scopes_json:string;contextual_policy:string|null}>()).results;
 const wanted=delta.map(p=>({permission_key:p.key,domain:p.domain,display_label:p.displayLabel,description:p.description,access_kind:p.accessKind,surface_applicability:p.surfaceApplicability,allowed_scopes_json:JSON.stringify(p.allowedScopes),contextual_policy:p.contextualPolicy})).sort((a,b)=>a.permission_key<b.permission_key?-1:a.permission_key>b.permission_key?1:0);
 assert(JSON.stringify(rows.map(r=>({permission_key:r.permission_key,domain:r.domain,display_label:r.display_label,description:r.description,access_kind:r.access_kind,surface_applicability:r.surface_applicability,allowed_scopes_json:r.allowed_scopes_json,contextual_policy:r.contextual_policy})))===JSON.stringify(wanted),"EXACT_IDENTITY_METADATA_READBACK_FAILED");
 const receipt=await db.prepare("SELECT registry_revision,added_keys_json FROM access_permission_registry_revisions WHERE reconciled_request_id=?").bind(ctx.requestId).first<{registry_revision:string;added_keys_json:string}>();
 const audit=await db.prepare("SELECT id,payload_json FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' AND request_id=?").bind(ctx.requestId).first<{id:string;payload_json:string}>();
 assert(receipt?.registry_revision===revision&&receipt.added_keys_json===JSON.stringify(targets),"REVISION_READBACK_FAILED");
 assert(audit?.id&&(JSON.parse(audit.payload_json) as {authority?:string}).authority===authority,"AUDIT_READBACK_FAILED");
 return {addedKeys:targets,registryRevision:revision,auditEventId:audit.id,requestId:ctx.requestId,roleGrantsUnchanged:true,assignmentsUnchanged:true};
}
