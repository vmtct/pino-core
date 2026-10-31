// PAP-1250 · Staging-only, one-shot, Founder-authorized Front Desk Pass ACL cutover.
// Never use in Production. Partial remote write outcome requires readback before retry.
// Avoids full-registry reconciliation: unrelated permission identities remain untouched.
import { createD1RestDatabase } from "./d1-rest-database";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import { createAuditEvent } from "../src/platform/audit/audit-factory";
import { createRequestContext } from "../src/app/request-context";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const ACCOUNT_ID="952c3c8a236f8e4cbcf6ee10b86ad70c";
const DB_ID="a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CENTER_ID="01a0b29a-3acd-7a18-a0f2-cf6016548ab5";
const CONFIRM="PAP1250_STAGING_FRONTDESK_PASS_ACL_EXACT";
const FRONTDESK="pap1246-cp1-frontdesk-cantho-staging";
const SELF="pino-center-staff-self-service-staging";
const MANAGER="pino-center-manager-staging";
const MANAGE="open_studio.walkin_pass.manage";
const TARGET_KEYS=["open_studio.walkin_pass.view","open_studio.walkin_pass.consume"] as const;
function assert(condition:unknown,message:string):asserts condition {if(!condition)throw new Error(message)}
assert(process.env.PINO_PAP1250_STAGE_CONFIRM===CONFIRM,"PAP1250_ADMISSION_MISSING");
const token=process.env.CLOUDFLARE_API_TOKEN?.trim();
assert(token,"STAGING_D1_WRITE_TOKEN_MISSING");
const db=createD1RestDatabase({accountId:ACCOUNT_ID,databaseId:DB_ID,token});
const ledger=(await db.prepare("SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1").first<{name:string}>());
assert(ledger?.name==="0156_open_studio_pass_optional_shift.sql","STAGING_0154_MIGRATION_NOT_APPLIED");
const defs=TARGET_KEYS.map(k=>getPermissionDefinition(k));
assert(defs.every(d=>d!=null && d.accessKind===(d.key.endsWith(".view")?"read":"mutation") && d.surfaceApplicability==="TOS" && d.allowedScopes.length===1 && d.allowedScopes[0]==="CENTER"),"PAP1250_SOURCE_SCOPE_DRIFT");
const activeKeys=(await db.prepare("SELECT permission_key FROM access_permissions").all<{permission_key:string}>()).results.map(r=>r.permission_key);
assert(TARGET_KEYS.every(k=>!activeKeys.includes(k)),"PAP1250_PARTIAL_IDENTITY_ALREADY_EXISTS_READBACK_REQUIRED");
// The unrelated source keys (Diary/Mission) are intentionally not synchronized in this one-shot.
const roles=await db.prepare("SELECT id,role_key,role_type,status,updated_at FROM access_roles WHERE role_key IN (?,?,?)")
 .bind(FRONTDESK,SELF,MANAGER).all<{id:string;role_key:string;role_type:string;status:string;updated_at:string}>();
