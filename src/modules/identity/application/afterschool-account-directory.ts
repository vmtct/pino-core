// PAP-1885 — Parent-linked Afterschool User & PIN, Epic PAP-1832 Piner Identity.
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

type CenterId = CanonicalId<"center">;
type ParentId = CanonicalId<"parent_user">;

interface AccountRow {
  parentId: string;
  parentName: string | null;
  centerName: string;
  verifiedPhone: string | null;
  pinStatus: "REVOKED" | "EXPIRED" | "LOCKED" | "TEMPORARY" | "ACTIVE";
  temporaryPinExpiresAt: string | null;
  updatedAt: string;
}

/**
 * Internal projection. The BO transport must separately authorize the
 * authenticated actor and selected Center before calling it. Only the explicit
 * scoped read opts into the verified unique contact; no verifier or session secret.
 */
export async function readAfterschoolAccountPage(db: D1Database, input: {
  authorizedCenterId: CenterId;
  afterParentId?: ParentId;
  limit?: number;
  asOf?: Date;
  includePhoneDisplay?: true;
}) {
  const centerId = parseCanonicalId<"center">(input.authorizedCenterId);
  const afterParentId = input.afterParentId === undefined ? "" : parseCanonicalId<"parent_user">(input.afterParentId);
  const limit = input.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new DomainError({
      code: ErrorCode.InvalidInput, message: "Account page size must be between 1 and 50",
      category: "validation", httpStatus: 400,
    });
  }

  const at = input.asOf ?? new Date();
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(at);
  const { results } = await db.prepare(`
    WITH scope AS (
      SELECT id AS center_id, display_name AS center_name, ? AS at, ? AS local_date
      FROM centers WHERE id = ? AND status = 'active'
    )
    SELECT parent.id AS parentId, parent.display_name AS parentName, scope.center_name AS centerName,
      (SELECT min(contact.normalized_value)
       FROM parent_contact_identifiers contact
       WHERE contact.parent_user_id = parent.id AND contact.identifier_type = 'PHONE'
         AND contact.is_primary = 1 AND contact.retired_at IS NULL AND contact.verified_at IS NOT NULL
       HAVING count(*) = 1 AND NOT EXISTS (
         SELECT 1 FROM parent_contact_identifiers other
         WHERE other.identifier_type = 'PHONE' AND other.retired_at IS NULL
           AND other.parent_user_id <> parent.id
           AND other.normalized_value IN (
             SELECT verified.normalized_value FROM parent_contact_identifiers verified
             WHERE verified.parent_user_id = parent.id AND verified.identifier_type = 'PHONE'
               AND verified.is_primary = 1 AND verified.retired_at IS NULL AND verified.verified_at IS NOT NULL
           )
       )) AS verifiedPhone,
      CASE WHEN credential.status = 'REVOKED' THEN 'REVOKED'
        WHEN credential.expires_at <= scope.at THEN 'EXPIRED'
        WHEN credential.locked_until > scope.at THEN 'LOCKED'
        WHEN credential.must_change = 1 THEN 'TEMPORARY'
        ELSE 'ACTIVE' END AS pinStatus,
      credential.expires_at AS temporaryPinExpiresAt, credential.updated_at AS updatedAt
    FROM scope
    JOIN parent_user_identity_view parent ON parent.status = 'ACTIVE'
    JOIN parent_pin_credentials credential ON credential.parent_user_id = parent.id
    WHERE parent.id > ?
      AND (EXISTS (
        SELECT 1 FROM parent_center_affiliations affiliation
        WHERE affiliation.parent_user_id = parent.id AND affiliation.center_id = scope.center_id
          AND affiliation.status = 'ACTIVE'
      ) OR EXISTS (
        SELECT 1 FROM guardian_relationships guardian
        JOIN student_profile_identity_view student ON student.id = guardian.student_id AND student.status = 'ACTIVE'
        WHERE guardian.parent_user_id = parent.id AND guardian.status = 'ACTIVE'
          AND guardian.effective_from <= scope.at
          AND (guardian.effective_until_exclusive IS NULL OR guardian.effective_until_exclusive > scope.at)
          AND (EXISTS (
            SELECT 1 FROM student_center_affiliations affiliation
            WHERE affiliation.student_profile_id = student.id AND affiliation.center_id = scope.center_id
          ) OR EXISTS (
            SELECT 1 FROM subscriptions subscription
            JOIN enrollments enrollment ON enrollment.subscription_id = subscription.id
            JOIN running_classes class ON class.id = enrollment.running_class_id
            WHERE subscription.student_profile_id = student.id AND subscription.lifecycle = 'ACTIVE'
              AND class.center_id = scope.center_id
              AND enrollment.effective_from_local_date <= scope.local_date
              AND (enrollment.effective_until_exclusive_local_date IS NULL
                   OR enrollment.effective_until_exclusive_local_date > scope.local_date)
          ))
      ))
    ORDER BY parent.id
    LIMIT ?
  `).bind(at.toISOString(), localDate, centerId, afterParentId, limit + 1).all<AccountRow>();

  const items = results.slice(0, limit).map(({verifiedPhone,...row}) => ({
    maskedPhone:verifiedPhone===null?null:verifiedPhone.length<=4?"••••":verifiedPhone.slice(0,2)+"••••"+verifiedPhone.slice(-2),
    ...(input.includePhoneDisplay&&typeof verifiedPhone==="string"&&/^\+[1-9]\d{6,14}$/.test(verifiedPhone)?{phoneDisplay:verifiedPhone}:{}),
    ...row,
    parentId: parseCanonicalId<"parent_user">(row.parentId),
    // The credential's issued_at is replaced by reset. Use null until the
    // account's original issuance and verified actors have an audit projection.
    createdAt: null,
    createdBy: null,
    updatedBy: null,
  }));
  return { items, nextParentId: results.length > limit ? items.at(-1)?.parentId ?? null : null };
}
