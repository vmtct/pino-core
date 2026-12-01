/** PAP-1574: fixed, deny-by-default current Staff authority for the local Guest store.
 * This does not create grants or register permissions. Protected Founder admission is
 * separate; the ordinary Staff path cannot consume GLOBAL or unrelated permissions.
 */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
export const GUEST_VISIT_MANAGE_KEY="pinoria.guest_house_visit.manage";
export const GUEST_VISIT_STAFF_AUTHORITY_SQL=`EXISTS (
 SELECT 1 FROM access_users u
 JOIN workforce_staff_members s ON s.id=u.staff_member_id AND s.status='active'
 JOIN access_role_assignments a ON a.user_id=u.id AND a.status='active'
 JOIN access_roles r ON r.id=a.role_id AND r.status='active'
 JOIN access_role_permissions rp ON rp.role_id=r.id
 JOIN access_permissions p ON p.id=rp.permission_id
 JOIN centers c ON c.id=a.scope_id AND c.status='active'
 WHERE u.id=? AND u.staff_member_id=? AND u.status='active'
   AND a.scope_type='CENTER' AND a.scope_id=?
   AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
   AND p.permission_key=? AND p.access_kind='mutation' AND p.surface_applicability='TOS'
   AND p.contextual_policy IS NULL AND json_array_length(p.allowed_scopes_json)=1
   AND json_extract(p.allowed_scopes_json,'$[0]')='CENTER'
)`;
export const guestVisitDenied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,category:"forbidden",httpStatus:403,message:"Guest House Visit requires current scoped Staff authority"});
export function guestVisitStaffScope(context:RequestContext,principal:AccessPrincipal,centerId:string){
 const actor=context.actor;
 if(context.environment!=="development"||actor?.actorType!=="user"||actor.support||
  principal.externalProvider==="support"||actor.actorId!==principal.userId||
  actor.subject!==principal.externalSubject||!principal.externalSubject||
  !isCanonicalId(principal.userId)||!isCanonicalId(context.requestId)||
  !principal.staffMemberId||!isCanonicalId(principal.staffMemberId)||!isCanonicalId(centerId))throw guestVisitDenied();
 return {actorId:principal.userId,bindings:[principal.userId,principal.staffMemberId,centerId,GUEST_VISIT_MANAGE_KEY] as const};
}
export async function requireGuestVisitStaffAuthority(db:D1Database,scope:ReturnType<typeof guestVisitStaffScope>):Promise<void>{
 const row=await db.prepare("SELECT CASE WHEN "+GUEST_VISIT_STAFF_AUTHORITY_SQL+" THEN 1 ELSE 0 END AS allowed").bind(...scope.bindings).first<{allowed:number}>();
 if(row?.allowed!==1)throw guestVisitDenied();
}
