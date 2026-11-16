// PAP-2065 / PLT-ACCESS — exact reviewed Staging revision-2 transition.
import type { RequestContext } from "../../../../app/request-context";
import { createAuditEvent } from "../../../../platform/audit/audit-factory";
import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../../platform/ids/canonical-id";
import { getPermissionDefinition } from "../../domain/permission-registry";
import type { AccessPrincipal } from "../../domain/types";

const previousKeys=["student.profile.edit","student.intake.create_center"] as const;
const nextKeys=[...previousKeys,"student.custom_attribute.manage","identity.parent_custom_attribute.manage","staff.registration.view"].sort();
const roleId=parseCanonicalId<"access_role">("01a1813f-8cb2-7d42-98e8-0a6ba576af92");

export async function expandFounderManagerBinding(
  db:D1Database,context:RequestContext,principal:AccessPrincipal,expectedRevision:number,
):Promise<{status:"active";revision:2}> {
  if(context.environment!=="staging"||context.actor?.actorType!=="user"||
    context.actor.actorId!==principal.userId||context.actor.subject!==principal.externalSubject||
    context.actor.support||principal.externalProvider==="support"){
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staging canonical Founder required",category:"forbidden",httpStatus:403});
  }
  if(expectedRevision!==1)throw new DomainError({code:ErrorCode.InvalidInput,message:"Revision two requires revision one",category:"validation",httpStatus:400});
  if(nextKeys.some(key=>{const d=getPermissionDefinition(key);return !d||d.contextualPolicy!==null||
    d.allowedScopes.length!==1||d.allowedScopes[0]!=="CENTER"||d.surfaceApplicability!=="BO";})){
    throw new DomainError({code:ErrorCode.Conflict,message:"Reviewed policy registry changed",category:"conflict",httpStatus:409});
  }
  const now=new Date().toISOString(),userId=principal.userId;
  const event=createAuditEvent(context,"ACCESS_FOUNDER_MANAGER_BINDING_EXPANDED","access_user",userId,
    {managerRoleId:roleId,policy:"PAP-2065-OPERATIONAL-V2",previousPermissionKeys:previousKeys,permissionKeys:nextKeys,expectedRevision:1,revision:2},
    {type:"user",id:userId},now);
  const prev=JSON.stringify(previousKeys),next=JSON.stringify(nextKeys);
  // One atomic D1 batch: validate protected current Founder, exact active role,
  // exact previous ceiling and all current reviewed registry memberships before
  // advancing the pointer. Keep revision-1 rows as history; only rev2 is effective.
  const result=await db.batch([
    db.prepare(`UPDATE access_founder_manager_bindings SET revision=2,last_transition_audit_id=?3
      WHERE founder_user_id=?1 AND manager_role_id=?2 AND status='active' AND revision=1
      AND EXISTS(
        SELECT 1 FROM access_bootstrap_state boot
        JOIN access_users u ON u.id=boot.founder_user_id AND u.status='active'
        JOIN access_role_assignments f ON f.user_id=u.id AND f.role_id=boot.founder_role_id
        JOIN access_roles fr ON fr.id=f.role_id AND fr.status='active' AND fr.role_type='system' AND fr.role_key='founder'
        WHERE u.id=?1 AND f.status='active' AND f.scope_type='GLOBAL' AND f.scope_id IS NULL
          AND f.effective_from<=?4 AND f.effective_until IS NULL)
      AND EXISTS(SELECT 1 FROM access_roles WHERE id=?2 AND role_type='custom' AND status='active')
      AND (SELECT COUNT(*) FROM access_founder_manager_binding_permissions WHERE founder_user_id=?1 AND binding_revision=1)=2
      AND (SELECT COUNT(*) FROM access_founder_manager_binding_permissions cp JOIN access_permissions p ON p.id=cp.permission_id
        WHERE cp.founder_user_id=?1 AND cp.manager_role_id=?2 AND cp.binding_revision=1
        AND p.permission_key IN (SELECT value FROM json_each(?5)))=2
      AND NOT EXISTS(SELECT 1 FROM access_founder_manager_binding_permissions WHERE founder_user_id=?1 AND binding_revision=2)
      AND (SELECT COUNT(*) FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
        WHERE rp.role_id=?2 AND p.permission_key IN (SELECT value FROM json_each(?6)))=5`)
      .bind(userId,roleId,event.id,now,prev,next),
    db.prepare(`INSERT INTO access_founder_manager_binding_permissions
      (founder_user_id,manager_role_id,permission_id,binding_revision)
      SELECT ?1,?2,p.id,2 FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=?2 AND p.permission_key IN (SELECT value FROM json_each(?4))
      AND EXISTS(SELECT 1 FROM access_founder_manager_bindings WHERE founder_user_id=?1 AND manager_role_id=?2
        AND revision=2 AND status='active' AND last_transition_audit_id=?3)`).bind(userId,roleId,event.id,next),
    db.prepare(`INSERT INTO audit_events
      (id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM access_founder_manager_bindings
      WHERE founder_user_id=? AND manager_role_id=? AND revision=2 AND status='active' AND last_transition_audit_id=?)`)
      .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,
        event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,userId,roleId,event.id),
  ]);
  if(Number(result[0]?.meta.changes??0)!==1||Number(result[1]?.meta.changes??0)!==5||Number(result[2]?.meta.changes??0)!==1)
    throw new DomainError({code:ErrorCode.Conflict,message:"Binding revision, role or authority changed",category:"conflict",httpStatus:409});
  return {status:"active",revision:2};
}
