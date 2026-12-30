import type { RequestContext } from "./request-context";
import { AccessService } from "../modules/access-control/application/access-service";
import {
  normalizeStaffAccessEmail,
  prepareExistingStaffAccessLinking,
  prepareStaffAccessProvisioning,
  staffAccessScopeResource,
  type StaffAccessAssignmentInput,
} from "../modules/access-control/application/staff-access-provisioning";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { prepareNewStaffPasswordCredential, prepareStaffPasswordMaterial, type PreparedStaffPasswordMaterial } from "../modules/access-control/application/staff-password-service";
import { prepareActiveStaffMemberCommitGuard, prepareStaffRecordCreation } from "../modules/workforce/application/staff-record-creation";
import { WorkforceStaffMemberAccessProofProvider } from "../modules/workforce/application/staff-member-access-proof-provider";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import { commandReplayEvidence } from "../transport/command-replay-evidence";
import { prepareStaffPinoriaIdentity, type StaffPinoriaIdentityChoice } from "./staff-pinoria-identity-provisioning";
import { decryptStaffRegistrationPii, encryptStaffRegistrationPii } from "./staff-registration-pii";
import type { PersonGender } from "../modules/identity/domain/person";
import { StaffRegistrationCenterPolicy, registrationCenter } from "./staff-registration-selected-center-policy";

export interface StaffRegistrationDocumentInput {
  fileName: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  byteSize: number;
  body: ArrayBuffer;
}

export interface StaffRegistrationSubmissionInput {
  // Optional on the wire for a clear validation error from older callers; mandatory at runtime.
  selectedCenterId?: string;
  consentAccepted?: true;
  gender?: PersonGender | null;
  displayLabel: string;
  email: string;
  password: string;
  mobile: string | null;
  dateOfBirth: string | null;
  currentAddress: string | null;
  governmentIdNumber: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountHolder: string | null;
  bankBranch: string | null;
  governmentIdFront: StaffRegistrationDocumentInput | null;
  governmentIdBack: StaffRegistrationDocumentInput | null;
}

export interface StaffRegistrationPublicIntakeState { enabled: boolean; }

export interface StaffRegistrationIntakeState {
  enabled: boolean;
  updatedAt: string | null;
  updatedByUserId: CanonicalId<"access_user"> | null;
  version: number;
}

export interface StaffRegistrationRequest {
  id: CanonicalId<"workforce_staff_registration_request">;
  status: "PENDING";
  displayLabel: string;
  email: string;
  mobile: string | null;
  governmentIdLast4: string | null;
  bankAccountLast4: string | null;
  documents: { front: boolean; back: boolean };
  submittedAt: string;
  version: number;
}

export interface StaffRegistrationApprovalResult {
  registrationRequestId: CanonicalId<"workforce_staff_registration_request">;
  status: "APPROVED";
  staffMemberId: CanonicalId<"staff_member">;
  userId: CanonicalId<"access_user">;
  assignmentIds: CanonicalId<"access_role_assignment">[];
  accessState: "PROVISIONED_PASSWORD_READY" | "LINKED_EXISTING_ACCESS";
  authenticationMethod: "LOCAL_PASSWORD" | "EXISTING_ACCESS";
}

export interface StaffRegistrationRejectionResult {
  registrationRequestId: CanonicalId<"workforce_staff_registration_request">;
  status: "REJECTED";
}

interface RegistrationRow {
  id: string;
  status: string;
  display_label: string;
  email_normalized: string;
  mobile: string | null;
  government_id_last4: string | null;
  bank_account_last4: string | null;
  government_id_front_ready: number;
  government_id_back_ready: number;
  submitted_at: string;
  version: number;
}

interface ReviewReceiptRow {
  registration_request_id: string;
  command_type: "APPROVE" | "REJECT";
  idempotency_key_hash: string;
  request_fingerprint: string;
  result_json: string;
  created_by_user_id: string;
}

export class StaffRegistrationService {
  private readonly access: AccessService;

  constructor(
    private readonly db: D1Database,
    private readonly staffPasswordPepper?: string,
    private readonly registrationPiiKey?: string,
    private readonly documentBucket?: R2Bucket,
  ) {
    this.access = new AccessService(db);
  }

  async intakeState(): Promise<StaffRegistrationIntakeState> {
    const row = await this.db.prepare(`SELECT enabled,updated_at,updated_by_user_id,version
      FROM workforce_staff_registration_intake_settings WHERE singleton_key='staff_registration_intake'`)
      .first<{ enabled: number; updated_at: string; updated_by_user_id: string | null; version: number }>();
    if (!row) return { enabled: false, updatedAt: null, updatedByUserId: null, version: 0 };
    return { enabled: row.enabled === 1, updatedAt: row.updated_at, updatedByUserId: row.updated_by_user_id ? parseCanonicalId<"access_user">(row.updated_by_user_id) : null, version: row.version };
  }

  async listPublicRegistrationCenters(): Promise<Array<{id:string;displayName:string}>> {
    if (!(await this.intakeState()).enabled) return [];
    const rows = await this.db.prepare("SELECT id,display_name FROM centers WHERE status='active' ORDER BY display_name,id").all<{id:string;display_name:string}>();
    return rows.results.map(row => ({id:registrationCenter(row.id),displayName:row.display_name}));
  }

  async publicIntakeState(): Promise<StaffRegistrationPublicIntakeState> {
    return { enabled: (await this.intakeState()).enabled };
  }

