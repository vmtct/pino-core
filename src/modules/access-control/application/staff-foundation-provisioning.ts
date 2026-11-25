import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { STAFF_FOUNDATION_ROLE, matchesStaffFoundationRole, staffFoundationRegistryMatches } from "../domain/staff-foundation-role";

interface RoleRow { id:string; role_key:string; display_name:string; role_type:string; status:string; archived_at:string|null }
interface PermissionRow { id:string; permission_key:string; access_kind:string; surface_applicability:string; contextual_policy:string|null; allowed_scopes_json:string }
function fail(message:string):never { throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409}); }
async function readExisting(db:D1Database):Promise<CanonicalId<"access_role">|null>{
  const rows=(await db.prepare("SELECT id,role_key,display_name,role_type,status,archived_at FROM access_roles WHERE lower(trim(role_key))='staff'").all<RoleRow>()).results;
  if(!rows.length)return null;
  const row=rows[0];
  if(rows.length!==1||!row||row.display_name!==STAFF_FOUNDATION_ROLE.displayName||row.archived_at!==null)fail("Staff foundation identity conflict");
  const permissionKeys=(await db.prepare("SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key").bind(row.id).all<{permission_key:string}>()).results.map(p=>p.permission_key);
  if(!matchesStaffFoundationRole({roleKey:row.role_key,roleType:row.role_type,status:row.status,permissionKeys}))fail("Staff foundation composition conflict");
  return parseCanonicalId<"access_role">(row.id);
}
async function readRegistry(db:D1Database):Promise<readonly PermissionRow[]>{
  if(!staffFoundationRegistryMatches())fail("Staff foundation source registry mismatch");
  const rows=(await db.prepare("SELECT id,permission_key,access_kind,surface_applicability,contextual_policy,allowed_scopes_json FROM access_permissions WHERE permission_key IN (?,?) ORDER BY permission_key").bind(...STAFF_FOUNDATION_ROLE.permissionKeys).all<PermissionRow>()).results;
  if(rows.length!==2||!STAFF_FOUNDATION_ROLE.permissionKeys.every(key=>rows.some(row=>row.permission_key===key)))fail("Staff foundation permission identities missing");
  for(const row of rows){
    let scopes:unknown;
    try{scopes=JSON.parse(row.allowed_scopes_json);}catch{fail("Staff foundation permission scope mismatch");}
    if(row.access_kind!=="read"||row.surface_applicability!=="TOS"||row.contextual_policy!=="SELF_STAFF_ONLY"||!Array.isArray(scopes)||!scopes.includes("CENTER"))fail("Staff foundation permission identity mismatch");
    parseCanonicalId<"access_permission">(row.id);
  }
  return rows;
}
/** Unmounted system provisioning candidate for the approved foundation only.
 * Deployment orchestration must explicitly admit it after schema/registry readiness.
 * No runtime request path or account/assignment mutation. */
export async function ensureStaffFoundationRole(db:D1Database,context:RequestContext):Promise<{roleId:CanonicalId<"access_role">;created:boolean}>{
  if(context.environment==="production"||context.actor)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staff foundation provisioning context denied",category:"forbidden",httpStatus:403});
  const permissions=await readRegistry(db);
  const existing=await readExisting(db);
  if(existing)return {roleId:existing,created:false};
  const roleId=createCanonicalId<"access_role">(),at=new Date().toISOString();
  const statements=[
    db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES(?,'staff','Staff','system','active','Protected Staff foundation role',?,?,NULL)").bind(roleId,at,at),
    ...permissions.map(row=>db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)").bind(roleId,row.id,at)),
    new AuditRepository(db).prepareAppend(createAuditEvent(context,"ACCESS_ROLE_CREATED","access_role",roleId,{roleKey:"staff",roleType:"system",permissionKeys:STAFF_FOUNDATION_ROLE.permissionKeys,source:"staff-foundation-v1"},{type:"system",id:null},at))
  ];
  try{await new D1AtomicWriter(db).commit(statements);}catch(error){
    const raced=await readExisting(db);
    if(raced)return {roleId:raced,created:false};
    throw error;
  }
  const verified=await readExisting(db);
  if(verified!==roleId)fail("Staff foundation readback mismatch");
  return {roleId,created:true};
}
