// PAP-2098 / PLT-ATTR. Candidate batch builder, not a runtime/CLI admission path.
// Only an independently authorized, exact-head Staging control plane may call this after F3.
import type { RequestContext } from "../../../../app/request-context";
import { createAuditEvent } from "../../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../../platform/audit/audit-repository";
import { createCanonicalId, parseCanonicalId } from "../../../../platform/ids/canonical-id";
import { permissionRegistryRevision } from "../../../../modules/access-control/application/permission-registry-revision";
import { PERMISSION_REGISTRY } from "../../../../modules/access-control/domain/permission-registry";
import { type planCutover, requireUnchangedCutoverPlan, type CutoverSnapshot } from "./pap2098-custom-attribute-cutover-plan";

export async function prepareCutoverCandidate(db: D1Database, context: RequestContext,
  approved: ReturnType<typeof planCutover>, snapshot: CutoverSnapshot, now: string, admission: {approvalReceipt:string;digest:string;expiresAt:string}) {
  if (context.environment !== "staging" || context.actor?.actorType !== "user" ||
    context.actor.support || context.actor.actorId !== approved.expectedFounderBinding.founderUserId) {
    throw new Error("PAP2098_CONTEXT_NOT_ELIGIBLE");
  }
  if (!Number.isFinite(Date.parse(admission.expiresAt)) || new Date(admission.expiresAt).toISOString() !== admission.expiresAt) {
    throw new Error("PAP2098_INVALID_DATABASE_DEADLINE");
  }
  const plan = requireUnchangedCutoverPlan(approved, PERMISSION_REGISTRY, snapshot, now);
  const r = plan.role, a = plan.expectedAssignment, b = plan.expectedFounderBinding;
  const p = plan.identity.add;
  const roleId = parseCanonicalId<"access_role">(r.id);
  const actorId = parseCanonicalId<"access_user">(b.founderUserId);
  const permissionId = createCanonicalId<"access_permission">();
  const prior = plan.identity.expectedPersistedKeys;
  const revision = await permissionRegistryRevision(PERMISSION_REGISTRY.filter(x => prior.includes(x.key) || x.key === p.key));
  const legacy = plan.retainLegacyIdentities;
  const registryAudit = createAuditEvent(context, "ACCESS_PERMISSION_REGISTRY_CHANGED", "access_permission_registry", null,
    { registryRevision: revision, addedKeys: [p.key], jiraTask: "PAP-2098", approvalReceipt:admission.approvalReceipt, snapshotDigest:admission.digest }, {type:"user",id:actorId}, now);
  const roleAudit = createAuditEvent(context, "ACCESS_ROLE_UPDATED", "access_role", roleId,
    { jiraTask: "PAP-2098", approvalReceipt:admission.approvalReceipt, snapshotDigest:admission.digest, previousPermissionKeys: r.previousPermissionKeys, permissionKeys: r.permissionKeys, assignmentId: a.id }, {type:"user",id:actorId}, now);
  // CAS aborts on a NULL id (NOT NULL) BEFORE any state writes; the D1 batch must be atomic.
  // No unrelated grants are deleted/reinserted.
  const insert = db.prepare(`INSERT INTO access_permissions
    (id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at)
    VALUES (CASE WHEN
      strftime('%Y-%m-%dT%H:%M:%fZ','now') < ?
      AND (SELECT group_concat(permission_key,char(10)) FROM (SELECT permission_key FROM access_permissions ORDER BY permission_key))=?
      AND EXISTS(SELECT 1 FROM access_roles WHERE id=? AND role_key='pino-center-manager-staging' AND role_type='custom' AND status='active' AND updated_at=?)
      AND (SELECT group_concat(permission_key,char(10)) FROM (SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key))=?
      AND (SELECT COUNT(*) FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE p.permission_key IN (?,?))=2
      AND (SELECT COUNT(*) FROM access_role_assignments WHERE role_id=?)=1
      AND EXISTS(SELECT 1 FROM access_role_assignments a JOIN access_users u ON u.id=a.user_id JOIN centers c ON c.id=a.scope_id
        WHERE a.id=? AND a.role_id=? AND a.user_id=? AND a.scope_type='CENTER' AND a.scope_id=? AND c.center_key='can-tho'
         AND a.status='active' AND u.status='active' AND c.status='active' AND a.effective_from=? AND a.effective_until IS ?
         AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?))
      AND EXISTS(SELECT 1 FROM access_founder_manager_bindings WHERE founder_user_id=? AND manager_role_id=? AND status='active' AND revision=1)
      AND (SELECT COUNT(*) FROM access_founder_manager_binding_permissions WHERE binding_revision=2)=0
      AND (SELECT group_concat(permission_key,char(10)) FROM (SELECT p.permission_key FROM access_founder_manager_binding_permissions bp JOIN access_permissions p ON p.id=bp.permission_id WHERE bp.founder_user_id=? AND bp.manager_role_id=? AND bp.binding_revision=1 ORDER BY p.permission_key))=?
      AND EXISTS(SELECT 1 FROM access_bootstrap_state bs JOIN access_users u ON u.id=bs.founder_user_id
        JOIN access_roles fr ON fr.id=bs.founder_role_id JOIN access_role_assignments fa ON fa.role_id=fr.id AND fa.user_id=u.id
        WHERE bs.bootstrap_key='founder-v1' AND u.id=? AND u.status='active' AND fr.role_key='founder' AND fr.role_type='system' AND fr.status='active'
        AND fa.scope_type='GLOBAL' AND fa.scope_id IS NULL AND fa.status='active' AND fa.effective_from<=? AND fa.effective_until IS NULL)
      AND (SELECT COUNT(*) FROM access_permissions WHERE permission_key IN (?,?) AND access_kind='mutation' AND surface_applicability='BO' AND allowed_scopes_json='["CENTER"]' AND contextual_policy IS NULL
      AND ((permission_key=? AND domain='identity') OR (permission_key=? AND domain='student')))=2
      THEN ? ELSE NULL END,?,?,?,?,?,?,?,?,?,?)`).bind(
      admission.expiresAt,prior.join("\n"),roleId,r.expectedUpdatedAt,roleId,r.previousPermissionKeys.join("\n"),...legacy,roleId,
      a.id,roleId,a.userId,a.centerId,a.effectiveFrom,a.effectiveUntil,now,now,
      actorId,roleId,actorId,roleId,b.permissionKeys.join("\n"),actorId,now,...legacy,...legacy,
      permissionId,p.key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,now,now);
  return [
    insert,
    db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id IN (SELECT id FROM access_permissions WHERE permission_key IN (?,?))").bind(roleId,...legacy),
    db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES (?,?,?)").bind(roleId,permissionId,now),
    db.prepare("UPDATE access_roles SET updated_at=? WHERE id=? AND updated_at=?").bind(now,roleId,r.expectedUpdatedAt),
    db.prepare("INSERT INTO access_permission_registry_revisions(registry_revision,source_definition_count,previous_persisted_count,new_persisted_count,added_keys_json,reconciled_at,reconciled_request_id) VALUES (?,?,?,?,?,?,?)")
      .bind(revision,PERMISSION_REGISTRY.length,prior.length,prior.length+1,JSON.stringify([p.key]),now,context.requestId),
    new AuditRepository(db).prepareAppend(registryAudit),
    // The final statement fails atomically if the database clock crossed the
    // deadline after admission. No silent zero-row audit, no extra write.
    db.prepare("INSERT INTO audit_events (id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES (CASE WHEN strftime('%Y-%m-%dT%H:%M:%fZ','now') < ? THEN ? ELSE NULL END,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(admission.expiresAt,roleAudit.id,roleAudit.occurredAt,roleAudit.requestId,roleAudit.actorType,roleAudit.actorId,roleAudit.action,roleAudit.subjectType,roleAudit.subjectId,roleAudit.outcome,roleAudit.environment,JSON.stringify(roleAudit.payload),roleAudit.schemaVersion),
  ];
}