  async getIntakeSettings(principal: AccessPrincipal): Promise<StaffRegistrationIntakeState> {
    await this.access.authorizeFounderHo(principal);
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "staff.record.view", {});
    return this.intakeState();
  }

  async setIntakeEnabled(context: RequestContext, principal: AccessPrincipal, enabled: boolean): Promise<StaffRegistrationIntakeState> {
    if (typeof enabled !== "boolean") fail(ErrorCode.InvalidInput, "enabled must be boolean", 400, "validation");
    await this.access.authorizeFounderHo(principal);
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "staff.record.create", {});
    await this.access.authorize(principal, "access.user.manage", {});
    const at = new Date().toISOString();
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO workforce_staff_registration_intake_settings(singleton_key,enabled,updated_at,updated_by_user_id,version)
        VALUES('staff_registration_intake',?,?,?,1)
        ON CONFLICT(singleton_key) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id,version=workforce_staff_registration_intake_settings.version+1`)
        .bind(enabled ? 1 : 0, at, principal.userId),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context, "WORKFORCE_STAFF_REGISTRATION_INTAKE_TOGGLED", "workforce_staff_registration_intake", null, { enabled }, { type: "user", id: principal.userId }, at)),
    ]);
    return this.intakeState();
  }

  async submitPublic(context: RequestContext, input: StaffRegistrationSubmissionInput): Promise<{ status: "PENDING" }> {
    const intake = await this.intakeState();
    if (!intake.enabled) fail(ErrorCode.WorkforceStaffRegistrationClosed, "Staff registration is closed", 403, "forbidden");
    const selectedCenterId = registrationCenter(input.selectedCenterId);
    const active = await this.db.prepare("SELECT 1 present FROM centers WHERE id=? AND status='active'").bind(selectedCenterId).first<{present:number}>();
    if (!active) fail(ErrorCode.CenterInactive, "Selected Center is unavailable", 409, "conflict");
    const displayLabel = requiredText(input.displayLabel, "displayLabel", 160);
    const email = normalizeStaffAccessEmail(input.email);
    const gender = input.gender === undefined ? null : input.gender;
    if (gender !== null && gender !== "MALE" && gender !== "FEMALE") invalid("Invalid Staff registration gender");
    if (!this.staffPasswordPepper) fail(ErrorCode.AccessStaffPasswordConfigurationUnavailable, "Staff password authentication is unavailable", 503, "infrastructure");
    const passwordMaterial = await prepareStaffPasswordMaterial(email, input.password, this.staffPasswordPepper);
    // FE controls required completion. Core accepts partial PII while validating provided values.
    const mobile = optionalText(input.mobile, 64);
    const dateOfBirth = input.dateOfBirth == null || input.dateOfBirth === "" ? null : dateText(input.dateOfBirth);
    const currentAddress = optionalText(input.currentAddress, 500);
    const governmentIdNumber = input.governmentIdNumber == null || input.governmentIdNumber === ""
      ? null : digits(input.governmentIdNumber, "governmentIdNumber", 9, 12);
    const bankName = optionalText(input.bankName, 120);
    const bankAccountNumber = input.bankAccountNumber == null || input.bankAccountNumber === ""
      ? null : accountText(input.bankAccountNumber);
    const bankAccountHolder = optionalText(input.bankAccountHolder, 160);
    const bankBranch = optionalText(input.bankBranch, 160);
    if (input.governmentIdFront) validateRegistrationDocument(input.governmentIdFront);
    if (input.governmentIdBack) validateRegistrationDocument(input.governmentIdBack);
    if (Boolean(input.governmentIdFront) !== Boolean(input.governmentIdBack))
      invalid("If government ID documents are supplied, both sides must be provided");
    const documentsProvided = Boolean(input.governmentIdFront && input.governmentIdBack);
    const consentAccepted = input.consentAccepted;
    if (consentAccepted !== undefined && consentAccepted !== true) invalid("Explicit affirmative consent is required when supplied");
    const hasSensitiveProfile = Boolean(consentAccepted || gender || dateOfBirth || currentAddress || governmentIdNumber || bankName || bankAccountNumber || bankAccountHolder || bankBranch);
    if (hasSensitiveProfile && !this.registrationPiiKey)
      fail(ErrorCode.DatabaseUnavailable, "Staff registration secure encryption is unavailable", 503, "infrastructure");
    if (documentsProvided) {
      if (!this.documentBucket) fail(ErrorCode.DatabaseUnavailable, "Staff registration document storage is unavailable", 503, "infrastructure");
      await assertRegistrationDocumentStorageReady(this.documentBucket);
    }
    const existing = await this.db.prepare(`SELECT id FROM workforce_staff_registration_requests WHERE pending_email_key=? LIMIT 1`)
      .bind(email).first<{ id: string }>();
    if (existing) {
      try {
        await confirmPendingRetryAllowed(this.db, email, intake.version);
      } catch (cause) {
        const currentIntake = await this.intakeState();
        if (!currentIntake.enabled || currentIntake.version !== intake.version) fail(ErrorCode.WorkforceStaffRegistrationClosed, "Staff registration changed while this submission was in progress", 403, "forbidden", cause);
        fail(ErrorCode.DatabaseUnavailable, "Staff registration intake is unavailable", 503, "infrastructure", cause);
      }
      return { status: "PENDING" };
    }
    const id = createCanonicalId<"workforce_staff_registration_request">();
    const piiCiphertext = hasSensitiveProfile && this.registrationPiiKey
      ? await encryptStaffRegistrationPii({ ...(consentAccepted === true ? { consentAccepted: true as const } : {}), gender, dateOfBirth, currentAddress, governmentIdNumber, bankName, bankAccountNumber, bankAccountHolder, bankBranch }, this.registrationPiiKey, id)
      : null;
    if (!documentsProvided) {
      await submitRegistrationWithoutDocuments(this.db, context, id, intake.version, displayLabel, email,
        mobile, passwordMaterial, piiCiphertext, governmentIdNumber?.slice(-4) ?? null,
        bankAccountNumber?.slice(-4) ?? null, new Date().toISOString(), selectedCenterId);
      return { status: "PENDING" };
    }
    const governmentIdFront = input.governmentIdFront!;
    const governmentIdBack = input.governmentIdBack!;
    const bucket = this.documentBucket!;
    const frontDocumentId = createCanonicalId<"workforce_staff_registration_document">();
    const backDocumentId = createCanonicalId<"workforce_staff_registration_document">();
    const at = new Date().toISOString();
    const frontObjectKey = registrationDocumentObjectKey(id, frontDocumentId, "front", governmentIdFront.mimeType);
    const backObjectKey = registrationDocumentObjectKey(id, backDocumentId, "back", governmentIdBack.mimeType);
    try {
      await reserveRegistrationUpload(this.db, id, intake.version, frontObjectKey, backObjectKey, at, selectedCenterId);
    } catch (cause) {
      const currentIntake = await this.intakeState();
      if (!currentIntake.enabled || currentIntake.version !== intake.version) fail(ErrorCode.WorkforceStaffRegistrationClosed, "Staff registration changed while this submission was in progress", 403, "forbidden", cause);
      fail(ErrorCode.DatabaseUnavailable, "Staff registration intake is unavailable", 503, "infrastructure", cause);
    }
    try {
      const front = await prepareRegistrationDocument(bucket, frontObjectKey, governmentIdFront);
      const back = await prepareRegistrationDocument(bucket, backObjectKey, governmentIdBack);
      await finalizeRegistrationUpload(this.db, context, id, intake.version, displayLabel, email, mobile, passwordMaterial, piiCiphertext, governmentIdNumber?.slice(-4) ?? null, bankAccountNumber?.slice(-4) ?? null, frontDocumentId, backDocumentId, {governmentIdFront,governmentIdBack}, front, back, at, selectedCenterId);
      return { status: "PENDING" };
    } catch (cause) {
      const durable = await registrationUploadState(this.db, id);
      if (durable.requestExists) return { status: "PENDING" };
      if (durable.status === "FINALIZED") fail(ErrorCode.DatabaseUnavailable, "Staff registration finalization state is inconsistent", 503, "infrastructure", cause);
      await cleanupRegistrationReservation(this.db, bucket, id);
      const currentIntake = await this.intakeState();
      if (!currentIntake.enabled || currentIntake.version !== intake.version) fail(ErrorCode.WorkforceStaffRegistrationClosed, "Staff registration changed while this submission was in progress", 403, "forbidden", cause);
      const raced = await this.db.prepare(`SELECT id FROM workforce_staff_registration_requests WHERE pending_email_key=? LIMIT 1`).bind(email).first<{ id: string }>();
      if (raced) return { status: "PENDING" };
      fail(ErrorCode.DatabaseUnavailable, "Staff registration intake is unavailable", 503, "infrastructure", cause);
    }
  }

  async listPending(principal: AccessPrincipal): Promise<StaffRegistrationRequest[]> {
    await this.access.authorizeFounderHo(principal);
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "staff.record.view", {});
    const rows = await this.db.prepare(`SELECT r.id,r.status,r.display_label,r.email_normalized,r.mobile,
        r.government_id_last4,r.bank_account_last4,r.submitted_at,r.version,
        EXISTS(SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.side='front') AS government_id_front_ready,
        EXISTS(SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.side='back') AS government_id_back_ready
      FROM workforce_staff_registration_requests r WHERE r.status='PENDING' ORDER BY r.submitted_at,r.id`)
      .all<RegistrationRow>();
    return rows.results.map(mapPending);
  }

  async retryUploadCleanup(principal: AccessPrincipal, limit = 20): Promise<{ examined: number; aborted: number; remaining: number }> {
    await this.access.authorizeFounderHo(principal);
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "staff.record.create", {});
    await this.access.authorize(principal, "access.user.manage", {});
    if (!this.documentBucket) fail(ErrorCode.DatabaseUnavailable, "Staff registration document storage is unavailable", 503, "infrastructure");
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) invalid("cleanup limit must be between 1 and 50");
    const staleBefore = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const rows = await this.db.prepare(`SELECT registration_request_id FROM workforce_staff_registration_upload_reservations
      WHERE status='CLEANUP_REQUIRED' OR (status='UPLOADING' AND updated_at<=?)
      ORDER BY updated_at,registration_request_id LIMIT ?`).bind(staleBefore, limit).all<{ registration_request_id: string }>();
    let aborted = 0;
    for (const row of rows.results) {
      const outcome = await cleanupRegistrationReservation(this.db, this.documentBucket, row.registration_request_id);
      if (outcome === "ABORTED") aborted += 1;
    }
    const remaining = await this.db.prepare(`SELECT count(*) count FROM workforce_staff_registration_upload_reservations WHERE status IN ('UPLOADING','CLEANUP_REQUIRED')`).first<{ count: number }>();
    return { examined: rows.results.length, aborted, remaining: Number(remaining?.count ?? 0) };
  }

  async approve(
    context: RequestContext,
    principal: AccessPrincipal,
    requestId: CanonicalId<"workforce_staff_registration_request">,
    input: { idempotencyKey: string; assignments: StaffAccessAssignmentInput[]; pinoriaIdentity: StaffPinoriaIdentityChoice; existingStaffMemberId?: CanonicalId<"staff_member">; centerReview?: { centerId: CanonicalId<"center">; expectedVersion: number } },
  ): Promise<StaffRegistrationApprovalResult> {
    if (!Array.isArray(input.assignments) || input.assignments.length === 0) {
      fail(ErrorCode.WorkforceStaffAccessRoleRequired, "At least one explicit role is required", 400, "validation");
    }
    const centerPolicy = new StaffRegistrationCenterPolicy(this.db, this.access);
    const scoped = input.centerReview;
    let scopedRoleKeys: readonly string[]|"pa-staff" = [];
    if (scoped) {
      await centerPolicy.requireReviewTarget(principal, scoped.centerId, requestId);
      if (!Number.isSafeInteger(scoped.expectedVersion) || scoped.expectedVersion < 1) invalid("Expected registration version is required");
      if (input.pinoriaIdentity.mode !== "CREATE_STAFF_ONLY_PERSON") fail(ErrorCode.AccessPermissionDenied, "Center review cannot link existing Learner identity", 403, "forbidden");
      scopedRoleKeys = await centerPolicy.requireStaffAssignment(scoped.centerId, input.assignments, input.existingStaffMemberId);
    } else {
      await this.access.authorizeFounderHo(principal);
      await this.access.authorizeSurface(principal, "BO", {});
      await this.access.authorize(principal, "staff.record.create", {});
      await this.access.authorize(principal, "access.user.manage", {});
      for (const assignment of input.assignments) {
        await this.access.authorize(principal, "access.role.assign", staffAccessScopeResource(assignment.scopeType, assignment.scopeId));
      }
    }

    const evidence = await commandReplayEvidence({
      method: "POST",
      path: `workforce/staff-registration-requests/${requestId}/approve`,
      idempotencyKey: input.idempotencyKey,
      body: {
        actorUserId: principal.userId,
        registrationRequestId: requestId,
        assignments: input.assignments,
        pinoriaIdentity: input.pinoriaIdentity,
        ...(scoped ? { centerReview: scoped } : {}),
        ...(input.existingStaffMemberId ? { existingStaffMemberId: input.existingStaffMemberId } : {}),
      },
    });
    const replay = await this.findReceipt(evidence.idempotencyKeyHash);
    if (replay) return this.replayApproval(replay, evidence.requestFingerprint, principal.userId, requestId);

    const request = await this.pending(requestId);
    if (scoped && request.version !== scoped.expectedVersion) fail(ErrorCode.Conflict, "Staff registration version changed", 409, "conflict");
    const at = new Date().toISOString();
    const assignmentIds = input.assignments.map(() => createCanonicalId<"access_role_assignment">());
    const linkingExisting = Boolean(input.existingStaffMemberId);
    // PAP-2444: the existing Founder GLOBAL approval can review a Center-selected request.
    // Its Workforce relationship comes from the persisted intake Center, never an Access grant.
    let founderSelectedCenter: CanonicalId<"center"> | null = null;
    if (!scoped && !linkingExisting && (context.environment === "staging" || context.environment === "development")) {
      const selected = await this.db.prepare("SELECT r.selected_center_id,c.status AS center_status FROM workforce_staff_registration_requests r LEFT JOIN centers c ON c.id=r.selected_center_id WHERE r.id=? AND r.status='PENDING' AND r.version=?")
        .bind(requestId, request.version).first<{ selected_center_id: string | null; center_status: string | null }>();
      if (!selected) fail(ErrorCode.Conflict, "Staff registration version changed", 409, "conflict");
      // Historical requests without an explicit intake Center are not backfilled.
      if (selected.selected_center_id !== null) {
        founderSelectedCenter = registrationCenter(selected.selected_center_id);
        if (selected.center_status !== "active") fail(ErrorCode.CenterInactive, "Selected Center is unavailable", 409, "conflict");
      }
    }
    let staffMemberId: CanonicalId<"staff_member">;
    let userId: CanonicalId<"access_user">;
    let accessStatements: D1PreparedStatement[];
    let setupStatements: D1PreparedStatement[];
    let postAccessStatements: D1PreparedStatement[] = [];
    let authenticationMethod: StaffRegistrationApprovalResult["authenticationMethod"];
    let accessState: StaffRegistrationApprovalResult["accessState"];

    if (input.existingStaffMemberId) {
      staffMemberId = input.existingStaffMemberId;
      const staffMemberProof = await new WorkforceStaffMemberAccessProofProvider(this.db).getProof(staffMemberId);
      if (!staffMemberProof) fail(ErrorCode.WorkforceStaffMemberNotFound, "StaffMember not found", 404, "not_found");
      const linked = await prepareExistingStaffAccessLinking(this.db, context, principal, {
        staffMemberProof,
        email: request.email,
        assignments: input.assignments,
      }, assignmentIds, at);
      userId = linked.userId;
      setupStatements = [prepareActiveStaffMemberCommitGuard(this.db, staffMemberId)];
      accessStatements = linked.statements;
      authenticationMethod = "EXISTING_ACCESS";
      accessState = "LINKED_EXISTING_ACCESS";
    } else {
      const passwordMaterial = await this.pendingPasswordMaterial(requestId, request.email);
      staffMemberId = createCanonicalId<"staff_member">();
      userId = createCanonicalId<"access_user">();
      const staff = prepareStaffRecordCreation(this.db, context, principal, {
        displayLabel: request.displayLabel,
        email: request.email,
        ...(request.mobile ? { mobile: request.mobile } : {}),
        personBootstrap: false,
      }, staffMemberId, at);
      const access = await prepareStaffAccessProvisioning(this.db, context, principal, {
        staffMemberId,
        email: request.email,
        assignments: input.assignments,
      }, { userId, assignmentIds }, at);
      const credential = prepareNewStaffPasswordCredential(this.db, userId, passwordMaterial, at);
      setupStatements = [
        ...staff.statements,
        prepareActiveStaffMemberCommitGuard(this.db, staffMemberId),
      ];
      accessStatements = access.statements;
      postAccessStatements = [
        credential,
        new AuditRepository(this.db).prepareAppend(createAuditEvent(
          context,
          "ACCESS_STAFF_PASSWORD_PROVISIONED",
          "access_user",
          userId,
          { authenticationMethod: "LOCAL_PASSWORD", credentialVersion: 1 },
          { type: "user", id: principal.userId },
          at,
        )),
      ];
      authenticationMethod = "LOCAL_PASSWORD";
      accessState = "PROVISIONED_PASSWORD_READY";
    }
    // PAP-2488: the exact immutable submitted evidence initializes only a newly created Staff Person.
    const original = await this.pendingOriginalGender(requestId, request.version);
    const identity = await prepareStaffPinoriaIdentity(this.db, context, staffMemberId, input.pinoriaIdentity, at, {
      fullName: request.displayLabel,
      mobile: request.mobile,
      gender: original.gender,
    });
    const result: StaffRegistrationApprovalResult = {
      registrationRequestId: requestId,
      status: "APPROVED",
      staffMemberId,
      userId,
      assignmentIds,
      accessState,
      authenticationMethod,
    };

    // PAP-2444: the explicit selected-Center approval creates the separate Workforce affiliation.
    // Scoped review already forbids linking an existing Staff; never infer a legacy membership from Access.
    const membershipCenter = scoped?.centerId ?? founderSelectedCenter;
    const centerMembership = membershipCenter && !linkingExisting ? {
      id: createCanonicalId<"staff_center_membership">(), centerId: membershipCenter,
    } : null;
    const statements: D1PreparedStatement[] = [
      ...(scoped ? [centerPolicy.prepareReviewCommitGuard(principal, scoped.centerId, requestId, scoped.expectedVersion, {roleId:input.assignments[0]!.roleId, permissionKeys:scopedRoleKeys})] : []),
      ...setupStatements,
      ...identity.statements,
      ...(centerMembership ? [scoped ? this.db.prepare(
        "INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) " +
        "VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT',?,?,?,?,?)",
      ).bind(centerMembership.id,staffMemberId,centerMembership.centerId,requestId,at,principal.userId,at,principal.userId) : this.db.prepare(
        // A drifted request/Center yields NULL, violating the canonical NOT NULL membership fence.
        // This rolls back the whole original approval batch, not just the affiliation.
        "INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) " +
        "VALUES(?,?,(SELECT c.id FROM workforce_staff_registration_requests r JOIN centers c ON c.id=r.selected_center_id AND c.status='active' WHERE r.id=? AND r.status='PENDING' AND r.version=? AND r.selected_center_id=?),'ACTIVE','AUTHORIZED_ASSIGNMENT',?,?,?,?,?)",
      ).bind(centerMembership.id,staffMemberId,requestId,request.version,centerMembership.centerId,requestId,at,principal.userId,at,principal.userId)] : []),
      ...accessStatements,
      ...postAccessStatements,
      this.reviewReceiptGuard(requestId, "APPROVE", evidence.idempotencyKeyHash, evidence.requestFingerprint, result, principal.userId, context.requestId, at, original),
      this.db.prepare(`UPDATE workforce_staff_registration_requests SET
        status='APPROVED',pending_email_key=NULL,reviewed_at=?,reviewed_by_user_id=?,
        approved_staff_member_id=?,approved_access_user_id=?,password_hash=NULL,password_salt=NULL,password_kdf=NULL,password_iterations=NULL,password_pepper_version=NULL,version=version+1
        WHERE id=? AND status='PENDING'`)
        .bind(at, principal.userId, staffMemberId, userId, requestId),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,
        "WORKFORCE_STAFF_REGISTRATION_APPROVED",
        "workforce_staff_registration_request",
        requestId,
        { staffMemberId, userId, assignmentIds, linkingExisting, ...(membershipCenter ? {centerId:membershipCenter} : {}), ...(centerMembership ? {centerMembershipId:centerMembership.id} : {}) },
        { type: "user", id: principal.userId },
        at,
      )),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        { requestId: context.requestId, environment: context.environment },
        "WORKFORCE_STAFF_ONBOARDED",
        "staff_member",
        staffMemberId,
        { commandType: linkingExisting ? "APPROVE_STAFF_REGISTRATION_LINK_EXISTING_ACCESS" : "APPROVE_STAFF_REGISTRATION_WITH_ACCESS", registrationRequestId: requestId, userId, assignmentIds },
        { type: "user", id: principal.userId },
        at,
      )),
    ];

    try {
      await new D1AtomicWriter(this.db).commit(statements);
      return result;
    } catch (cause) {
      const raced = await this.findReceipt(evidence.idempotencyKeyHash);
      if (scoped) await centerPolicy.requireReviewTarget(principal, scoped.centerId, requestId);
      else await this.access.authorizeFounderHo(principal);
      if (raced) return this.replayApproval(raced, evidence.requestFingerprint, principal.userId, requestId);
      return this.throwReviewedOrPersistenceConflict(requestId, cause);
    }
  }

  async reject(
    context: RequestContext,
    principal: AccessPrincipal,
    requestId: CanonicalId<"workforce_staff_registration_request">,
    input: { idempotencyKey: string; reason: string; centerReview?: {centerId: CanonicalId<"center">; expectedVersion: number} },
  ): Promise<StaffRegistrationRejectionResult> {
    const centerPolicy = new StaffRegistrationCenterPolicy(this.db, this.access);
    const scoped = input.centerReview;
    if (scoped) {
      await centerPolicy.requireReviewTarget(principal, scoped.centerId, requestId);
      if (!Number.isSafeInteger(scoped.expectedVersion) || scoped.expectedVersion < 1) invalid("Expected registration version is required");
    } else {
      await this.access.authorizeFounderHo(principal);
      await this.access.authorizeSurface(principal, "BO", {});
      await this.access.authorize(principal, "staff.record.create", {});
      await this.access.authorize(principal, "access.user.manage", {});
    }
    const reason = requiredText(input.reason, "reason", 500);
    const evidence = await commandReplayEvidence({
      method: "POST",
      path: `workforce/staff-registration-requests/${requestId}/reject`,
      idempotencyKey: input.idempotencyKey,
      body: { actorUserId: principal.userId, registrationRequestId: requestId, reason, ...(scoped ? {centerReview:scoped} : {}) },
    });
    const replay = await this.findReceipt(evidence.idempotencyKeyHash);
    if (replay) return this.replayRejection(replay, evidence.requestFingerprint, principal.userId, requestId);
    const pending = await this.pending(requestId);
    if (scoped && pending.version !== scoped.expectedVersion) fail(ErrorCode.Conflict, "Staff registration version changed", 409, "conflict");

    const at = new Date().toISOString();
    const result: StaffRegistrationRejectionResult = { registrationRequestId: requestId, status: "REJECTED" };
    try {
      await new D1AtomicWriter(this.db).commit([
        ...(scoped ? [centerPolicy.prepareReviewCommitGuard(principal, scoped.centerId, requestId, scoped.expectedVersion)] : []),
        this.reviewReceiptGuard(requestId, "REJECT", evidence.idempotencyKeyHash, evidence.requestFingerprint, result, principal.userId, context.requestId, at),
        this.db.prepare(`UPDATE workforce_staff_registration_requests SET
          status='REJECTED',pending_email_key=NULL,reviewed_at=?,reviewed_by_user_id=?,rejection_reason='REJECTED_BY_AUTHORIZED_REVIEWER',password_hash=NULL,password_salt=NULL,password_kdf=NULL,password_iterations=NULL,password_pepper_version=NULL,version=version+1
          WHERE id=? AND status='PENDING'`).bind(at, principal.userId, requestId),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(
          context,
          "WORKFORCE_STAFF_REGISTRATION_REJECTED",
          "workforce_staff_registration_request",
          requestId,
          { status: "REJECTED", ...(scoped ? {centerId:scoped.centerId} : {}) },
          { type: "user", id: principal.userId },
          at,
        )),
      ]);
      return result;
    } catch (cause) {
      const raced = await this.findReceipt(evidence.idempotencyKeyHash);
      if (scoped) await centerPolicy.requireReviewTarget(principal, scoped.centerId, requestId);
      else await this.access.authorizeFounderHo(principal);
      if (raced) return this.replayRejection(raced, evidence.requestFingerprint, principal.userId, requestId);
      return this.throwReviewedOrPersistenceConflict(requestId, cause);
    }
  }

  private async pending(id: CanonicalId<"workforce_staff_registration_request">): Promise<StaffRegistrationRequest> {
    const row = await this.db.prepare(`SELECT id,status,display_label,email_normalized,mobile,submitted_at,version
      FROM workforce_staff_registration_requests WHERE id=?`).bind(id).first<RegistrationRow>();
    if (!row) fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff registration request was not found", 404, "not_found");
    if (row.status !== "PENDING") fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff registration request is already reviewed", 409, "conflict");
    return mapPending(row);
  }

  private async pendingOriginalGender(id: CanonicalId<"workforce_staff_registration_request">, version: number): Promise<{ version: number; ciphertext: string | null; gender: PersonGender | null }> {
    const row = await this.db.prepare("SELECT pii_ciphertext FROM workforce_staff_registration_requests WHERE id=? AND status='PENDING' AND version=?")
      .bind(id, version).first<{ pii_ciphertext: string | null }>();
    if (!row) fail(ErrorCode.Conflict, "Staff registration version changed", 409, "conflict");
    if (row.pii_ciphertext === null) return { version, ciphertext: null, gender: null };
    if (!this.registrationPiiKey) fail(ErrorCode.DatabaseUnavailable, "Staff registration secure encryption is unavailable", 503, "infrastructure");
    try {
      const original = await decryptStaffRegistrationPii(row.pii_ciphertext, this.registrationPiiKey, id);
      return { version, ciphertext: row.pii_ciphertext, gender: original.gender ?? null };
    } catch {
      fail(ErrorCode.DatabaseUnavailable, "Staff registration original evidence is unavailable", 503, "infrastructure");
    }
  }

  private async pendingPasswordMaterial(id: CanonicalId<"workforce_staff_registration_request">, email: string): Promise<PreparedStaffPasswordMaterial> {
    const row = await this.db.prepare(`SELECT password_hash,password_salt,password_kdf,password_iterations,password_pepper_version FROM workforce_staff_registration_requests WHERE id=? AND status='PENDING'`).bind(id).first<{ password_hash:string|null; password_salt:string|null; password_kdf:string|null; password_iterations:number|null; password_pepper_version:number|null }>();
    if (!row || !row.password_hash || !row.password_salt || row.password_kdf !== "PBKDF2_SHA256" || !row.password_iterations || row.password_pepper_version !== 1) receiptIntegrity();
    return { loginIdentifier: normalizeStaffAccessEmail(email), passwordHash: row.password_hash, passwordSalt: row.password_salt, kdf: "PBKDF2_SHA256", iterations: row.password_iterations, pepperVersion: 1 };
  }

  private reviewReceiptGuard(
    requestId: CanonicalId<"workforce_staff_registration_request">,
    commandType: "APPROVE" | "REJECT",
    idempotencyKeyHash: string,
    requestFingerprint: string,
    result: unknown,
    actorUserId: CanonicalId<"access_user">,
    requestContextId: CanonicalId<"request">,
    at: string,
    original?: { version: number; ciphertext: string | null },
  ): D1PreparedStatement {
    const evidenceGuard = original ? " AND version=? AND pii_ciphertext IS ?" : "";
    return this.db.prepare(`INSERT INTO workforce_staff_registration_review_commands(
      id,registration_request_id,command_type,idempotency_key_hash,request_fingerprint,result_json,created_by_user_id,request_id,created_at
    ) VALUES(?,(SELECT id FROM workforce_staff_registration_requests WHERE id=? AND status='PENDING'${evidenceGuard}),?,?,?,?,?,?,?)`)
      .bind(createCanonicalId<"workforce_staff_registration_review_command">(), requestId, ...(original ? [original.version, original.ciphertext] : []), commandType, idempotencyKeyHash, requestFingerprint, JSON.stringify(result), actorUserId, requestContextId, at);
  }

  private async findReceipt(idempotencyKeyHash: string): Promise<ReviewReceiptRow | null> {
    return this.db.prepare(`SELECT registration_request_id,command_type,idempotency_key_hash,request_fingerprint,result_json,created_by_user_id
      FROM workforce_staff_registration_review_commands WHERE idempotency_key_hash=?`)
      .bind(idempotencyKeyHash).first<ReviewReceiptRow>();
  }

  private async replayApproval(
    receipt: ReviewReceiptRow,
    fingerprint: string,
    actorUserId: CanonicalId<"access_user">,
    requestId: CanonicalId<"workforce_staff_registration_request">,
  ): Promise<StaffRegistrationApprovalResult> {
    this.validateReceipt(receipt, "APPROVE", fingerprint, actorUserId, requestId);
    const result = JSON.parse(receipt.result_json) as StaffRegistrationApprovalResult;
    if (result.status !== "APPROVED" || result.registrationRequestId !== requestId || !result.userId || !result.staffMemberId) receiptIntegrity();
    if (result.authenticationMethod === "LOCAL_PASSWORD") {
      const credential = await this.db.prepare(`SELECT 1 present FROM access_staff_password_credentials WHERE user_id=? LIMIT 1`).bind(result.userId).first<{ present: number }>();
      if (!credential) receiptIntegrity();
    } else if (result.authenticationMethod === "EXISTING_ACCESS") {
      const linked = await this.db.prepare(`SELECT 1 present FROM access_users WHERE id=? AND staff_member_id=? LIMIT 1`).bind(result.userId, result.staffMemberId).first<{ present: number }>();
      if (!linked) receiptIntegrity();
    } else receiptIntegrity();
    return result;
  }

  private replayRejection(
    receipt: ReviewReceiptRow,
    fingerprint: string,
    actorUserId: CanonicalId<"access_user">,
    requestId: CanonicalId<"workforce_staff_registration_request">,
  ): StaffRegistrationRejectionResult {
    this.validateReceipt(receipt, "REJECT", fingerprint, actorUserId, requestId);
    const result = JSON.parse(receipt.result_json) as StaffRegistrationRejectionResult;
    if (result.status !== "REJECTED" || result.registrationRequestId !== requestId) receiptIntegrity();
    return result;
  }

  private validateReceipt(
    receipt: ReviewReceiptRow,
    commandType: "APPROVE" | "REJECT",
    fingerprint: string,
    actorUserId: CanonicalId<"access_user">,
    requestId: CanonicalId<"workforce_staff_registration_request">,
  ): void {
    if (receipt.command_type !== commandType || receipt.request_fingerprint !== fingerprint
      || receipt.created_by_user_id !== actorUserId || receipt.registration_request_id !== requestId) {
      fail(ErrorCode.WorkforceStaffOnboardingIdempotencyConflict, "Idempotency key was already used for a different registration review", 409, "conflict");
    }
  }

  private async throwReviewedOrPersistenceConflict(
    requestId: CanonicalId<"workforce_staff_registration_request">,
    cause: unknown,
  ): Promise<never> {
    const reviewed = await this.db.prepare(`SELECT command_type FROM workforce_staff_registration_review_commands WHERE registration_request_id=?`)
      .bind(requestId).first<{ command_type: string }>();
    if (reviewed) fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff registration request is already reviewed", 409, "conflict", cause);
    const text = String(cause).toLowerCase();
    if (text.includes("unique") || text.includes("constraint") || text.includes("foreign key")) {
      fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff registration approval conflicts with canonical state", 409, "conflict", cause);
    }
    fail(ErrorCode.DatabaseUnavailable, "Staff registration persistence is unavailable", 503, "infrastructure", cause);
  }
}

function mapPending(row: RegistrationRow): StaffRegistrationRequest {
  return {
    id: parseCanonicalId<"workforce_staff_registration_request">(row.id),
    status: "PENDING",
    displayLabel: row.display_label,
    email: row.email_normalized,
    mobile: row.mobile,
    governmentIdLast4: row.government_id_last4,
    bankAccountLast4: row.bank_account_last4,
    documents: { front: row.government_id_front_ready === 1, back: row.government_id_back_ready === 1 },
    submittedAt: row.submitted_at,
    version: row.version,
  };
}


function requiredText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") invalid(`${field} is required`);
  const result = value.trim();
  if (!result || result.length > max) invalid(`${field} is invalid`);
  return result;
}

function optionalText(value: unknown, max: number): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") invalid("Optional field is invalid");
  const result = value.trim();
  if (!result) return null;
  if (result.length > max) invalid("Optional field is invalid");
  return result;
}

function dateText(value: unknown): string {
  const result = requiredText(value, "dateOfBirth", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) invalid("dateOfBirth is invalid");
  return result;
}

function digits(value: unknown, field: string, min: number, max: number): string {
  const result = requiredText(value, field, max);
  if (!new RegExp(`^\\d{${min},${max}}$`).test(result)) invalid(`${field} is invalid`);
  return result;
}

function accountText(value: unknown): string {
  const result = requiredText(value, "bankAccountNumber", 34).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9.-]{4,34}$/.test(result)) invalid("bankAccountNumber is invalid");
  return result;
}

function validateRegistrationDocument(input: StaffRegistrationDocumentInput): void {
  if (!input || typeof input !== "object") invalid("government ID document is required");
  if (!(["image/jpeg", "image/png", "image/webp"] as const).includes(input.mimeType)) invalid("government ID document type is invalid");
  if (!Number.isInteger(input.byteSize) || input.byteSize < 1 || input.byteSize > 5 * 1024 * 1024 || input.body.byteLength !== input.byteSize) invalid("government ID document size is invalid");
  if (!input.fileName?.trim() || input.fileName.trim().length > 180) invalid("government ID document name is invalid");
}

async function assertRegistrationDocumentStorageReady(bucket: R2Bucket): Promise<void> {
  try {
    await bucket.head("staff-registration/.healthcheck");
  } catch (cause) {
    fail(ErrorCode.DatabaseUnavailable, "Staff registration secure storage is unavailable", 503, "infrastructure", cause);
  }
}

async function confirmPendingRetryAllowed(db: D1Database, email: string, intakeVersion: number): Promise<void> {
  await new D1AtomicWriter(db).commit([
    db.prepare(`INSERT INTO workforce_staff_registration_intake_settings(singleton_key,enabled,updated_at,version)
      SELECT 'staff_registration_intake',2,'',1 WHERE NOT EXISTS (
        SELECT 1 FROM workforce_staff_registration_intake_settings s
        JOIN workforce_staff_registration_requests r ON r.pending_email_key=? AND r.status='PENDING'
        WHERE s.singleton_key='staff_registration_intake' AND s.enabled=1 AND s.version=?
      )`).bind(email, intakeVersion),
  ]);
}

async function reserveRegistrationUpload(db: D1Database, requestId: string, intakeVersion: number, frontObjectKey: string, backObjectKey: string, at: string, selectedCenterId: CanonicalId<"center">): Promise<void> {
  await new D1AtomicWriter(db).commit([
    db.prepare(`INSERT INTO workforce_staff_registration_upload_reservations(registration_request_id,status,intake_settings_version,front_object_key,back_object_key,created_at,updated_at,selected_center_id)
      SELECT ?,'UPLOADING',?,?,?,?,?,? FROM workforce_staff_registration_intake_settings
      WHERE singleton_key='staff_registration_intake' AND enabled=1 AND version=?`)
      .bind(requestId, intakeVersion, frontObjectKey, backObjectKey, at, at, selectedCenterId, intakeVersion),
    registrationReservationStateGuard(db, requestId, 'UPLOADING', intakeVersion),
  ]);
}

function registrationReservationStateGuard(db: D1Database, requestId: string, status: 'UPLOADING' | 'FINALIZED', intakeVersion: number): D1PreparedStatement {
  return db.prepare(`INSERT INTO workforce_staff_registration_intake_settings(singleton_key,enabled,updated_at,version)
    SELECT 'staff_registration_intake',2,'',1 WHERE NOT EXISTS (
      SELECT 1 FROM workforce_staff_registration_upload_reservations
      WHERE registration_request_id=? AND status=? AND intake_settings_version=?
    )`).bind(requestId, status, intakeVersion);
}

async function finalizeRegistrationUpload(
  db: D1Database, context: RequestContext, requestId: CanonicalId<"workforce_staff_registration_request">, intakeVersion: number,
  displayLabel: string, email: string, mobile: string | null, passwordMaterial: PreparedStaffPasswordMaterial, piiCiphertext: string | null, governmentIdLast4: string | null, bankAccountLast4: string | null,
  frontDocumentId: CanonicalId<"workforce_staff_registration_document">, backDocumentId: CanonicalId<"workforce_staff_registration_document">,
  input: {governmentIdFront:StaffRegistrationDocumentInput;governmentIdBack:StaffRegistrationDocumentInput},
  front: { objectKey: string; sha256: string; byteSize: number; etag: string }, back: { objectKey: string; sha256: string; byteSize: number; etag: string }, at: string, selectedCenterId: CanonicalId<"center">,
): Promise<void> {
  await new D1AtomicWriter(db).commit([
    db.prepare(`UPDATE workforce_staff_registration_upload_reservations SET status='FINALIZED',updated_at=?,finalized_at=?
      WHERE registration_request_id=? AND status='UPLOADING' AND intake_settings_version=?
        AND EXISTS (SELECT 1 FROM workforce_staff_registration_intake_settings WHERE singleton_key='staff_registration_intake' AND enabled=1 AND version=?)`)
      .bind(at, at, requestId, intakeVersion, intakeVersion),
    registrationReservationStateGuard(db, requestId, 'FINALIZED', intakeVersion),
    db.prepare(`INSERT INTO workforce_staff_registration_requests(
      id,status,display_label,email_normalized,mobile,password_hash,password_salt,password_kdf,password_iterations,password_pepper_version,pii_ciphertext,pii_key_version,government_id_last4,bank_account_last4,pending_email_key,submitted_at,version,selected_center_id
    ) VALUES(?,'PENDING',?,?,?,?,?,?,?,?,?,1,?,?,?,?,1,?)`).bind(requestId, displayLabel, email, mobile, passwordMaterial.passwordHash, passwordMaterial.passwordSalt, passwordMaterial.kdf, passwordMaterial.iterations, passwordMaterial.pepperVersion, piiCiphertext, governmentIdLast4, bankAccountLast4, email, at, selectedCenterId),
    registrationDocumentInsert(db, requestId, frontDocumentId, "front", input.governmentIdFront, front, at),
    registrationDocumentInsert(db, requestId, backDocumentId, "back", input.governmentIdBack, back, at),
    new AuditRepository(db).prepareAppend(createAuditEvent(context, "WORKFORCE_STAFF_REGISTRATION_SUBMITTED", "workforce_staff_registration_request", requestId, { status: "PENDING", centerId:selectedCenterId, governmentIdStored: true, bankingStored: bankAccountLast4 !== null }, undefined, at)),
  ]);
}

async function submitRegistrationWithoutDocuments(
  db:D1Database,context:RequestContext,requestId:CanonicalId<"workforce_staff_registration_request">,
  intakeVersion:number,displayLabel:string,email:string,mobile:string|null,
  passwordMaterial:PreparedStaffPasswordMaterial,piiCiphertext:string|null,
  governmentIdLast4:string|null,bankAccountLast4:string|null,at:string,selectedCenterId:CanonicalId<"center">,
):Promise<void>{
  await new D1AtomicWriter(db).commit([
    db.prepare(`INSERT INTO workforce_staff_registration_requests(
      id,status,display_label,email_normalized,mobile,password_hash,password_salt,password_kdf,
      password_iterations,password_pepper_version,pii_ciphertext,pii_key_version,
      government_id_last4,bank_account_last4,pending_email_key,submitted_at,version,selected_center_id
    ) SELECT ?,'PENDING',?,?,?,?,?,?,?,?,?,1,?,?,?,?,1,?
      FROM workforce_staff_registration_intake_settings
      WHERE singleton_key='staff_registration_intake' AND enabled=1 AND version=?`).bind(
      requestId,displayLabel,email,mobile,passwordMaterial.passwordHash,passwordMaterial.passwordSalt,
      passwordMaterial.kdf,passwordMaterial.iterations,passwordMaterial.pepperVersion,piiCiphertext,
      governmentIdLast4,bankAccountLast4,email,at,selectedCenterId,intakeVersion),
    db.prepare(`INSERT INTO workforce_staff_registration_intake_settings(singleton_key,enabled,updated_at,version)
      SELECT 'staff_registration_intake',2,'',1 WHERE NOT EXISTS (
        SELECT 1 FROM workforce_staff_registration_requests WHERE id=? AND status='PENDING'
      )`).bind(requestId),
    new AuditRepository(db).prepareAppend(createAuditEvent(context,
      "WORKFORCE_STAFF_REGISTRATION_SUBMITTED","workforce_staff_registration_request",requestId,
      {status:"PENDING",centerId:selectedCenterId,governmentIdStored:false,bankingStored:bankAccountLast4!==null},
      undefined,at)),
  ]);
}

async function registrationUploadState(db: D1Database, requestId: string): Promise<{ status: "UPLOADING" | "FINALIZED" | "ABORTED" | "CLEANUP_REQUIRED"; frontObjectKey: string; backObjectKey: string; requestExists: boolean }> {
  try {
    const row = await db.prepare(`SELECT u.status,u.front_object_key,u.back_object_key,
      EXISTS(SELECT 1 FROM workforce_staff_registration_requests r WHERE r.id=u.registration_request_id) request_exists
      FROM workforce_staff_registration_upload_reservations u WHERE u.registration_request_id=?`).bind(requestId)
      .first<{ status: "UPLOADING" | "FINALIZED" | "ABORTED" | "CLEANUP_REQUIRED"; front_object_key: string; back_object_key: string; request_exists: number }>();
    if (!row) fail(ErrorCode.DatabaseUnavailable, "Staff registration upload reservation is unavailable", 503, "infrastructure");
    return { status: row.status, frontObjectKey: row.front_object_key, backObjectKey: row.back_object_key, requestExists: row.request_exists === 1 };
  } catch (cause) {
    if (cause instanceof DomainError) throw cause;
    fail(ErrorCode.DatabaseUnavailable, "Staff registration upload state is unavailable", 503, "infrastructure", cause);
  }
}

async function cleanupRegistrationReservation(db: D1Database, bucket: R2Bucket, requestId: string): Promise<"FINALIZED" | "ABORTED" | "CLEANUP_REQUIRED"> {
  let state = await registrationUploadState(db, requestId);
  if (state.requestExists || state.status === "FINALIZED") return "FINALIZED";
  if (state.status === "ABORTED") return "ABORTED";
  const markedAt = new Date().toISOString();
  await db.prepare(`UPDATE workforce_staff_registration_upload_reservations SET status='CLEANUP_REQUIRED',updated_at=?
    WHERE registration_request_id=? AND status IN ('UPLOADING','CLEANUP_REQUIRED')
      AND NOT EXISTS (SELECT 1 FROM workforce_staff_registration_requests WHERE id=?)`).bind(markedAt, requestId, requestId).run();
  state = await registrationUploadState(db, requestId);
  if (state.requestExists || state.status === "FINALIZED") return "FINALIZED";
  if (state.status !== "CLEANUP_REQUIRED") fail(ErrorCode.DatabaseUnavailable, "Staff registration cleanup state could not be secured", 503, "infrastructure");
  const deleted = await Promise.allSettled([bucket.delete(state.frontObjectKey), bucket.delete(state.backObjectKey)]);
  if (!deleted.every((result) => result.status === "fulfilled")) return "CLEANUP_REQUIRED";
  await db.prepare(`UPDATE workforce_staff_registration_upload_reservations SET status='ABORTED',updated_at=?
    WHERE registration_request_id=? AND status='CLEANUP_REQUIRED'
      AND NOT EXISTS (SELECT 1 FROM workforce_staff_registration_requests WHERE id=?)`).bind(new Date().toISOString(), requestId, requestId).run();
  state = await registrationUploadState(db, requestId);
  return state.requestExists || state.status === "FINALIZED" ? "FINALIZED" : state.status === "ABORTED" ? "ABORTED" : "CLEANUP_REQUIRED";
}

function registrationDocumentObjectKey(requestId: string, documentId: string, side: "front" | "back", mimeType: StaffRegistrationDocumentInput["mimeType"]): string {
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/png" ? "png" : "webp";
  return `staff-registration/${requestId}/government-id/${documentId}-${side}.${extension}`;
}

async function prepareRegistrationDocument(bucket: R2Bucket, objectKey: string, input: StaffRegistrationDocumentInput) {
  const digest = await crypto.subtle.digest("SHA-256", input.body);
  const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const object = await bucket.put(objectKey, input.body, { httpMetadata: { contentType: input.mimeType, cacheControl: "private, no-store" }, customMetadata: { sha256 } });
  return { objectKey, sha256, byteSize: object.size, etag: object.httpEtag };
}

function registrationDocumentInsert(db: D1Database, requestId: string, documentId: string, side: "front" | "back", input: StaffRegistrationDocumentInput, stored: { objectKey: string; sha256: string; byteSize: number; etag: string }, at: string): D1PreparedStatement {
  return db.prepare(`INSERT INTO workforce_staff_registration_documents(
    id,registration_request_id,document_kind,side,object_key,mime_type,byte_size,sha256,etag,created_at
  ) VALUES(?,?,'government_id',?,?,?,?,?,?,?)`).bind(documentId, requestId, side, stored.objectKey, input.mimeType, stored.byteSize, stored.sha256, stored.etag, at);
}

function receiptIntegrity(): never {
  fail(ErrorCode.WorkforceStaffOnboardingReceiptIntegrity, "Stored registration review receipt failed integrity validation", 500, "internal");
}

function invalid(message: string): never {
  fail(ErrorCode.InvalidInput, message, 400, "validation");
}

function fail(
  code: (typeof ErrorCode)[keyof typeof ErrorCode],
  message: string,
  httpStatus: number,
  category: "validation" | "not_found" | "conflict" | "forbidden" | "infrastructure" | "internal",
  cause?: unknown,
): never {
  throw new DomainError({ code, message, httpStatus, category, cause });
}
