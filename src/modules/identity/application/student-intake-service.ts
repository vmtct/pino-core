import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { normalizeParentContact, parentDisplayName, type ParentContactIdentifierType } from "../domain/parent-user";
import { studentDisplayName, validateBirthProfile, type StudentBirthPrecision } from "../domain/student-profile";
import { canonicalEffectiveInstant, identityAudit, mapIdentityError } from "./identity-support";

export interface StudentIntakeReplay { idempotencyKeyHash: string; requestFingerprint: string }
export interface CreateStudentIntakeInput extends StudentIntakeReplay {
  displayName: string;
  birthYear: number | null;
  birthMonth: number | null;
  birthDay: number | null;
  birthPrecision: StudentBirthPrecision;
  guardianDisplayName?: string | null;
  contactType: ParentContactIdentifierType;
  contactValue: string;
  relationshipType: "PARENT" | "GUARDIAN" | "OTHER";
  effectiveFrom: string;
}
export interface StudentIntakeResult {
  studentProfileId: CanonicalId<"student_profile">;
  parentUserId: CanonicalId<"parent_user">;
  guardianRelationshipId: CanonicalId<"guardian_relationship">;
  parentReused: boolean;
}

interface ParentRow { id: string; status: string }
interface ReceiptRow { request_fingerprint: string; result_json: string }

export class StudentIntakeService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async create(context: RequestContext, input: CreateStudentIntakeInput): Promise<StudentIntakeResult> {
    const scope = "identity.student_intake.create";
    const replayed = await this.replay(scope, input);
    if (replayed) return replayed;

    const birth = validateBirthProfile(input, this.clock().getUTCFullYear());
    const displayName = studentDisplayName(input.displayName);
    const guardianDisplayName = parentDisplayName(input.guardianDisplayName);
    const normalizedContact = normalizeParentContact(input.contactType, input.contactValue);
    const effectiveFrom = canonicalEffectiveInstant(input.effectiveFrom, "effectiveFrom");
    const at = this.clock().toISOString();

    const existingParent = await this.db.prepare(`
      SELECT p.id,p.status FROM parent_users p
      JOIN parent_contact_identifiers c ON c.parent_user_id=p.id
      WHERE c.identifier_type=? AND c.normalized_value=? AND c.retired_at IS NULL
      LIMIT 1
    `).bind(input.contactType, normalizedContact).first<ParentRow>();
    if (existingParent && existingParent.status !== "ACTIVE") {
      throw new DomainError({ code: ErrorCode.Conflict, message: "Parent contact belongs to an inactive Parent", category: "conflict", httpStatus: 409 });
    }

    const parentUserId = existingParent ? parseCanonicalId<"parent_user">(existingParent.id) : createCanonicalId<"parent_user">();
    const studentProfileId = createCanonicalId<"student_profile">();
    const guardianRelationshipId = createCanonicalId<"guardian_relationship">();
    const statements: D1PreparedStatement[] = [];

    if (!existingParent) {
      const contactId = createCanonicalId<"parent_contact_identifier">();
      statements.push(
        this.db.prepare(`INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)`).bind(parentUserId, guardianDisplayName, at, at),
        this.db.prepare(`INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) VALUES(?,?,?,?,1,NULL,?,NULL)`).bind(contactId, parentUserId, input.contactType, normalizedContact, at),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.parent_user_created", "parent_user", parentUserId, {}, at)),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.parent_contact_identifier_added", "parent_contact_identifier", contactId, { parentUserId, identifierType: input.contactType, isPrimary: true }, at)),
      );
    }

    statements.push(
      this.db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version) VALUES(?,?,?,?,?,?,'ACTIVE',NULL,?,?,1)`).bind(studentProfileId, displayName, birth.birthYear, birth.birthMonth, birth.birthDay, birth.birthPrecision, at, at),
      new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.student_created", "student_profile", studentProfileId, { birthPrecision: birth.birthPrecision, sourceRegistrationId: null, source: "BO_STUDENT_INTAKE" }, at)),
      this.db.prepare(`INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,effective_until_exclusive,source_registration_id,created_at,updated_at,version) VALUES(?,?,(SELECT p.id FROM parent_users p JOIN parent_contact_identifiers c ON c.parent_user_id=p.id WHERE p.id=? AND p.status='ACTIVE' AND c.identifier_type=? AND c.normalized_value=? AND c.retired_at IS NULL LIMIT 1),?,1,'ACTIVE',?,NULL,NULL,?,?,1)`).bind(guardianRelationshipId, studentProfileId, parentUserId, input.contactType, normalizedContact, input.relationshipType, effectiveFrom, at, at),
      new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.guardian_relationship_created", "guardian_relationship", guardianRelationshipId, { studentId: studentProfileId, parentUserId, relationshipType: input.relationshipType, isPrimaryGuardian: true, effectiveFrom, sourceRegistrationId: null }, at)),
      receipt(this.db, scope, input, studentProfileId, { studentProfileId, parentUserId, guardianRelationshipId, parentReused: Boolean(existingParent) }, at),
    );

    try {
      await new D1AtomicWriter(this.db).commit(statements);
    } catch (error) {
      const raced = await this.replay(scope, input);
      if (raced) return raced;
      mapStudentIntakeError(error);
    }
    return { studentProfileId, parentUserId, guardianRelationshipId, parentReused: Boolean(existingParent) };
  }

  private async replay(scope: string, input: StudentIntakeReplay): Promise<StudentIntakeResult | null> {
    const row = await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=? LIMIT 1`).bind(scope, input.idempotencyKeyHash).first<ReceiptRow>();
    if (!row) return null;
    if (row.request_fingerprint !== input.requestFingerprint) {
      throw new DomainError({ code: ErrorCode.Conflict, message: "Idempotency key was reused with different Student intake input", category: "conflict", httpStatus: 409 });
    }
    const value = JSON.parse(row.result_json) as Record<string, unknown>;
    return {
      studentProfileId: parseCanonicalId<"student_profile">(String(value.studentProfileId)),
      parentUserId: parseCanonicalId<"parent_user">(String(value.parentUserId)),
      guardianRelationshipId: parseCanonicalId<"guardian_relationship">(String(value.guardianRelationshipId)),
      parentReused: value.parentReused === true,
    };
  }
}

function mapStudentIntakeError(error: unknown): never {
  if (String(error).includes("NOT NULL constraint failed: guardian_relationships.parent_user_id")) {
    throw new DomainError({ code: ErrorCode.Conflict, message: "Parent contact ownership changed during Student intake", category: "conflict", httpStatus: 409, cause: error });
  }
  mapIdentityError(error);
}

function receipt(db: D1Database, scope: string, input: StudentIntakeReplay, subjectId: CanonicalId, result: Record<string, unknown>, at: string): D1PreparedStatement {
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(), scope, input.idempotencyKeyHash, input.requestFingerprint, subjectId, JSON.stringify(result), at);
}
