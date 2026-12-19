import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { parentDisplayName } from "../domain/parent-user";
import { normalizeIntakeParentContact, type IntakeParentContactType } from "../domain/parent-contact-channel";
import { studentDisplayName, validateBirthProfile, type StudentBirthPrecision } from "../domain/student-profile";
import { canonicalEffectiveInstant, conditionalIdentityAudit, identityAudit, mapIdentityError } from "./identity-support";
import { normalizePersonMobile, preparePersonBootstrap } from "./person-actor-bootstrap";

export interface StudentIntakeReplay { idempotencyKeyHash: string; requestFingerprint: string }
export interface CreateStudentIntakeInput extends StudentIntakeReplay {
  displayName: string;
  mobile?: string | null;
  gender?: "MALE" | "FEMALE" | null;
  birthYear: number | null;
  birthMonth: number | null;
  birthDay: number | null;
  birthPrecision: StudentBirthPrecision;
  relationshipType: "PARENT" | "GUARDIAN" | "OTHER";
  effectiveFrom: string;
  existingParentUserId?: CanonicalId<"parent_user"> | null;
  guardianDisplayName?: string | null;
  contactType?: IntakeParentContactType;
  contactValue?: string;
}
export interface StudentIntakeResult {
  studentProfileId: CanonicalId<"student_profile">;
  parentUserId: CanonicalId<"parent_user">;
  guardianRelationshipId: CanonicalId<"guardian_relationship">;
  createdContactIdentifierId: CanonicalId<"parent_contact_identifier"> | null;
  createdContactChannelId?: CanonicalId<"parent_contact_channel"> | null;
  parentReused: boolean;
}
export interface VoidStudentIntakeInput extends StudentIntakeReplay {
  studentProfileId: CanonicalId<"student_profile">;
  expectedStudentVersion: number;
  reason: string;
}
export interface VoidStudentIntakeResult {
  studentProfileId: CanonicalId<"student_profile">;
  studentStatus: "ARCHIVED";
  guardianRelationshipId: CanonicalId<"guardian_relationship">;
  guardianStatus: "ENDED";
  parentUserId: CanonicalId<"parent_user">;
  parentDisposition: "REUSED_UNCHANGED" | "PRESERVED_SHARED" | "ARCHIVED";
  retiredContactCount: number;
}

interface ParentRow { id: string; status: string; person_id: string | null }
interface ReceiptRow { request_fingerprint: string; result_json: string }
interface StudentStateRow { status: string; version: number }
interface GuardianStateRow { student_id: string; parent_user_id: string; status: string; effective_from: string; version: number }
interface ParentStateRow { status: string; version: number }