assert(roles.results.length===3 && roles.results.every(r=>r.role_type==="custom"&&r.status==="active"),"TARGET_ROLES_INVALID");
const getRole=(key:string)=>roles.results.find(r=>r.role_key===key)!;
const permissions=async(id:string)=>(await db.prepare("SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key").bind(id).all<{permission_key:string}>()).results.map(x=>x.permission_key);
const assignments=async(id:string)=>(await db.prepare("SELECT a.user_id,a.scope_type,a.scope_id,a.status,u.status AS user_status,a.effective_until FROM access_role_assignments a JOIN access_users u ON u.id=a.user_id WHERE a.role_id=? AND a.status='active'").bind(id).all<{user_id:string;scope_type:string;scope_id:string|null;status:string;user_status:string;effective_until:string|null}>()).results;
const roleFront=getRole(FRONTDESK),roleSelf=getRole(SELF),roleManager=getRole(MANAGER);
const frontKeys=await permissions(roleFront.id),selfKeys=await permissions(roleSelf.id),managerKeys=await permissions(roleManager.id);
assert(!frontKeys.includes(MANAGE)&&TARGET_KEYS.every(k=>!frontKeys.includes(k)),"FRONTDESK_OLD_PERMISSIONS_DRIFT");
assert(selfKeys.includes(MANAGE)&&TARGET_KEYS.every(k=>!selfKeys.includes(k)),"SELF_SERVICE_OLD_PERMISSIONS_DRIFT");
assert(managerKeys.includes(MANAGE),"MANAGER_MANAGE_MUST_REMAIN");
const frontAssignments=await assignments(roleFront.id),selfAssignments=await assignments(roleSelf.id),managerAssignments=await assignments(roleManager.id);
for(const x of [frontAssignments,selfAssignments,managerAssignments]){
 assert(x.length===1 && x[0]!.scope_type==="CENTER" && x[0]!.scope_id===CENTER_ID && x[0]!.user_status==="active" &&
  (!x[0]!.effective_until||x[0]!.effective_until>new Date().toISOString()),"TARGET_CENTER_ASSIGNMENT_DRIFT");
}
assert(frontAssignments[0]!.user_id===selfAssignments[0]!.user_id,"FRONTDESK_SELF_USER_MISMATCH");
const founderState=await db.prepare("SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'").first<{founder_user_id:string;normalized_email:string}>();
assert(founderState,"FOUNDER_BOOTSTRAP_MISSING");
const founderAssignments=(await db.prepare("SELECT a.scope_type,a.scope_id,r.role_key,r.role_type,u.status AS user_status FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id JOIN access_users u ON u.id=a.user_id WHERE a.user_id=? AND a.status='active'").bind(founderState.founder_user_id).all<{scope_type:string;scope_id:string|null;role_key:string;role_type:string;user_status:string}>()).results;
assert(founderAssignments.some(a=>a.scope_type==="GLOBAL"&&a.scope_id===null&&a.role_key==="founder"&&a.role_type==="system"&&a.user_status==="active"),"FOUNDER_AUTHORITY_UNVERIFIED");
assert(founderState.founder_user_id!==frontAssignments[0]!.user_id,"FOUNDER_ROLE_TARGET_DENIED");
const founder:AccessPrincipal={
 userId:parseCanonicalId<"access_user">(founderState.founder_user_id),staffMemberId:null,
 externalProvider:"local_password",externalSubject:"pap1250-signed-founder-staging-control-plane",
 email:founderState.normalized_email,
};
const access=new AccessService(db);
await access.authorize(founder,"access.role.edit",{});
const count=async(sql:string)=>{
 const row=await db.prepare(sql).first<{n:number}>();
 assert(row&&Number.isSafeInteger(row.n),"COUNT_INVALID");
 return row.n;
};
const grantsBefore=await count("SELECT COUNT(*) AS n FROM access_role_permissions");
const assignmentsBefore=await count("SELECT COUNT(*) AS n FROM access_role_assignments");
const auditBefore=await count("SELECT COUNT(*) AS n FROM audit_events WHERE action='ACCESS_ROLE_UPDATED'");
const registryAuditBefore=await count("SELECT COUNT(*) AS n FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'");
const now=new Date().toISOString(),ctx=createRequestContext("staging");
const inserts=defs.map((definition)=>{
 const d=definition!;
 return db.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
 .bind(createCanonicalId<"access_permission">(),d.key,d.domain,d.displayLabel,d.description,d.accessKind,d.surfaceApplicability,JSON.stringify(d.allowedScopes),d.contextualPolicy,now,now);
});
inserts.push(new AuditRepository(db).prepareAppend(createAuditEvent(ctx,
 "ACCESS_PERMISSION_REGISTRY_CHANGED","access_permission_registry",null,
 {addedKeys:[...TARGET_KEYS],authority:"PAP1250_TWO_IDENTITIES_ONLY_NO_REVISION_CLAIM"},
 {type:"system",id:null},now)));
