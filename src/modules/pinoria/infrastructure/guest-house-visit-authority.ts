/** PAP-1574: local Guest authority, with an explicit canonical Founder selected-Center branch.
 * No live route or permission provisioning is implied. Staff remains CENTER-only.
 */
import {permitsGuestHouseEnvironment,type GuestHouseRuntimeMode} from "../application/guest-house-visit-runtime-mode";
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
export const GUEST_VISIT_MANAGE_KEY="pinoria.guest_house_visit.manage";
export const GUEST_VISIT_AUTHORITY_SQL=`EXISTS (
 SELECT 1 FROM (SELECT ? AS user_id,? AS staff_id,? AS center_id,? AS permission_key) q
 JOIN access_users u ON u.id=q.user_id AND u.staff_member_id IS q.staff_id AND u.status='active'
 JOIN centers c ON c.id=q.center_id AND c.status='active'
 JOIN access_permissions p ON p.permission_key=q.permission_key
 WHERE p.domain='pinoria' AND p.access_kind='mutation' AND p.surface_applicability='TOS'
   AND p.contextual_policy IS NULL AND json_array_length(p.allowed_scopes_json)=1
   AND json_extract(p.allowed_scopes_json,'$[0]')='CENTER'
   AND EXISTS (
    SELECT 1 FROM access_role_assignments a
    JOIN access_roles r ON r.id=a.role_id AND r.status='active'
    WHERE a.user_id=u.id AND a.status='active'
      AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      AND (
       (r.role_key='founder' AND r.role_type='system' AND a.scope_type='GLOBAL'
        AND a.scope_id IS NULL AND a.effective_until IS NULL)
       OR
       (a.scope_type='CENTER' AND a.scope_id=q.center_id
        AND EXISTS(SELECT 1 FROM workforce_staff_members s WHERE s.id=u.staff_member_id AND s.status='active')
        AND EXISTS(SELECT 1 FROM access_role_permissions rp WHERE rp.role_id=r.id AND rp.permission_id=p.id))
      )
   )
)`;
export const guestVisitDenied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,category:"forbidden",httpStatus:403,message:"Guest House Visit requires current scoped authority"});
export function guestVisitScope(context:RequestContext,principal:AccessPrincipal,centerId:string,mode:GuestHouseRuntimeMode="DEVELOPMENT"){
 const actor=context.actor;
 if(!permitsGuestHouseEnvironment(context.environment,mode)||actor?.actorType!=="user"||actor.support||
  principal.externalProvider==="support"||actor.actorId!==principal.userId||
  actor.subject!==principal.externalSubject||!principal.externalSubject||
  !isCanonicalId(principal.userId)||!isCanonicalId(context.requestId)||
  (principal.staffMemberId!==null&&!isCanonicalId(principal.staffMemberId))||!isCanonicalId(centerId))throw guestVisitDenied();
 return {actorId:principal.userId,bindings:[principal.userId,principal.staffMemberId,centerId,GUEST_VISIT_MANAGE_KEY] as const};
}
export async function requireGuestVisitAuthority(db:D1Database,scope:ReturnType<typeof guestVisitScope>):Promise<void>{
 const row=await db.prepare("SELECT CASE WHEN "+GUEST_VISIT_AUTHORITY_SQL+" THEN 1 ELSE 0 END AS allowed").bind(...scope.bindings).first<{allowed:number}>();
 if(row?.allowed!==1)throw guestVisitDenied();
}
