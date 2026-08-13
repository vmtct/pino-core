import type { CanonicalId } from "../../../../platform/ids/canonical-id";
import type { SqlExecutor } from "../../../../platform/persistence/sql-executor";
import type { GuardianRelationshipKind } from "../../domain/models";

export class IdentityRepository {
  constructor(readonly executor: SqlExecutor) {}

  prepareClaimRegistration(registrationId: CanonicalId<"public_registration">, promotionId: CanonicalId<"identity_promotion">): D1PreparedStatement {
    return this.executor.prepare(`
      UPDATE lead_public_registrations SET promotion_claim_id = ?
      WHERE id = ? AND status = 'submitted' AND promotion_claim_id IS NULL
    `).bind(promotionId, registrationId);
  }

  prepareCreateParent(parentId: CanonicalId<"parent">, registrationId: CanonicalId<"public_registration">, promotionId: CanonicalId<"identity_promotion">, now: string): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO parents (id, display_name, created_at, updated_at)
      SELECT ?, contact_name, ?, ? FROM lead_public_registrations
      WHERE id = ? AND status = 'submitted' AND promotion_claim_id = ?
    `).bind(parentId, now, now, registrationId, promotionId);
  }

  prepareCreateContact(contactId: CanonicalId<"parent_contact">, parentId: CanonicalId<"parent">, kind: "phone" | "email", normalized: string, display: string | null, registrationId: CanonicalId<"public_registration">, promotionId: CanonicalId<"identity_promotion">, now: string): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO parent_contact_identifiers
        (id, parent_id, kind, normalized_value, display_value, is_primary, created_at)
      SELECT ?, ?, ?, ?, ?, 1, ? FROM lead_public_registrations
      WHERE id = ? AND status = 'submitted' AND promotion_claim_id = ?
    `).bind(contactId, parentId, kind, normalized, display, now, registrationId, promotionId);
  }

  prepareCreateStudent(studentId: CanonicalId<"student">, registrationId: CanonicalId<"public_registration">, promotionId: CanonicalId<"identity_promotion">, now: string): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO students (id, display_name, date_of_birth, created_at, updated_at)
      SELECT ?, child_name, child_date_of_birth, ?, ? FROM lead_public_registrations
      WHERE id = ? AND status = 'submitted' AND promotion_claim_id = ? AND child_date_of_birth IS NOT NULL
    `).bind(studentId, now, now, registrationId, promotionId);
  }

  prepareCreateGuardian(relationshipId: CanonicalId<"guardian_relationship">, parentId: CanonicalId<"parent">, studentId: CanonicalId<"student">, kind: GuardianRelationshipKind, registrationId: CanonicalId<"public_registration">, promotionId: CanonicalId<"identity_promotion">, now: string): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO guardian_relationships (id, parent_id, student_id, relationship_kind, granted_at)
      SELECT ?, ?, ?, ?, ? FROM lead_public_registrations
      WHERE id = ? AND status = 'submitted' AND promotion_claim_id = ?
    `).bind(relationshipId, parentId, studentId, kind, now, registrationId, promotionId);
  }

  prepareInsertPromotion(values: {
    id: CanonicalId<"identity_promotion">;
    registrationId: CanonicalId<"public_registration">;
    parentId: CanonicalId<"parent">;
    studentId: CanonicalId<"student">;
    relationshipId: CanonicalId<"guardian_relationship">;
    parentResolution: "created" | "reused";
    studentResolution: "created" | "reused";
    evidenceReference: string;
    evidenceType: string;
    evidenceProvenance: string;
    evidenceOccurredAt: string;
    promotedAt: string;
  }): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO identity_promotions (
        id, public_registration_id, parent_id, student_id, guardian_relationship_id,
        parent_resolution, student_resolution, evidence_reference, evidence_type,
        evidence_provenance, evidence_occurred_at, promoted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(values.id, values.registrationId, values.parentId, values.studentId, values.relationshipId,
      values.parentResolution, values.studentResolution, values.evidenceReference, values.evidenceType,
      values.evidenceProvenance, values.evidenceOccurredAt, values.promotedAt);
  }

  prepareFinalizePromotion(registrationId: CanonicalId<"public_registration">, promotionId: CanonicalId<"identity_promotion">, now: string): D1PreparedStatement {
    return this.executor.prepare(`
      UPDATE lead_public_registrations SET status = 'promoted', promoted_at = ?
      WHERE id = ? AND status = 'submitted' AND promotion_claim_id = ?
    `).bind(now, registrationId, promotionId);
  }

  prepareAddGuardian(id: CanonicalId<"guardian_relationship">, parentId: CanonicalId<"parent">, studentId: CanonicalId<"student">, kind: GuardianRelationshipKind, now: string): D1PreparedStatement {
    return this.executor.prepare(`INSERT INTO guardian_relationships
      (id, parent_id, student_id, relationship_kind, granted_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(id, parentId, studentId, kind, now);
  }

  prepareRevokeGuardian(id: CanonicalId<"guardian_relationship">, now: string, reason: string | null): D1PreparedStatement {
    return this.executor.prepare(`UPDATE guardian_relationships SET revoked_at = ?, revocation_reason = ?
      WHERE id = ? AND revoked_at IS NULL`).bind(now, reason, id);
  }
}

