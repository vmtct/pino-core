import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PublicRegistrationRepository } from "../../intake/infrastructure/d1/public-registration-repository";
import type { IdentityResolution, GuardianRelationshipKind } from "../domain/models";
import { IdentityRepository } from "../infrastructure/d1/identity-repository";
import { requireEligibleAttendance, type AttendanceEvidencePort } from "./attendance-evidence";

export interface PromoteIdentityInput {
  registrationId: CanonicalId<"public_registration">;
  parent: IdentityResolution<"parent">;
  student: IdentityResolution<"student">;
  relationshipKind: GuardianRelationshipKind;
  attendanceEvidenceReference: string;
}

export class PromotionService {
  constructor(private readonly db: D1Database, private readonly evidencePort: AttendanceEvidencePort) {}
  async promote(context: RequestContext, input: PromoteIdentityInput, now = new Date()): Promise<{ parentId: CanonicalId<"parent">; studentId: CanonicalId<"student">; relationshipId: CanonicalId<"guardian_relationship">; promotionId: CanonicalId<"identity_promotion"> }> {
    const registration = await new PublicRegistrationRepository(this.db).get(input.registrationId);
    if (registration === null || registration.status !== "submitted" || registration.childDateOfBirth === null) throw new DomainError({ code: ErrorCode.RegistrationNotPromotable, message: "The public registration cannot be promoted", category: "conflict", httpStatus: 409 });
    const parentId = input.parent.kind === "reuse" ? input.parent.id : createCanonicalId<"parent">();
    const studentId = input.student.kind === "reuse" ? input.student.id : createCanonicalId<"student">();
    const evidence = requireEligibleAttendance(await this.evidencePort.get(input.attendanceEvidenceReference, studentId), studentId);
    const promotionId = createCanonicalId<"identity_promotion">();
    const relationshipId = createCanonicalId<"guardian_relationship">();
    const occurredAt = now.toISOString();
    const repository = new IdentityRepository(this.db);
    const statements: D1PreparedStatement[] = [repository.prepareClaimRegistration(input.registrationId, promotionId)];
    if (input.parent.kind === "create") {
      statements.push(repository.prepareCreateParent(parentId, input.registrationId, promotionId, occurredAt));
      if (registration.contactPhoneNormalized) statements.push(repository.prepareCreateContact(createCanonicalId<"parent_contact">(), parentId, "phone", registration.contactPhoneNormalized, registration.contactPhone, input.registrationId, promotionId, occurredAt));
      if (registration.contactEmailNormalized) statements.push(repository.prepareCreateContact(createCanonicalId<"parent_contact">(), parentId, "email", registration.contactEmailNormalized, registration.contactEmail, input.registrationId, promotionId, occurredAt));
    }
    if (input.student.kind === "create") statements.push(repository.prepareCreateStudent(studentId, input.registrationId, promotionId, occurredAt));
    statements.push(repository.prepareCreateGuardian(relationshipId, parentId, studentId, input.relationshipKind, input.registrationId, promotionId, occurredAt));
    statements.push(repository.prepareInsertPromotion({ id: promotionId, registrationId: input.registrationId, parentId, studentId, relationshipId, parentResolution: input.parent.kind === "create" ? "created" : "reused", studentResolution: input.student.kind === "create" ? "created" : "reused", evidenceReference: evidence.reference, evidenceType: evidence.type, evidenceProvenance: evidence.provenance, evidenceOccurredAt: evidence.occurredAt, promotedAt: occurredAt }));
    statements.push(repository.prepareFinalizePromotion(input.registrationId, promotionId, occurredAt));
    statements.push(new AuditRepository(this.db).prepareAppendWhenRecordExists(createAuditEvent(context, "identity.promoted", "identity_promotion", promotionId, { registrationId: input.registrationId, parentId, studentId, relationshipId, parentResolution: input.parent.kind, studentResolution: input.student.kind }, undefined, occurredAt), "identity_promotions", promotionId));
    await new D1AtomicWriter(this.db).commit(statements);
    return { parentId, studentId, relationshipId, promotionId };
  }
}