await new D1AtomicWriter(db).commit(inserts);
const nowKeys=(await db.prepare("SELECT permission_key FROM access_permissions WHERE permission_key IN (?,?) ORDER BY permission_key")
 .bind(...TARGET_KEYS).all<{permission_key:string}>()).results.map(r=>r.permission_key);
assert(JSON.stringify(nowKeys)===JSON.stringify([...TARGET_KEYS].sort()),"TWO_PERMISSION_IDENTITIES_NOT_PERSISTED");
// Core UpdateRole is the sole writer for custom Role grants; no direct role-permission SQL patches.
await access.updateRole(ctx,founder,parseCanonicalId<"access_role">(roleFront.id),
 {expectedUpdatedAt:roleFront.updated_at,permissionKeys:[...frontKeys,...TARGET_KEYS]});
await access.updateRole(ctx,founder,parseCanonicalId<"access_role">(roleSelf.id),
 {expectedUpdatedAt:roleSelf.updated_at,permissionKeys:selfKeys.filter(x=>x!==MANAGE)});
const afterFront=await permissions(roleFront.id),afterSelf=await permissions(roleSelf.id),afterManager=await permissions(roleManager.id);
assert(JSON.stringify(afterFront)===JSON.stringify([...frontKeys,...TARGET_KEYS].sort()),"FRONTDESK_PERMISSIONS_READBACK_MISMATCH");
assert(JSON.stringify(afterSelf)===JSON.stringify(selfKeys.filter(x=>x!==MANAGE)),"SELF_SERVICE_PERMISSIONS_READBACK_MISMATCH");
assert(JSON.stringify(afterManager)===JSON.stringify(managerKeys),"MANAGER_PERMISSIONS_CHANGED");
assert(await count("SELECT COUNT(*) AS n FROM access_role_assignments")===assignmentsBefore,"ROLE_ASSIGNMENTS_CHANGED");
assert(await count("SELECT COUNT(*) AS n FROM access_role_permissions")===grantsBefore+1,"ROLE_GRANT_DELTA_UNEXPECTED");
assert(await count("SELECT COUNT(*) AS n FROM audit_events WHERE action='ACCESS_ROLE_UPDATED'")===auditBefore+2,"ROLE_AUDIT_COUNT_UNEXPECTED");
assert(await count("SELECT COUNT(*) AS n FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'")===registryAuditBefore+1,"REGISTRY_AUDIT_COUNT_UNEXPECTED");
const target:AccessPrincipal={
 userId:parseCanonicalId<"access_user">(frontAssignments[0]!.user_id),staffMemberId:null,
 externalProvider:"local_password",externalSubject:"pap1250-center-readback",
 email:"staging-role-proof@example.invalid",
};
for(const key of TARGET_KEYS) await access.authorize(target,key,{centerId:parseCanonicalId<"center">(CENTER_ID)});
let crossDenied=0;
for(const key of [...TARGET_KEYS,MANAGE]){
 try{await access.authorize(target,key,{centerId:parseCanonicalId<"center">("01a0b29a-3acd-7a18-a0f2-cf6016548ab6")});}
 catch{crossDenied++;}
}
assert(crossDenied===3,"CROSS_CENTER_OR_MANAGE_LEAK");
let manageDenied=false;
try{await access.authorize(target,MANAGE,{centerId:parseCanonicalId<"center">(CENTER_ID)});}catch{manageDenied=true;}
assert(manageDenied,"OLD_STAFF_MANAGE_STILL_PRESENT");
console.log(JSON.stringify({
 result:"PASS",environment:"staging",epic:"PAP-1092",task:"PAP-1250",centerId:CENTER_ID,
 permissionIdentities:[...TARGET_KEYS],frontDeskRole:FRONTDESK,selfServiceRole:SELF,
 frontDeskPermissionAdded:2,staffManageRemoved:1,managerUnchanged:true,
 roleAssignmentsUnchanged:true,roleAuditEventsAdded:2,registryAuditEventsAdded:1,
 crossCenterNegative:"PASS",staffManageDenied:"PASS",productionMutation:false,
 unrelatedRegistryKeysUnchanged:true,requestId:ctx.requestId
}));
