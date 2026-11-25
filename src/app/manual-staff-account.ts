// PAP-2358 · WFM-STAFF. Unmounted atomic account preparation.
// Role ID is an explicit server-side admission dependency, never a command field.
import type { RequestContext } from "./request-context";
import type { ManualStaffLoginIntent } from "./manual-staff-create-intent";
import { matchesStaffFoundationRole, STAFF_FOUNDATION_ROLE } from "../modules/access-control/domain/staff-foundation-role";
import { prepareStaffAccessProvisioning } from "../modules/access-control/application/staff-access-provisioning";
import { prepareStaffPasswordMaterial, prepareNewStaffPasswordCredential } from "../modules/access-control/application/staff-password-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";

export interface ManualStaffLoginPolicy {
  roleId: CanonicalId<"access_role">;
  pepper: string;
}
function denied(): never {
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Manual Staff login role is not admitted",category:"forbidden",httpStatus:403});
}
export async function prepareManualStaffAccount(db:D1Database, context:RequestContext, principal:AccessPrincipal,
  policy:ManualStaffLoginPolicy, login:ManualStaffLoginIntent, centerId:CanonicalId<"center">,
  staffMemberId:CanonicalId<"staff_member">, at:string) {
  if(!isCanonicalId(policy.roleId)) denied();
  const role=await db.prepare("SELECT role_key,role_type,display_name,status,archived_at FROM access_roles WHERE id=?").bind(policy.roleId).first<{role_key:string;role_type:string;display_name:string;status:string;archived_at:string|null}>();
  const permissions=await db.prepare("SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key").bind(policy.roleId).all<{permission_key:string}>();
  const keys=permissions.results.map(row=>row.permission_key);
  if(!role || role.display_name!==STAFF_FOUNDATION_ROLE.displayName || role.archived_at!==null || !matchesStaffFoundationRole({roleKey:role.role_key,roleType:role.role_type,status:role.status,permissionKeys:keys})) denied();
  const userId=createCanonicalId<"access_user">(),assignmentId=createCanonicalId<"access_role_assignment">();
  const access=await prepareStaffAccessProvisioning(db,context,principal,{staffMemberId,email:login.email,
    assignments:[{roleId:policy.roleId,scopeType:"CENTER",scopeId:centerId}]},{userId,assignmentIds:[assignmentId]},at);
  const material=await prepareStaffPasswordMaterial(access.normalizedEmail,login.password,policy.pepper);
  const permissionJson=JSON.stringify(keys);
  const guard=db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM access_roles r WHERE r.id=? AND r.status='active' AND r.role_key='staff' AND r.role_type='system' AND r.display_name='Staff' AND r.archived_at IS NULL
    AND (SELECT count(*) FROM access_role_permissions rp WHERE rp.role_id=r.id)=json_array_length(?)
    AND NOT EXISTS(SELECT 1 FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=r.id AND p.permission_key NOT IN(SELECT value FROM json_each(?))))
    AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active')
    AND NOT EXISTS(SELECT 1 FROM access_staff_password_credentials WHERE login_identifier=?)
    AND NOT EXISTS(SELECT 1 FROM access_user_external_identities WHERE normalized_email=?)
    THEN 1 ELSE abs(-9223372036854775808) END AS account_commit_guard`).bind(policy.roleId,permissionJson,permissionJson,centerId,access.normalizedEmail,access.normalizedEmail);
  return {userId,assignmentId,statements:[guard,...access.statements,prepareNewStaffPasswordCredential(db,userId,material,at)]};
}