export class StudentIntakeService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async create(context: RequestContext, input: CreateStudentIntakeInput): Promise<StudentIntakeResult> {
    return this.createInternal(context, input, null);
  }

  /** PAP-1844: independent CENTER-only create; GLOBAL Intake and void are unchanged. */
  async createInCenter(context: RequestContext, input: Omit<CreateStudentIntakeInput, "effectiveFrom"> & { effectiveFrom?: string }, centerId: CanonicalId<"center">, actorUserId: CanonicalId<"access_user">): Promise<StudentIntakeResult> {
    return this.createInternal(context, { ...input, effectiveFrom: input.effectiveFrom ?? this.clock().toISOString() }, { centerId, actorUserId });
  }

  private async createInternal(context: RequestContext, input: CreateStudentIntakeInput, center: { centerId: CanonicalId<"center">; actorUserId: CanonicalId<"access_user"> } | null): Promise<StudentIntakeResult> {
    const scope = center ? "identity.student_intake.create_center" : "identity.student_intake.create";
    const replayed = await this.replay(scope, input);
    if (replayed) return replayed;

    const birth = validateBirthProfile(input, this.clock().getUTCFullYear());
    const displayName = studentDisplayName(input.displayName);
    const gender = input.gender ?? null;
    if (gender !== null && gender !== "MALE" && gender !== "FEMALE") {
      throw new DomainError({ code: ErrorCode.InvalidInput, message: "Student gender must be MALE, FEMALE or null", category: "validation", httpStatus: 400 });
    }
    const effectiveFrom = canonicalEffectiveInstant(input.effectiveFrom, "effectiveFrom");
    const at = this.clock().toISOString();
    const selectedParentId = input.existingParentUserId ?? null;
    if (selectedParentId && (input.guardianDisplayName !== undefined || input.contactType !== undefined || input.contactValue !== undefined)) {
      throw new DomainError({ code: ErrorCode.InvalidInput, message: "Existing Parent selection cannot include new Parent fields", category: "validation", httpStatus: 400 });
    }
    if (!selectedParentId && (!input.contactType || typeof input.contactValue !== "string")) {
      throw new DomainError({ code: ErrorCode.InvalidInput, message: "New Parent contact is required", category: "validation", httpStatus: 400 });
    }
    const contact = selectedParentId ? null : normalizeIntakeParentContact(input.contactType!, input.contactValue!);
    const contactType = contact?.type ?? null;
    const socialContact = contact?.kind === "CHANNEL" ? contact : null;
    const guardianDisplayName = selectedParentId ? null : parentDisplayName(input.guardianDisplayName);
    const normalizedContact = contact?.value ?? null;
    const studentMobile = normalizePersonMobile(input.mobile);

    const existingParent = selectedParentId
      ? await this.db.prepare(`SELECT id,status,person_id FROM parent_user_identity_view WHERE id=? LIMIT 1`).bind(selectedParentId).first<ParentRow>()
      : socialContact ? null : await this.db.prepare(`
          SELECT p.id,p.status,p.person_id FROM parent_user_identity_view p
          JOIN parent_contact_identifiers c ON c.parent_user_id=p.id
          WHERE c.identifier_type=? AND c.normalized_value=? AND c.retired_at IS NULL
          LIMIT 1
        `).bind(contactType, normalizedContact).first<ParentRow>();
    if (selectedParentId && !existingParent) {
      throw new DomainError({ code: ErrorCode.NotFound, message: "Selected Parent was not found", category: "not_found", httpStatus: 404 });
    }
    if (existingParent && !existingParent.person_id) throw new DomainError({ code: ErrorCode.Conflict, message: "Selected Parent must have a canonical Person link before reuse", category: "conflict", httpStatus: 409 });
    if (existingParent && existingParent.status !== "ACTIVE") {
      throw new DomainError({ code: ErrorCode.Conflict, message: selectedParentId ? "Selected Parent is inactive" : "Parent contact belongs to an inactive Parent", category: "conflict", httpStatus: 409 });
    }

    // PAP-1844: Center identity may be created only for one real active Center.
    // Recheck Parent visibility in the atomic Guardian SELECT below; this preflight
    // is for a generic 404/409 rather than leaking an out-of-Center Parent.
    const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
    const parentCenterPredicate = center ? ` AND (
      EXISTS (SELECT 1 FROM parent_center_affiliations pa JOIN centers c ON c.id=pa.center_id AND c.status='active'
        WHERE pa.parent_user_id=p.id AND pa.status='ACTIVE' AND pa.center_id=?)
      OR EXISTS (SELECT 1 FROM guardian_relationships gr JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
        WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=?
          AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)
          AND (EXISTS (SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=?)
            OR EXISTS (SELECT 1 FROM subscriptions su JOIN enrollments en ON en.subscription_id=su.id
              JOIN running_classes rc ON rc.id=en.running_class_id
              WHERE su.student_profile_id=sp.id AND su.lifecycle='ACTIVE' AND en.effective_from_local_date<=?
                AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) AND rc.center_id=?)))
    )` : "";
    const parentCenterArgs = center ? [center.centerId, at, at, center.centerId, localDate, localDate, center.centerId] : [];
    if (center) {
      const active = await this.db.prepare("SELECT 1 AS ok FROM centers WHERE id=? AND status='active'").bind(center.centerId).first();
      if (!active) throw new DomainError({ code: ErrorCode.NotFound, message: "Selected Center is not active", category: "not_found", httpStatus: 404 });
      if (effectiveFrom > at) throw new DomainError({ code: ErrorCode.InvalidInput, message: "Center Intake Guardian must be effective now", category: "validation", httpStatus: 400 });
      if (existingParent) {
        const permitted = await this.db.prepare(`SELECT 1 AS ok FROM parent_user_identity_view p WHERE p.id=? AND p.status='ACTIVE' ${parentCenterPredicate} LIMIT 1`)
          .bind(existingParent.id, ...parentCenterArgs).first();
        if (!permitted) throw new DomainError({ code: selectedParentId ? ErrorCode.NotFound : ErrorCode.Conflict,
          message: "Parent is not eligible in selected Center", category: selectedParentId ? "not_found" : "conflict", httpStatus: selectedParentId ? 404 : 409 });
      }
    }

    const parentMobile = !existingParent && contactType === "PHONE" ? normalizedContact : null;
    const parentUserId = existingParent ? parseCanonicalId<"parent_user">(existingParent.id) : createCanonicalId<"parent_user">();
    const studentProfileId = createCanonicalId<"student_profile">();
    const guardianRelationshipId = createCanonicalId<"guardian_relationship">();
    const statements: D1PreparedStatement[] = [];
    const createdContactIdentifierId = existingParent || socialContact ? null : createCanonicalId<"parent_contact_identifier">();
    const createdContactChannelId = socialContact ? createCanonicalId<"parent_contact_channel">() : null;
    const studentPerson = preparePersonBootstrap(this.db, context, { kind: "STUDENT", actorId: studentProfileId }, at, studentMobile, { fullName: displayName, gender, ...birth });
    const parentPerson = existingParent ? null : preparePersonBootstrap(this.db, context, { kind: "PARENT", actorId: parentUserId }, at, parentMobile, { fullName: guardianDisplayName });

    if (!existingParent) {
      const contactId = createdContactIdentifierId!;
      statements.push(
        this.db.prepare(`INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)`).bind(parentUserId, at, at),
        ...(socialContact ? [this.db.prepare(`INSERT INTO parent_contact_channels(id,parent_user_id,channel_type,contact_value,created_at,retired_at,version) VALUES(?,?,?,?,?,NULL,1)`).bind(createdContactChannelId, parentUserId, socialContact.type, socialContact.value, at)] : [this.db.prepare(`INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) VALUES(?,?,?,?,1,NULL,?,NULL)`).bind(contactId, parentUserId, contactType, normalizedContact, at)]),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.parent_user_created", "parent_user", parentUserId, {}, at)),
        socialContact ? new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.parent_contact_channel_added", "parent_contact_channel", createdContactChannelId!, { parentUserId, channelType: socialContact.type }, at)) : new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.parent_contact_identifier_added", "parent_contact_identifier", contactId, { parentUserId, identifierType: contactType, isPrimary: true }, at)),
        ...(parentPerson?.statements ?? []),
      );
    }

    const parentGuard = existingParent && center ? parentCenterPredicate : "";
    const parentReferenceSql = selectedParentId || socialContact
      ? `(SELECT p.id FROM parent_user_identity_view p WHERE p.id=? AND p.status='ACTIVE' ${parentGuard} LIMIT 1)`
      : `(SELECT p.id FROM parent_user_identity_view p JOIN parent_contact_identifiers c ON c.parent_user_id=p.id WHERE p.id=? AND p.status='ACTIVE' AND c.identifier_type=? AND c.normalized_value=? AND c.retired_at IS NULL ${parentGuard} LIMIT 1)`;
    const parentReferenceArgs = [...(selectedParentId || socialContact ? [parentUserId] : [parentUserId, contactType, normalizedContact]), ...(existingParent && center ? parentCenterArgs : [])];

    const studentInsert = center
      ? this.db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) SELECT ?,'ACTIVE',NULL,?,?,1 FROM centers WHERE id=? AND status='active'")
        .bind(studentProfileId, at, at, center.centerId)
      : this.db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)")
        .bind(studentProfileId, at, at);
    statements.push(
      studentInsert,
      ...studentPerson.statements,
      ...(center ? [
        this.db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version)
          VALUES(?, ?, 'INTAKE', ?, ?, ?, 1)`).bind(studentProfileId, center.centerId, input.idempotencyKeyHash, at, center.actorUserId),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.student_center_affiliation_created", "student_profile", studentProfileId, { centerId: center.centerId, source: "INTAKE" }, at)),
      ] : []),
      new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.student_created", "student_profile", studentProfileId, { birthPrecision: birth.birthPrecision, sourceRegistrationId: null, source: center ? "BO_STUDENT_INTAKE_CENTER" : "BO_STUDENT_INTAKE", ...(center ? { centerId: center.centerId } : {}) }, at)),
      this.db.prepare(`INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,effective_until_exclusive,source_registration_id,created_at,updated_at,version) VALUES(?,?,${parentReferenceSql},?,1,'ACTIVE',?,NULL,NULL,?,?,1)`).bind(guardianRelationshipId, studentProfileId, ...parentReferenceArgs, input.relationshipType, effectiveFrom, at, at),
      new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.guardian_relationship_created", "guardian_relationship", guardianRelationshipId, { studentId: studentProfileId, parentUserId, relationshipType: input.relationshipType, isPrimaryGuardian: true, effectiveFrom, sourceRegistrationId: null, parentSelection: selectedParentId ? "EXPLICIT_EXISTING" : "CONTACT_RESOLUTION" }, at)),
      receipt(this.db, scope, input, studentProfileId, { studentProfileId, parentUserId, guardianRelationshipId, createdContactIdentifierId, ...(createdContactChannelId ? { createdContactChannelId } : {}), parentReused: Boolean(existingParent) }, at),
    );

    try {
      await new D1AtomicWriter(this.db).commit(statements);
    } catch (error) {
      const raced = await this.replay(scope, input);
      if (raced) return raced;
      mapStudentIntakeError(error);
    }
    return { studentProfileId, parentUserId, guardianRelationshipId, createdContactIdentifierId, ...(createdContactChannelId ? { createdContactChannelId } : {}), parentReused: Boolean(existingParent) };
  }


  async voidIntake(context: RequestContext, input: VoidStudentIntakeInput): Promise<VoidStudentIntakeResult> {
    const scope = "identity.student_intake.void";
    const replayed = await this.replayVoid(scope, input);
    if (replayed) return replayed;
    if (!Number.isSafeInteger(input.expectedStudentVersion) || input.expectedStudentVersion < 1 || !input.reason.trim()) {
      throw new DomainError({ code: ErrorCode.InvalidInput, message: "Student intake void input is invalid", category: "validation", httpStatus: 400 });
    }

    const intake = await this.createdIntake(input.studentProfileId);
    if (!intake) intakeVoidConflict("Student was not created by BO Student Intake");
    const student = await this.db.prepare("SELECT status,version FROM student_profile_identity_view WHERE id=?").bind(input.studentProfileId).first<StudentStateRow>();
    if (!student || student.status !== "ACTIVE" || student.version !== input.expectedStudentVersion) intakeVoidConflict("Student intake is no longer voidable");

    const guardian = await this.db.prepare("SELECT student_id,parent_user_id,status,effective_from,version FROM guardian_relationships WHERE id=?").bind(intake.guardianRelationshipId).first<GuardianStateRow>();
    if (!guardian || guardian.student_id !== input.studentProfileId || guardian.parent_user_id !== intake.parentUserId || guardian.status !== "ACTIVE") intakeVoidConflict("Student intake Guardian relationship is no longer voidable");

    const parent = await this.db.prepare("SELECT status,version FROM parent_user_identity_view WHERE id=?").bind(intake.parentUserId).first<ParentStateRow>();
    if (!parent || parent.status !== "ACTIVE") intakeVoidConflict("Student intake Parent is no longer active");

    const at = this.clock().toISOString();
    const [activeSubscriptions, openVisits, activeManualGrants, otherActiveGuardians, activeParentDependencies, totalParentContacts, createdContactActive] = await Promise.all([
      this.count("SELECT count(*) count FROM subscriptions WHERE student_profile_id=? AND lifecycle IN ('DRAFT','ACTIVE')", input.studentProfileId),
      this.count("SELECT count(*) count FROM student_visits WHERE student_profile_id=? AND checked_out_at IS NULL", input.studentProfileId),
      this.count("SELECT count(*) count FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=? AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=g.student_profile_id AND r.variant_id=g.variant_id)", input.studentProfileId),
      this.count("SELECT count(*) count FROM guardian_relationships WHERE parent_user_id=? AND status='ACTIVE' AND id<>?", intake.parentUserId, intake.guardianRelationshipId),
      this.activeParentDependencies(intake.parentUserId, at),
      this.count("SELECT count(*) count FROM parent_contact_identifiers WHERE parent_user_id=?", intake.parentUserId),
      intake.createdContactIdentifierId
        ? this.count("SELECT count(*) count FROM parent_contact_identifiers WHERE id=? AND parent_user_id=? AND retired_at IS NULL", intake.createdContactIdentifierId, intake.parentUserId)
        : Promise.resolve(0),
    ]);
    if (activeSubscriptions || openVisits || activeManualGrants) intakeVoidConflict("Student intake has active operational dependencies");

    const archiveParent = !intake.parentReused
      && intake.createdContactIdentifierId !== null
      && otherActiveGuardians === 0
      && activeParentDependencies === 0
      && totalParentContacts === 1
      && createdContactActive === 1;
    const contacts = archiveParent ? [{ id: intake.createdContactIdentifierId! }] : [];
    const parentDisposition: VoidStudentIntakeResult["parentDisposition"] = intake.parentReused
      ? "REUSED_UNCHANGED"
      : archiveParent ? "ARCHIVED" : "PRESERVED_SHARED";
    const result: VoidStudentIntakeResult = {
      studentProfileId: input.studentProfileId,
      studentStatus: "ARCHIVED",
      guardianRelationshipId: intake.guardianRelationshipId,
      guardianStatus: "ENDED",
      parentUserId: intake.parentUserId,
      parentDisposition,
      retiredContactCount: contacts.length,
    };

    const guardianUntil = new Date(Math.max(Date.parse(at), Date.parse(guardian.effective_from) + 1)).toISOString();
    const guardPredicates = [
      "EXISTS(SELECT 1 FROM student_profile_identity_view WHERE id=? AND status='ACTIVE' AND version=?)",
      "EXISTS(SELECT 1 FROM guardian_relationships WHERE id=? AND student_id=? AND parent_user_id=? AND status='ACTIVE' AND version=?)",
      "NOT EXISTS(SELECT 1 FROM subscriptions WHERE student_profile_id=? AND lifecycle IN ('DRAFT','ACTIVE'))",
      "NOT EXISTS(SELECT 1 FROM student_visits WHERE student_profile_id=? AND checked_out_at IS NULL)",
      "NOT EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=? AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=g.student_profile_id AND r.variant_id=g.variant_id))",
      ...(archiveParent ? [
        "EXISTS(SELECT 1 FROM parent_user_identity_view WHERE id=? AND status='ACTIVE' AND version=?)",
        "NOT EXISTS(SELECT 1 FROM guardian_relationships WHERE parent_user_id=? AND status='ACTIVE' AND id<>?)",
        "NOT EXISTS(SELECT 1 FROM parent_auth_challenges WHERE parent_user_id=? AND consumed_at IS NULL AND cancelled_at IS NULL AND expires_at>?)",
        "NOT EXISTS(SELECT 1 FROM parent_auth_sessions WHERE parent_user_id=? AND revoked_at IS NULL AND expires_at>?)",
        "NOT EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND status='ACTIVE' AND (expires_at IS NULL OR expires_at>?))",
        "NOT EXISTS(SELECT 1 FROM parent_pin_change_sessions WHERE parent_user_id=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>?)",
        "NOT EXISTS(SELECT 1 FROM piner_handoffs WHERE parent_user_id=? AND redeemed_at IS NULL AND expires_at>?)",
        "EXISTS(SELECT 1 FROM parent_contact_identifiers WHERE id=? AND parent_user_id=? AND retired_at IS NULL)",
        "NOT EXISTS(SELECT 1 FROM parent_contact_identifiers WHERE parent_user_id=? AND id<>?)",
      ] : []),
    ];
    const guardArgs: unknown[] = [
      input.studentProfileId, input.expectedStudentVersion,
      intake.guardianRelationshipId, input.studentProfileId, intake.parentUserId, guardian.version,
      input.studentProfileId, input.studentProfileId, input.studentProfileId,
      ...(archiveParent ? [
        intake.parentUserId, parent.version,
        intake.parentUserId, intake.guardianRelationshipId,
        intake.parentUserId, at,
        intake.parentUserId, at,
        intake.parentUserId, at,
        intake.parentUserId, at,
        intake.parentUserId, at,
        intake.createdContactIdentifierId, intake.parentUserId,
        intake.parentUserId, intake.createdContactIdentifierId,
      ] : []),
    ];
    const receiptId = createCanonicalId<"command_receipt">();
    const guardSql = "INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE " + guardPredicates.join(" AND ");
    const guard = this.db.prepare(guardSql).bind(receiptId, scope, input.idempotencyKeyHash, input.requestFingerprint, input.studentProfileId, JSON.stringify(result), at, ...guardArgs);

    // Every mutation in this batch must be authorized by the receipt row created by
    // this exact batch. A concurrent same-key replay may create a different receipt;
    // matching only scope/key/fingerprint would let that foreign receipt authorize
    // stale Parent/contact mutations after our guard predicates stopped matching.
    const receiptExists = "EXISTS(SELECT 1 FROM command_receipts WHERE id=? AND command_scope=? AND idempotency_key_hash=? AND request_fingerprint=?)";
    const receiptArgs = [receiptId, scope, input.idempotencyKeyHash, input.requestFingerprint];
    const statements: D1PreparedStatement[] = [
      guard,
      this.db.prepare("UPDATE guardian_relationships SET status='ENDED',effective_until_exclusive=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND " + receiptExists).bind(guardianUntil, at, intake.guardianRelationshipId, guardian.version, ...receiptArgs),
      this.db.prepare("UPDATE student_profiles SET status='ARCHIVED',updated_at=?,version=version+1 WHERE id=? AND version=? AND " + receiptExists).bind(at, input.studentProfileId, input.expectedStudentVersion, ...receiptArgs),
    ];
    if (archiveParent) {
      statements.push(
        this.db.prepare("UPDATE parent_contact_identifiers SET retired_at=?,is_primary=0 WHERE id=? AND parent_user_id=? AND retired_at IS NULL AND " + receiptExists).bind(at, intake.createdContactIdentifierId, intake.parentUserId, ...receiptArgs),
        this.db.prepare("UPDATE parent_users SET status='ARCHIVED',updated_at=?,version=version+1 WHERE id=? AND version=? AND " + receiptExists).bind(at, intake.parentUserId, parent.version, ...receiptArgs),
      );
    }

    const studentAudit = identityAudit(context, "identity.student_updated", "student_profile", input.studentProfileId, { changedFields: ["status"], beforeStatus: "ACTIVE", afterStatus: "ARCHIVED", reason: input.reason.trim() }, at);
    const guardianAudit = identityAudit(context, "identity.guardian_relationship_ended", "guardian_relationship", intake.guardianRelationshipId, { studentId: input.studentProfileId, parentUserId: intake.parentUserId, effectiveUntilExclusive: guardianUntil, reason: input.reason.trim() }, at);
    const aggregateAudit = identityAudit(context, "identity.student_intake_voided", "student_profile", input.studentProfileId, { reason: input.reason.trim(), guardianRelationshipId: intake.guardianRelationshipId, parentUserId: intake.parentUserId, parentDisposition, retiredContactCount: contacts.length }, at);
    statements.push(
      conditionalIdentityAudit(this.db, studentAudit, receiptExists, receiptArgs),
      conditionalIdentityAudit(this.db, guardianAudit, receiptExists, receiptArgs),
      conditionalIdentityAudit(this.db, aggregateAudit, receiptExists, receiptArgs),
    );
    if (archiveParent) {
      for (const contact of contacts) {
        const contactAudit = identityAudit(context, "identity.parent_contact_identifier_retired", "parent_contact_identifier", parseCanonicalId<"parent_contact_identifier">(contact.id), { parentUserId: intake.parentUserId, reason: input.reason.trim() }, at);
        statements.push(conditionalIdentityAudit(this.db, contactAudit, receiptExists, receiptArgs));
      }
      const parentAudit = identityAudit(context, "identity.parent_user_updated", "parent_user", intake.parentUserId, { beforeStatus: "ACTIVE", afterStatus: "ARCHIVED", reason: input.reason.trim() }, at);
      statements.push(conditionalIdentityAudit(this.db, parentAudit, receiptExists, receiptArgs));
    }

    try {
      await new D1AtomicWriter(this.db).commit(statements);
    } catch (error) {
      const raced = await this.replayVoid(scope, input);
      if (raced) return raced;
      mapStudentIntakeError(error);
    }
    const committed = await this.replayVoid(scope, input);
    if (!committed) intakeVoidConflict("Student intake changed while void was being committed");
    return committed;
  }

  private async createdIntake(studentProfileId: CanonicalId<"student_profile">): Promise<StudentIntakeResult | null> {
    const row = await this.db.prepare("SELECT result_json FROM command_receipts WHERE command_scope='identity.student_intake.create' AND subject_id=? ORDER BY completed_at DESC LIMIT 1").bind(studentProfileId).first<{ result_json: string }>();
    if (!row) return null;
    const value = JSON.parse(row.result_json) as Record<string, unknown>;
    if (String(value.studentProfileId) !== studentProfileId) return null;
    return {
      studentProfileId,
      parentUserId: parseCanonicalId<"parent_user">(String(value.parentUserId)),
      guardianRelationshipId: parseCanonicalId<"guardian_relationship">(String(value.guardianRelationshipId)),
      createdContactIdentifierId: typeof value.createdContactIdentifierId === "string" ? parseCanonicalId<"parent_contact_identifier">(value.createdContactIdentifierId) : null,
      ...(typeof value.createdContactChannelId === "string" ? { createdContactChannelId: parseCanonicalId<"parent_contact_channel">(value.createdContactChannelId) } : {}),
      parentReused: value.parentReused === true,
    };
  }

  private async replayVoid(scope: string, input: VoidStudentIntakeInput): Promise<VoidStudentIntakeResult | null> {
    const row = await this.db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=? LIMIT 1").bind(scope, input.idempotencyKeyHash).first<ReceiptRow>();
    if (!row) return null;
    if (row.request_fingerprint !== input.requestFingerprint) {
      throw new DomainError({ code: ErrorCode.Conflict, message: "Idempotency key was reused with different Student intake void input", category: "conflict", httpStatus: 409 });
    }
    return JSON.parse(row.result_json) as VoidStudentIntakeResult;
  }

  private async activeParentDependencies(parentUserId: CanonicalId<"parent_user">, at: string): Promise<number> {
    const row = await this.db.prepare(`SELECT
      (EXISTS(SELECT 1 FROM parent_auth_challenges WHERE parent_user_id=? AND consumed_at IS NULL AND cancelled_at IS NULL AND expires_at>?)) +
      (EXISTS(SELECT 1 FROM parent_auth_sessions WHERE parent_user_id=? AND revoked_at IS NULL AND expires_at>?)) +
      (EXISTS(SELECT 1 FROM parent_pin_credentials WHERE parent_user_id=? AND status='ACTIVE' AND (expires_at IS NULL OR expires_at>?))) +
      (EXISTS(SELECT 1 FROM parent_pin_change_sessions WHERE parent_user_id=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>?)) +
      (EXISTS(SELECT 1 FROM piner_handoffs WHERE parent_user_id=? AND redeemed_at IS NULL AND expires_at>?)) count`)
      .bind(parentUserId, at, parentUserId, at, parentUserId, at, parentUserId, at, parentUserId, at)
      .first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  private async count(sql: string, ...args: unknown[]): Promise<number> {
    const row = await this.db.prepare(sql).bind(...args).first<{ count: number }>();
    return Number(row?.count ?? 0);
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
      createdContactIdentifierId: typeof value.createdContactIdentifierId === "string" ? parseCanonicalId<"parent_contact_identifier">(value.createdContactIdentifierId) : null,
      ...(typeof value.createdContactChannelId === "string" ? { createdContactChannelId: parseCanonicalId<"parent_contact_channel">(value.createdContactChannelId) } : {}),
      parentReused: value.parentReused === true,
    };
  }
}

function intakeVoidConflict(message: string): never {
  throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 });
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
