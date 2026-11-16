// PAP-2025 / PLT-ACCESS. Unmounted candidate: initial operational policy admission.
// The approved policy is supplied by a trusted, reviewed control-plane operation,
// never an arbitrary request body. Generic access.assignRole remains unchanged.
import type { RequestContext } from "../../../../app/request-context";
import { createAuditEvent } from "../../../../platform/audit/audit-factory";
import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../../platform/ids/canonical-id";
import type { AccessPrincipal } from "../../domain/types";
import { getPermissionDefinition } from "../../domain/permission-registry";

// Initial operational policy candidate; further keys require explicit policy review,
// not individual User or Center grants. Sensitive controls are not inferred from role membership.
const eligible = new Set(["student.profile.edit", "student.intake.create_center"]);
export interface ReviewedFounderManagerPolicy {
  founderUserId: CanonicalId<"access_user">;
  managerRoleId: CanonicalId<"access_role">;
  permissionKeys: readonly string[];
  expectedRevision: 0;
}
export async function admitInitialFounderManagerBinding(
  db:D1Database, context:RequestContext, principal:AccessPrincipal, policy:ReviewedFounderManagerPolicy,
):Promise<{revision:1;status:"active"}> {
  if(context.environment==="production" || context.actor?.actorType!=="user" ||
    context.actor.actorId!==principal.userId || context.actor.subject!==principal.externalSubject ||
    context.actor.support || principal.externalProvider==="support" || policy.founderUserId!==principal.userId) {
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Canonical Founder required in non-production",category:"forbidden",httpStatus:403});
  }
  const keys=[...new Set(policy.permissionKeys)].sort();
  if(policy.expectedRevision!==0 || keys.length===0 || keys.length!==policy.permissionKeys.length ||
    keys.some(key=>{const definition=getPermissionDefinition(key);return !eligible.has(key) || !definition ||
      definition.contextualPolicy!==null || definition.allowedScopes.length!==1 || definition.allowedScopes[0]!=="CENTER";})) {
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid reviewed operational policy",category:"validation",httpStatus:400});
  }
  const at=new Date().toISOString(),userId=principal.userId,roleId=policy.managerRoleId;
  const event=createAuditEvent(context,"ACCESS_FOUNDER_MANAGER_BINDING_ADMITTED","access_user",userId,
    {managerRoleId:roleId,permissionKeys:keys,expectedRevision:0,revision:1},{type:"user",id:userId},at);
  const selected=JSON.stringify(keys);
  // One atomic batch. The initial insert is conditioned on current canonical protected
  // Founder, active exact role, and all reviewed keys still present in that role.
  const result=await db.batch([
    db.prepare(`INSERT INTO access_founder_manager_bindings
      (founder_user_id,manager_role_id,status,revision,last_transition_audit_id,revoked_at)
      SELECT ?1,?2,'active',1,?3,NULL
      WHERE EXISTS (
        SELECT 1 FROM access_bootstrap_state boot
        JOIN access_users u ON u.id=boot.founder_user_id AND u.status='active'
        JOIN access_role_assignments f ON f.user_id=u.id AND f.role_id=boot.founder_role_id
        JOIN access_roles fr ON fr.id=f.role_id AND fr.status='active' AND fr.role_type='system' AND fr.role_key='founder'
        WHERE u.id=?1 AND f.status='active' AND f.scope_type='GLOBAL'
          AND f.scope_id IS NULL AND f.effective_from<=?4 AND f.effective_until IS NULL
      ) AND EXISTS(SELECT 1 FROM access_roles WHERE id=?2 AND status='active' AND role_type='custom')
      AND (SELECT COUNT(*) FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
        WHERE rp.role_id=?2 AND p.permission_key IN (SELECT value FROM json_each(?5)))=?6
      AND NOT EXISTS(SELECT 1 FROM access_founder_manager_bindings WHERE founder_user_id=?1)`)
      .bind(userId,roleId,event.id,at,selected,keys.length),
    db.prepare(`INSERT INTO access_founder_manager_binding_permissions
      (founder_user_id,manager_role_id,permission_id,binding_revision)
      SELECT ?1,?2,p.id,1 FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=?2 AND p.permission_key IN (SELECT value FROM json_each(?4))
        AND EXISTS(SELECT 1 FROM access_founder_manager_bindings WHERE founder_user_id=?1
          AND manager_role_id=?2 AND revision=1 AND last_transition_audit_id=?3)`)
      .bind(userId,roleId,event.id,selected),
    db.prepare(`INSERT INTO audit_events
      (id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?
      WHERE EXISTS(SELECT 1 FROM access_founder_manager_bindings WHERE founder_user_id=? AND revision=1 AND last_transition_audit_id=?)`)
      .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,userId,event.id),
  ]);
  if(Number(result[0]?.meta.changes??0)!==1 || Number(result[1]?.meta.changes??0)!==keys.length ||
     Number(result[2]?.meta.changes??0)!==1) {
    throw new DomainError({code:ErrorCode.Conflict,message:"Admission revision, role or authority changed",category:"conflict",httpStatus:409});
  }
  return {revision:1,status:"active"};
}
