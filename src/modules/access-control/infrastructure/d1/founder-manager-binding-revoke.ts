// PAP-2025 — Founder Manager binding schema + audited lifecycle (PLT-ACCESS).
// Internal revocation candidate only. No activation, routes or live mutation.
import type { RequestContext } from "../../../../app/request-context";
import { createAuditEvent } from "../../../../platform/audit/audit-factory";
import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import type { AccessPrincipal } from "../../domain/types";

const activeCanonicalFounder = `EXISTS (
  SELECT 1 FROM access_bootstrap_state boot
  JOIN access_users u ON u.id=boot.founder_user_id AND u.status='active'
  JOIN access_role_assignments f ON f.user_id=u.id AND f.role_id=boot.founder_role_id
  JOIN access_roles r ON r.id=f.role_id AND r.role_type='system'
    AND r.role_key='founder' AND r.status='active'
  WHERE u.id=? AND f.status='active' AND f.scope_type='GLOBAL'
    AND f.scope_id IS NULL AND f.effective_from<=? AND f.effective_until IS NULL
)`;

export async function revokeFounderManagerBinding(
  db: D1Database,
  context: RequestContext,
  principal: AccessPrincipal,
  expectedRevision: number,
): Promise<{ revision: number; status: "revoked" }> {
  // Identity must be supplied by the authenticated transport; never a caller-selected user.
  if (context.actor?.actorType !== "user" || context.actor.actorId !== principal.userId ||
    context.actor.subject !== principal.externalSubject || context.actor.support ||
    principal.externalProvider === "support") {
    throw deny();
  }
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
    expectedRevision >= Number.MAX_SAFE_INTEGER) {
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid binding revision",category:"validation",httpStatus:400});
  }
  const at = new Date().toISOString();
  const {userId} = principal;
  const proof = await db.prepare(`SELECT 1 AS present WHERE ${activeCanonicalFounder}`).bind(userId,at).first<{present:number}>();
  if (!proof) throw deny();
  const event=createAuditEvent(context,"ACCESS_FOUNDER_MANAGER_BINDING_REVOKED","access_user",userId,
    {expectedRevision,revision:expectedRevision+1,status:"revoked"},{type:"user",id:userId},at);
  // Audit is conditional on this exact transition's unique event ID in the same batch.
  // A stale revision changes neither the state nor the audit trail.
  const result = await db.batch([
    db.prepare(`UPDATE access_founder_manager_bindings
      SET status='revoked',revision=revision+1,last_transition_audit_id=?,revoked_at=?
      WHERE founder_user_id=? AND revision=? AND status='active' AND ${activeCanonicalFounder}`)
      .bind(event.id,at,userId,expectedRevision,userId,at),
    db.prepare(`INSERT INTO audit_events
      (id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?
      WHERE EXISTS(SELECT 1 FROM access_founder_manager_bindings
        WHERE founder_user_id=? AND revision=? AND status='revoked' AND last_transition_audit_id=?)`)
      .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,userId,expectedRevision+1,event.id),
  ]);
  if (Number(result[0]?.meta.changes ?? 0) !== 1 ||
    Number(result[1]?.meta.changes ?? 0) !== 1) {
    throw new DomainError({code:ErrorCode.Conflict,message:"Binding revision or authority changed",category:"conflict",httpStatus:409});
  }
  return {revision:expectedRevision+1,status:"revoked"};
}
function deny(): DomainError {
  return new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Canonical Founder required",category:"forbidden",httpStatus:403});
}
