import type { RequestContext } from "../src/app/request-context";
import { isCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

interface TargetRow {
  user_id: string;
  staff_member_id: string;
  assignment_id: string;
  finalization_id: string;
  center_id: string;
  role_id: string;
}

type ExistingOperatorInput = {
  db: D1Database;
  context: RequestContext;
  userId: CanonicalId<"access_user">;
  roleId: CanonicalId<"access_role">;
  centerId: CanonicalId<"center">;
};

// PAP-2444 / PAP-2468: diagnostic prerequisite only. Never submit, approve,
// change intake, provision an operator or grant access from a diagnostic.
// Missing canonical two-stage evidence requires separate authorized provisioning.
export async function ensureRitualStagingOperator(input: ExistingOperatorInput) {
  const { db, context, userId, roleId, centerId } = input;
  if (context.environment !== "staging") throw new Error("STAGING_OPERATOR_ENVIRONMENT_REQUIRED");
  if (![userId, roleId, centerId].every(isCanonicalId)) throw new Error("STAGING_OPERATOR_EXPLICIT_SCOPE_REQUIRED");
  const result = await db.prepare(`
    SELECT u.id user_id, w.id staff_member_id, a.id assignment_id,
           f.finalization_id, c.id center_id, ar.id role_id
    FROM access_users u
    JOIN workforce_staff_members w ON w.id=u.staff_member_id AND w.status='active'
    JOIN access_staff_password_credentials p ON p.user_id=u.id
    JOIN access_role_assignments a ON a.user_id=u.id AND a.role_id=?
      AND a.scope_type='CENTER' AND a.scope_id=? AND a.status='active'
      AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    JOIN access_roles ar ON ar.id=a.role_id AND ar.status='active'
    JOIN centers c ON c.id=a.scope_id AND c.status='active'
    JOIN workforce_staff_registration_finalizations f
      ON f.access_user_id=u.id AND f.staff_member_id=w.id AND f.selected_center_id=c.id
    JOIN workforce_staff_registration_review_receipts rr
      ON rr.receipt_id=f.review_receipt_id AND rr.registration_request_id=f.registration_request_id
      AND rr.selected_center_id=c.id AND rr.decision='APPROVE' AND rr.expected_version=f.expected_version
    JOIN workforce_staff_registration_requests r
      ON r.id=f.registration_request_id AND r.selected_center_id=c.id AND r.status='APPROVED'
      AND r.approved_access_user_id=u.id AND r.approved_staff_member_id=w.id
      AND r.version=f.expected_version+1
    WHERE u.id=? AND u.status='active'
      AND r.consent_recorded_at IS NOT NULL AND r.consent_version IS NOT NULL
      AND (p.locked_until IS NULL OR p.locked_until<=strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      AND (SELECT count(*) FROM access_role_assignments current_grant
        WHERE current_grant.user_id=u.id AND current_grant.role_id=ar.id
          AND current_grant.status='active'
          AND current_grant.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          AND (current_grant.effective_until IS NULL OR current_grant.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')))=1
      AND (SELECT count(*) FROM access_role_permissions rp WHERE rp.role_id=ar.id)=1
      AND EXISTS(SELECT 1 FROM access_role_permissions rp JOIN access_permissions ap ON ap.id=rp.permission_id
        WHERE rp.role_id=ar.id AND ap.permission_key='pinoria.companion.ritual')
    LIMIT 2
  `).bind(roleId, centerId, userId).all<TargetRow>();
  const rows = result.results;
  if (!result.success || rows.length !== 1) throw new Error("STAGING_OPERATOR_CANONICAL_PREREQUISITE_REQUIRED");
  const target = rows[0]!;
  if (target.user_id !== userId || target.center_id !== centerId || target.role_id !== roleId
    || ![target.staff_member_id, target.assignment_id, target.finalization_id].every(isCanonicalId)) {
    throw new Error("STAGING_OPERATOR_CANONICAL_PREREQUISITE_REQUIRED");
  }
  return { target, operatorTransition: "EXISTING" as const };
}
