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
import { createCanonicalId, isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import { commandReplayEvidence } from "../transport/command-replay-evidence";
import { prepareStaffPinoriaIdentity, type StaffPinoriaIdentityChoice } from "./staff-pinoria-identity-provisioning";
import { decryptStaffRegistrationPii, encryptStaffRegistrationPii } from "./staff-registration-pii";
import { eligibleRegistrationStaffRole, StaffRegistrationCenterPolicy, registrationCenter } from "./staff-registration-selected-center-policy";

const STAFF_REGISTRATION_CONSENT_VERSION = "staff-registration-v1";

export interface StaffRegistrationDocumentInput {
  fileName: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  byteSize: number;
  body: ArrayBuffer;
}

export interface StaffRegistrationSubmissionInput {
  // Optional for the preserved global intake; Center-specific links bind a verified selected Center.
  selectedCenterId?: string;
  // Trusted control-plane attestation from the public route after its required consent checkbox validates.
  consentAccepted?: boolean;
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

export interface StaffRegistrationDossier {
  requestId: CanonicalId<"workforce_staff_registration_request">;
  centerId: CanonicalId<"center">;
  status: "PENDING";
  version: number;
  displayLabel: string;
  email: string;
  mobile: string | null;
  submittedAt: string;
  personal: { dateOfBirth: string | null; currentAddress: string | null };
  governmentId: { number: string | null; last4: string | null };
  bank: { name: string | null; accountNumber: string | null; accountHolder: string | null; branch: string | null; last4: string | null };
  consent: { recordedAt: string; version: string } | null;
  documents: Array<{ id: CanonicalId<"workforce_staff_registration_document">; side: "front" | "back"; mimeType: string; byteSize: number; sha256: string; createdAt: string }>;
}

export interface StaffRegistrationCenterReviewResult {
  registrationRequestId: CanonicalId<"workforce_staff_registration_request">;
  receiptId: CanonicalId<"workforce_staff_registration_request">;
  selectedCenterId: CanonicalId<"center">;
  decision: "APPROVE" | "REJECT";
  expectedVersion: number;
  dossierSha256: string;
  status: "PENDING_FOR_FOUNDER" | "REJECTED";
}

interface RegistrationDossierRow {
  id: string; selected_center_id: string | null; status: string; display_label: string;
  email_normalized: string; mobile: string | null; pii_ciphertext: string | null;
  government_id_last4: string | null; bank_account_last4: string | null;
  consent_recorded_at: string | null; consent_version: string | null;
  submitted_at: string; version: number;
}
interface RegistrationDocumentRow {
  id: string; registration_request_id: string; side: "front" | "back";
  object_key: string; mime_type: string; byte_size: number; sha256: string; etag: string; created_at: string;
}
interface CenterReviewReceiptRow {
  receipt_id: string; registration_request_id: string; selected_center_id: string;
  decision: "APPROVE" | "REJECT"; expected_version: number; dossier_sha256: string;
  reason: string | null; idempotency_key_hash: string; request_fingerprint: string;
  result_json: string; reviewed_by_user_id: string; request_id: string; created_at: string;
}
interface FinalizationReceiptRow extends CenterReviewReceiptRow {
  role_id: string; staff_member_id: string; access_user_id: string;
  finalization_id: string; review_receipt_id: string; expected_version: number;
  idempotency_key_hash: string; request_fingerprint: string; result_json: string;
  finalized_by_user_id: string; created_at: string;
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
    if (input.consentAccepted !== true) invalid("Affirmative consent is required before submitting a staff registration");
    const selectedCenterId = input.selectedCenterId == null ? null : registrationCenter(input.selectedCenterId);
    if (selectedCenterId) {
      const active = await this.db.prepare("SELECT 1 present FROM centers WHERE id=? AND status='active'").bind(selectedCenterId).first<{present:number}>();
      if (!active) fail(ErrorCode.CenterInactive, "Selected Center is unavailable", 409, "conflict");
    }
    const displayLabel = requiredText(input.displayLabel, "displayLabel", 160);
    const email = normalizeStaffAccessEmail(input.email);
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
    const hasSensitiveProfile = Boolean(dateOfBirth || currentAddress || governmentIdNumber || bankName || bankAccountNumber || bankAccountHolder || bankBranch);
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
      ? await encryptStaffRegistrationPii({ dateOfBirth, currentAddress, governmentIdNumber, bankName, bankAccountNumber, bankAccountHolder, bankBranch }, this.registrationPiiKey, id)
      : null;
    const at = new Date().toISOString();
    if (!documentsProvided) {
      await submitRegistrationWithoutDocuments(this.db, context, id, intake.version, displayLabel, email,
        mobile, passwordMaterial, piiCiphertext, governmentIdNumber?.slice(-4) ?? null,
        bankAccountNumber?.slice(-4) ?? null, at, selectedCenterId, STAFF_REGISTRATION_CONSENT_VERSION);
      return { status: "PENDING" };
    }
    const governmentIdFront = input.governmentIdFront!;
    const governmentIdBack = input.governmentIdBack!;
    const bucket = this.documentBucket!;
    const frontDocumentId = createCanonicalId<"workforce_staff_registration_document">();
    const backDocumentId = createCanonicalId<"workforce_staff_registration_document">();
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
      await finalizeRegistrationUpload(this.db, context, id, intake.version, displayLabel, email, mobile, passwordMaterial, piiCiphertext, governmentIdNumber?.slice(-4) ?? null, bankAccountNumber?.slice(-4) ?? null, frontDocumentId, backDocumentId, {governmentIdFront,governmentIdBack}, front, back, at, selectedCenterId, STAFF_REGISTRATION_CONSENT_VERSION);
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
      FROM workforce_staff_registration_requests r WHERE r.status='PENDING' AND r.selected_center_id IS NULL ORDER BY r.submitted_at,r.id`)
      .all<RegistrationRow>();
    return rows.results.map(mapPending);
  }

  async listCenterReviewQueue(principal: AccessPrincipal, centerInput: unknown) {
    const centerId = await new StaffRegistrationCenterPolicy(this.db, this.access).authorize(principal, centerInput);
    const rows = await this.db.prepare(`SELECT r.id,r.display_label,r.submitted_at,r.version
      FROM workforce_staff_registration_requests r
      WHERE r.selected_center_id=? AND r.status='PENDING'
        AND NOT EXISTS(SELECT 1 FROM workforce_staff_registration_review_receipts rr WHERE rr.registration_request_id=r.id)
      ORDER BY r.submitted_at,r.id LIMIT 100`).bind(centerId)
      .all<{ id:string; display_label:string; submitted_at:string; version:number }>();
    return rows.results.map(row => {
      if (!isCanonicalId(row.id) || !Number.isSafeInteger(row.version) || row.version < 1) receiptIntegrity();
      return { id: parseCanonicalId<"workforce_staff_registration_request">(row.id), centerId,
        displayLabel: row.display_label, submittedAt: row.submitted_at, version: row.version };
    });
  }

  async getCenterDossier(context: RequestContext, principal: AccessPrincipal, centerInput: unknown,
    requestId: CanonicalId<"workforce_staff_registration_request">): Promise<StaffRegistrationDossier> {
    const centerId = await new StaffRegistrationCenterPolicy(this.db, this.access).requireReviewTarget(principal, centerInput, requestId);
    await this.requireUnreviewedCenterRequest(requestId, centerId);
    const dossier = await this.loadDossier(requestId, centerId, undefined);
    await this.requireUnreviewedCenterRequest(requestId,centerId);
    await new AuditRepository(this.db).prepareAppend(createAuditEvent(context,
      "WORKFORCE_STAFF_REGISTRATION_DOSSIER_VIEWED", "workforce_staff_registration_request", requestId,
      { centerId, version: dossier.version, categories: ["personal", "government_id", "bank", "consent", "government_id_documents"] },
      { type: "user", id: principal.userId }, new Date().toISOString())).run();
    return dossier;
  }

  async getCenterDocument(context: RequestContext, principal: AccessPrincipal, centerInput: unknown,
    requestId: CanonicalId<"workforce_staff_registration_request">,
    documentId: CanonicalId<"workforce_staff_registration_document">): Promise<{ id: CanonicalId<"workforce_staff_registration_document">; side: "front" | "back"; mimeType: string; byteSize: number; sha256: string; bytes: ArrayBuffer }> {
    const centerId = await new StaffRegistrationCenterPolicy(this.db, this.access).requireReviewTarget(principal, centerInput, requestId);
    await this.requireUnreviewedCenterRequest(requestId, centerId);
    const row = await this.db.prepare(`SELECT d.id,d.registration_request_id,d.side,d.object_key,d.mime_type,d.byte_size,d.sha256,d.etag,d.created_at
      FROM workforce_staff_registration_documents d
      JOIN workforce_staff_registration_requests r ON r.id=d.registration_request_id
      WHERE d.id=? AND d.registration_request_id=? AND r.selected_center_id=? AND r.status='PENDING'
      LIMIT 1`).bind(documentId, requestId, centerId).first<RegistrationDocumentRow>();
    if (!row || row.object_key !== registrationDocumentObjectKey(requestId, documentId, row.side, row.mime_type as StaffRegistrationDocumentInput["mimeType"] )) {
      if (!row) fail(ErrorCode.WorkforceStaffDocumentNotFound, "Staff registration document was not found", 404, "not_found");
      fail(ErrorCode.WorkforceStaffDocumentIntegrityError, "Staff registration document reference is invalid", 500, "internal");
    }
    const bucket = this.documentBucket;
    if (!bucket) fail(ErrorCode.WorkforceStaffDocumentStorageUnavailable, "Staff registration document storage is unavailable", 503, "infrastructure");
    let object: R2ObjectBody | null;
    try { object = await bucket.get(row.object_key); }
    catch (cause) { fail(ErrorCode.WorkforceStaffDocumentStorageUnavailable, "Staff registration document storage is unavailable", 503, "infrastructure", cause); }
    if (!object) fail(ErrorCode.WorkforceStaffDocumentIntegrityError, "Staff registration document is missing", 500, "internal");
    if (object.size !== row.byte_size || object.httpMetadata?.contentType !== row.mime_type || object.customMetadata?.sha256 !== row.sha256) {
      fail(ErrorCode.WorkforceStaffDocumentIntegrityError, "Staff registration document integrity check failed", 500, "internal");
    }
    let bytes: ArrayBuffer;
    try { bytes = await new Response(object.body).arrayBuffer(); }
    catch (cause) { fail(ErrorCode.WorkforceStaffDocumentStorageUnavailable, "Staff registration document storage is unavailable", 503, "infrastructure", cause); }
    if (bytes.byteLength !== row.byte_size || await sha256Hex(bytes) !== row.sha256) {
      fail(ErrorCode.WorkforceStaffDocumentIntegrityError, "Staff registration document integrity check failed", 500, "internal");
    }
    await this.requireUnreviewedCenterRequest(requestId,centerId);
    await new AuditRepository(this.db).prepareAppend(createAuditEvent(context,
      "WORKFORCE_STAFF_REGISTRATION_DOCUMENT_VIEWED", "workforce_staff_registration_request", requestId,
      { centerId, documentId, side: row.side, sha256: row.sha256 },
      { type: "user", id: principal.userId }, new Date().toISOString())).run();
    return { id: parseCanonicalId<"workforce_staff_registration_document">(row.id), side: row.side,
      mimeType: row.mime_type, byteSize: row.byte_size, sha256: row.sha256, bytes };
  }

  async reviewCenter(context: RequestContext, principal: AccessPrincipal,
    requestId: CanonicalId<"workforce_staff_registration_request">,
    input: { centerId: CanonicalId<"center">; expectedVersion: number; decision: "APPROVE" | "REJECT"; reason?: string; idempotencyKey: string }): Promise<StaffRegistrationCenterReviewResult> {
    const centerPolicy = new StaffRegistrationCenterPolicy(this.db, this.access);
    const centerId = await centerPolicy.requireReviewTarget(principal, input.centerId, requestId);
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) invalid("Expected registration version is required");
    if (input.decision !== "APPROVE" && input.decision !== "REJECT") invalid("Review decision is invalid");
    const reason = input.decision === "REJECT" ? requiredText(input.reason, "reason", 500) : null;
    if (input.decision === "APPROVE" && input.reason !== undefined) invalid("Approval does not accept a rejection reason");
    const path = `workforce/staff-registration-requests/${requestId}/${input.decision === "APPROVE" ? "approve" : "reject"}`;
    const evidence = await commandReplayEvidence({ method:"POST", path, idempotencyKey:input.idempotencyKey,
      body:{ actorUserId:principal.userId, registrationRequestId:requestId, centerId, expectedVersion:input.expectedVersion,
        decision:input.decision, ...(reason ? { reason } : {}) } });
    const oldReceipt = await this.centerReviewByKey(evidence.idempotencyKeyHash);
    if (oldReceipt) return this.replayCenterReview(oldReceipt, evidence.requestFingerprint, principal.userId, requestId, centerId, input);
    await this.requireUnreviewedCenterRequest(requestId, centerId);
    const { dossier, row, documents } = await this.loadDossierInternal(requestId, centerId, input.expectedVersion);
    const dossierSha256 = await this.dossierDigest(row, dossier, documents);
    const status = input.decision === "APPROVE" ? "PENDING_FOR_FOUNDER" : "REJECTED";
    const result: StaffRegistrationCenterReviewResult = {
      registrationRequestId: requestId, receiptId: requestId, selectedCenterId:centerId,
      decision:input.decision, expectedVersion:input.expectedVersion, dossierSha256, status,
    };
    const at = new Date().toISOString();
    const statements: D1PreparedStatement[] = [
      centerPolicy.prepareReviewCommitGuard(principal, centerId, requestId, input.expectedVersion),
      this.db.prepare(`INSERT INTO workforce_staff_registration_review_receipts(
        receipt_id,registration_request_id,selected_center_id,decision,expected_version,dossier_sha256,reason,
        idempotency_key_hash,request_fingerprint,result_json,reviewed_by_user_id,request_id,created_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(requestId,requestId,centerId,input.decision,input.expectedVersion,
        dossierSha256,reason,evidence.idempotencyKeyHash,evidence.requestFingerprint,JSON.stringify(result),principal.userId,context.requestId,at),
      ...(input.decision === "REJECT" ? [this.db.prepare(`UPDATE workforce_staff_registration_requests SET
        status='REJECTED',pending_email_key=NULL,reviewed_at=?,reviewed_by_user_id=?,rejection_reason='REJECTED_BY_AUTHORIZED_REVIEWER',
        password_hash=NULL,password_salt=NULL,password_kdf=NULL,password_iterations=NULL,password_pepper_version=NULL,version=version+1
        WHERE id=? AND selected_center_id=? AND status='PENDING' AND version=?`)
        .bind(at,principal.userId,requestId,centerId,input.expectedVersion)] : []),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,
        "WORKFORCE_STAFF_REGISTRATION_CENTER_REVIEWED", "workforce_staff_registration_request", requestId,
        { centerId, decision:input.decision, receiptId:requestId, expectedVersion:input.expectedVersion, dossierSha256 },
        { type:"user", id:principal.userId }, at)),
    ];
    try {
      await new D1AtomicWriter(this.db).commit(statements);
      return result;
    } catch (cause) {
      const raced = await this.centerReviewByKey(evidence.idempotencyKeyHash);
      if (raced) return this.replayCenterReview(raced, evidence.requestFingerprint, principal.userId, requestId, centerId, input);
      const existing = await this.centerReviewByRequest(requestId);
      if (existing) fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff registration request already has a Center review receipt", 409, "conflict", cause);
      const message = String(cause).toLowerCase();
      if (message.includes("unique") || message.includes("constraint") || message.includes("stale") || message.includes("receipt")) {
        fail(ErrorCode.Conflict, "Staff registration changed before the Center review could be recorded", 409, "conflict", cause);
      }
      fail(ErrorCode.DatabaseUnavailable, "Staff registration review could not be persisted", 503, "infrastructure", cause);
    }
  }

  async listFounderFinalizations(principal: AccessPrincipal) {
    await this.access.authorizeFounderHo(principal);
    const rows = await this.db.prepare(`SELECT rr.receipt_id,rr.registration_request_id,rr.selected_center_id,
        rr.expected_version,rr.dossier_sha256,rr.reviewed_by_user_id,rr.created_at,
        r.display_label,r.email_normalized,r.submitted_at
      FROM workforce_staff_registration_review_receipts rr
      JOIN workforce_staff_registration_requests r ON r.id=rr.registration_request_id
      WHERE rr.decision='APPROVE' AND r.status='PENDING' AND r.version=rr.expected_version
        AND r.selected_center_id=rr.selected_center_id
        AND NOT EXISTS(SELECT 1 FROM workforce_staff_registration_finalizations f WHERE f.review_receipt_id=rr.receipt_id)
      ORDER BY rr.created_at,rr.receipt_id LIMIT 100`).all<{
        receipt_id:string;registration_request_id:string;selected_center_id:string;expected_version:number;
        dossier_sha256:string;reviewed_by_user_id:string;created_at:string;display_label:string;
        email_normalized:string;submitted_at:string;
      }>();
    return rows.results.map(row => ({
      receiptId:parseCanonicalId<"workforce_staff_registration_request">(row.receipt_id),
      registrationRequestId:parseCanonicalId<"workforce_staff_registration_request">(row.registration_request_id),
      selectedCenterId:registrationCenter(row.selected_center_id), expectedVersion:row.expected_version,
      dossierSha256:row.dossier_sha256, reviewedByUserId:parseCanonicalId<"access_user">(row.reviewed_by_user_id),
      reviewedAt:row.created_at, displayLabel:row.display_label, email:row.email_normalized, submittedAt:row.submitted_at,
    }));
  }

  async getFounderFinalizationDossier(context: RequestContext, principal: AccessPrincipal,
    receiptId: CanonicalId<"workforce_staff_registration_request">) {
    await this.access.authorizeFounderHo(principal);
    const receipt = await this.requireFounderApprovedReceipt(receiptId);
    await this.assertFinalizableReceipt(receipt);
    const loaded = await this.loadDossierInternal(parseCanonicalId<"workforce_staff_registration_request">(receipt.registration_request_id),
      parseCanonicalId<"center">(receipt.selected_center_id), receipt.expected_version);
    if (await this.dossierDigest(loaded.row,loaded.dossier,loaded.documents)!==receipt.dossier_sha256)
      fail(ErrorCode.WorkforceStaffOnboardingConflict,"Reviewed Staff dossier changed after the Center receipt",409,"conflict");
    const dossier=loaded.dossier;
    await new AuditRepository(this.db).prepareAppend(createAuditEvent(context,
      "WORKFORCE_STAFF_REGISTRATION_FINALIZATION_DOSSIER_VIEWED", "workforce_staff_registration_request",
      parseCanonicalId<"workforce_staff_registration_request">(receipt.registration_request_id),
      { centerId:receipt.selected_center_id, receiptId:receipt.receipt_id, expectedVersion:receipt.expected_version,
        categories:["personal","government_id","bank","consent","government_id_documents"] },
      { type:"user", id:principal.userId }, new Date().toISOString())).run();
    return {
      receipt:{ receiptId:parseCanonicalId<"workforce_staff_registration_request">(receipt.receipt_id),
        registrationRequestId:parseCanonicalId<"workforce_staff_registration_request">(receipt.registration_request_id),
        selectedCenterId:registrationCenter(receipt.selected_center_id), decision:receipt.decision,
        expectedVersion:receipt.expected_version, dossierSha256:receipt.dossier_sha256,
        reviewedByUserId:parseCanonicalId<"access_user">(receipt.reviewed_by_user_id), reviewedAt:receipt.created_at },
      dossier,
    };
  }

  async listFounderFinalizationRoles(principal: AccessPrincipal,
    receiptId: CanonicalId<"workforce_staff_registration_request">): Promise<Array<{id:CanonicalId<"access_role">;displayName:string}>> {
    await this.access.authorizeFounderHo(principal);
    const receipt = await this.requireFounderApprovedReceipt(receiptId);
    const centerId = registrationCenter(receipt.selected_center_id);
    await this.assertFinalizableReceipt(receipt);
    const rows = await this.db.prepare(`SELECT r.id,r.role_key,r.display_name,r.status,
      json_group_array(p.permission_key) permission_keys
      FROM access_roles r JOIN access_role_permissions rp ON rp.role_id=r.id
      JOIN access_permissions p ON p.id=rp.permission_id
      WHERE r.status='active' AND r.role_key<>'founder'
      GROUP BY r.id,r.role_key,r.display_name,r.status ORDER BY r.display_name,r.id`)
      .all<{id:string;role_key:string;display_name:string;status:string;permission_keys:string}>();
    if (!centerId) receiptIntegrity();
    return rows.results.flatMap(row=>{
      const keys:unknown=JSON.parse(row.permission_keys);
      if(!isCanonicalId(row.id)||!Array.isArray(keys)||!keys.every((key:unknown):key is string=>typeof key==="string")) return [];
      return eligibleRegistrationStaffRole({roleKey:row.role_key,status:row.status,permissionKeys:keys})
        ? [{id:parseCanonicalId<"access_role">(row.id),displayName:row.display_name}] : [];
    });
  }

  // Historical recovery is read-only. A missing key is not evidence that
  // an earlier command failed; never call the provisioning path here.
  async readFounderFinalizationReceipt(principal: AccessPrincipal,
    receiptId: CanonicalId<"workforce_staff_registration_request">,
    input: { expectedVersion:number; idempotencyKey:string; assignments:StaffAccessAssignmentInput[] }):
    Promise<{state:"NOT_OBSERVED"}|{state:"COMMITTED";receipt:StaffRegistrationApprovalResult}> {
    await this.access.authorizeFounderHo(principal);
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) invalid("Expected registration version is required");
    const receipt = await this.requireFounderApprovedReceipt(receiptId);
    const centerId = registrationCenter(receipt.selected_center_id);
    if (receipt.expected_version !== input.expectedVersion) fail(ErrorCode.Conflict,"Review receipt version does not match",409,"conflict");
    await new StaffRegistrationCenterPolicy(this.db,this.access).requireStaffAssignment(centerId,input.assignments);
    for (const assignment of input.assignments) {
      await this.access.authorize(principal,"access.role.assign",staffAccessScopeResource(assignment.scopeType,assignment.scopeId));
    }
    const evidence = await commandReplayEvidence({ method:"POST",
      path:`workforce/staff-registration-finalizations/${receiptId}/finalize`,
      idempotencyKey:input.idempotencyKey,
      body:{ actorUserId:principal.userId, receiptId, registrationRequestId:receipt.registration_request_id,
        selectedCenterId:centerId, expectedVersion:input.expectedVersion, assignments:input.assignments,
        pinoriaIdentity:{mode:"CREATE_STAFF_ONLY_PERSON"} } });
    const replay = await this.finalizationByKey(evidence.idempotencyKeyHash);
    if (!replay) return {state:"NOT_OBSERVED"};
    return {state:"COMMITTED",receipt:await this.replayFinalization(replay,evidence.requestFingerprint,principal.userId,receiptId)};
  }

  async finalizeFromCenterReview(context: RequestContext, principal: AccessPrincipal,
    receiptId: CanonicalId<"workforce_staff_registration_request">,
    input: { expectedVersion:number; idempotencyKey:string; assignments:StaffAccessAssignmentInput[] }): Promise<StaffRegistrationApprovalResult> {
    await this.access.authorizeFounderHo(principal);
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) invalid("Expected registration version is required");
    const receipt = await this.requireFounderApprovedReceipt(receiptId);
    const centerId = registrationCenter(receipt.selected_center_id);
    if (receipt.expected_version !== input.expectedVersion) fail(ErrorCode.Conflict,"Review receipt version does not match",409,"conflict");
    const permissionKeys = await new StaffRegistrationCenterPolicy(this.db,this.access)
      .requireStaffAssignment(centerId,input.assignments);
    for (const assignment of input.assignments) {
      await this.access.authorize(principal,"access.role.assign",staffAccessScopeResource(assignment.scopeType,assignment.scopeId));
    }
    const evidence = await commandReplayEvidence({ method:"POST",
      path:`workforce/staff-registration-finalizations/${receiptId}/finalize`,
      idempotencyKey:input.idempotencyKey,
      body:{ actorUserId:principal.userId, receiptId, registrationRequestId:receipt.registration_request_id,
        selectedCenterId:centerId, expectedVersion:input.expectedVersion, assignments:input.assignments,
        pinoriaIdentity:{mode:"CREATE_STAFF_ONLY_PERSON"} } });
    const replay = await this.finalizationByKey(evidence.idempotencyKeyHash);
    if (replay) return this.replayFinalization(replay,evidence.requestFingerprint,principal.userId,receiptId);
    const existing = await this.finalizationByRequest(receiptId);
    if (existing) fail(ErrorCode.WorkforceStaffOnboardingConflict,"This review receipt has already been finalized",409,"conflict");
    const request = await this.pending(receiptId);
    if (request.version !== input.expectedVersion) fail(ErrorCode.Conflict,"Staff registration version changed",409,"conflict");
    const internal = await this.loadDossierInternal(receiptId,centerId,input.expectedVersion);
    const digest = await this.dossierDigest(internal.row,internal.dossier,internal.documents);
    if (digest !== receipt.dossier_sha256) fail(ErrorCode.WorkforceStaffOnboardingConflict,"Reviewed Staff dossier changed after the Center receipt",409,"conflict");

    const at = new Date().toISOString();
    const assignmentIds = input.assignments.map(()=>createCanonicalId<"access_role_assignment">());
    const staffMemberId = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    const passwordMaterial = await this.pendingPasswordMaterial(receiptId,request.email);
    const staff = prepareStaffRecordCreation(this.db,context,principal,{
      displayLabel:request.displayLabel,email:request.email,...(request.mobile?{mobile:request.mobile}:{}),personBootstrap:false,
    },staffMemberId,at);
    const access = await prepareStaffAccessProvisioning(this.db,context,principal,{
      staffMemberId,email:request.email,assignments:input.assignments,
    },{userId,assignmentIds},at);
    const identity = await prepareStaffPinoriaIdentity(this.db,context,staffMemberId,{mode:"CREATE_STAFF_ONLY_PERSON"},at,{
      fullName:request.displayLabel,mobile:request.mobile,
    });
    const result:StaffRegistrationApprovalResult={
      registrationRequestId:receiptId,status:"APPROVED",staffMemberId,userId,assignmentIds,
      accessState:"PROVISIONED_PASSWORD_READY",authenticationMethod:"LOCAL_PASSWORD",
    };
    const finalizationId=createCanonicalId<"workforce_staff_registration_finalization">();
    const statements:D1PreparedStatement[]=[
      this.prepareFounderFinalizationCommitGuard(principal.userId,receipt,centerId,input.expectedVersion,input.assignments[0]!.roleId,permissionKeys),
      ...staff.statements,
      prepareActiveStaffMemberCommitGuard(this.db,staffMemberId),
      ...identity.statements,
      ...access.statements,
      prepareNewStaffPasswordCredential(this.db,userId,passwordMaterial,at),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"ACCESS_STAFF_PASSWORD_PROVISIONED","access_user",userId,
        {authenticationMethod:"LOCAL_PASSWORD",credentialVersion:1},{type:"user",id:principal.userId},at)),
      this.db.prepare(`INSERT INTO workforce_staff_registration_finalizations(
        finalization_id,registration_request_id,review_receipt_id,selected_center_id,role_id,staff_member_id,access_user_id,
        expected_version,idempotency_key_hash,request_fingerprint,result_json,finalized_by_user_id,request_id,created_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(finalizationId,receiptId,receipt.receipt_id,centerId,
        input.assignments[0]!.roleId,staffMemberId,userId,input.expectedVersion,evidence.idempotencyKeyHash,
        evidence.requestFingerprint,JSON.stringify(result),principal.userId,context.requestId,at),
      this.db.prepare(`UPDATE workforce_staff_registration_requests SET
        status='APPROVED',pending_email_key=NULL,reviewed_at=?,reviewed_by_user_id=?,approved_staff_member_id=?,
        approved_access_user_id=?,rejection_reason=NULL,password_hash=NULL,password_salt=NULL,password_kdf=NULL,
        password_iterations=NULL,password_pepper_version=NULL,version=version+1
        WHERE id=? AND selected_center_id=? AND status='PENDING' AND version=?`)
        .bind(at,principal.userId,staffMemberId,userId,receiptId,centerId,input.expectedVersion),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_STAFF_REGISTRATION_APPROVED",
        "workforce_staff_registration_request",receiptId,
        {staffMemberId,userId,assignmentIds,centerId,reviewReceiptId:receipt.receipt_id,finalizationId},
        {type:"user",id:principal.userId},at)),
      new AuditRepository(this.db).prepareAppend(createAuditEvent({requestId:context.requestId,environment:context.environment},
        "WORKFORCE_STAFF_ONBOARDED","staff_member",staffMemberId,
        {commandType:"APPROVE_STAFF_REGISTRATION_WITH_ACCESS",registrationRequestId:receiptId,userId,assignmentIds,
          selectedCenterId:centerId,reviewReceiptId:receipt.receipt_id},
        {type:"user",id:principal.userId},at)),
    ];
    try {
      await new D1AtomicWriter(this.db).commit(statements);
      return result;
    } catch (cause) {
      const raced=await this.finalizationByKey(evidence.idempotencyKeyHash);
      if (raced) return this.replayFinalization(raced,evidence.requestFingerprint,principal.userId,receiptId);
      const another=await this.finalizationByRequest(receiptId);
      if (another) fail(ErrorCode.WorkforceStaffOnboardingConflict,"This review receipt has already been finalized",409,"conflict",cause);
      const message=String(cause).toLowerCase();
      if (message.includes("unique")||message.includes("constraint")||message.includes("receipt")||message.includes("stale"))
        fail(ErrorCode.Conflict,"Staff registration changed before Founder finalization",409,"conflict",cause);
      fail(ErrorCode.DatabaseUnavailable,"Staff registration finalization could not be persisted",503,"infrastructure",cause);
    }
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
    if (input.centerReview) fail(ErrorCode.WorkforceStaffOnboardingConflict, "Center Manager review is non-provisioning; Founder finalization is a separate command", 409, "conflict");
    if (!Array.isArray(input.assignments) || input.assignments.length === 0) {
      fail(ErrorCode.WorkforceStaffAccessRoleRequired, "At least one explicit role is required", 400, "validation");
    }
    await this.access.authorizeFounderHo(principal);
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "staff.record.create", {});
    await this.access.authorize(principal, "access.user.manage", {});
    for (const assignment of input.assignments) {
      await this.access.authorize(principal, "access.role.assign", staffAccessScopeResource(assignment.scopeType, assignment.scopeId));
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
        ...(input.existingStaffMemberId ? { existingStaffMemberId: input.existingStaffMemberId } : {}),
      },
    });
    const replay = await this.findReceipt(evidence.idempotencyKeyHash);
    if (replay) return this.replayApproval(replay, evidence.requestFingerprint, principal.userId, requestId);

    await this.assertLegacyRequest(requestId);
    const request = await this.pending(requestId);
    const at = new Date().toISOString();
    const assignmentIds = input.assignments.map(() => createCanonicalId<"access_role_assignment">());
    const linkingExisting = Boolean(input.existingStaffMemberId);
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
    const identity = await prepareStaffPinoriaIdentity(this.db, context, staffMemberId, input.pinoriaIdentity, at, {
      fullName: request.displayLabel,
      mobile: request.mobile,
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

    const statements: D1PreparedStatement[] = [
      ...setupStatements,
      ...identity.statements,
      ...accessStatements,
      ...postAccessStatements,
      this.reviewReceiptGuard(requestId, "APPROVE", evidence.idempotencyKeyHash, evidence.requestFingerprint, result, principal.userId, context.requestId, at),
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
        { staffMemberId, userId, assignmentIds, linkingExisting },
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
      await this.access.authorizeFounderHo(principal);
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
    if (input.centerReview) fail(ErrorCode.WorkforceStaffOnboardingConflict, "Center Manager review is non-provisioning; use the Center review receipt", 409, "conflict");
    await this.access.authorizeFounderHo(principal);
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "staff.record.create", {});
    await this.access.authorize(principal, "access.user.manage", {});
    const reason = requiredText(input.reason, "reason", 500);
    const evidence = await commandReplayEvidence({
      method: "POST",
      path: `workforce/staff-registration-requests/${requestId}/reject`,
      idempotencyKey: input.idempotencyKey,
      body: { actorUserId: principal.userId, registrationRequestId: requestId, reason },
    });
    const replay = await this.findReceipt(evidence.idempotencyKeyHash);
    if (replay) return this.replayRejection(replay, evidence.requestFingerprint, principal.userId, requestId);
    await this.assertLegacyRequest(requestId);
    await this.pending(requestId);

    const at = new Date().toISOString();
    const result: StaffRegistrationRejectionResult = { registrationRequestId: requestId, status: "REJECTED" };
    try {
      await new D1AtomicWriter(this.db).commit([
        this.reviewReceiptGuard(requestId, "REJECT", evidence.idempotencyKeyHash, evidence.requestFingerprint, result, principal.userId, context.requestId, at),
        this.db.prepare(`UPDATE workforce_staff_registration_requests SET
          status='REJECTED',pending_email_key=NULL,reviewed_at=?,reviewed_by_user_id=?,rejection_reason='REJECTED_BY_AUTHORIZED_REVIEWER',password_hash=NULL,password_salt=NULL,password_kdf=NULL,password_iterations=NULL,password_pepper_version=NULL,version=version+1
          WHERE id=? AND status='PENDING'`).bind(at, principal.userId, requestId),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(
          context,
          "WORKFORCE_STAFF_REGISTRATION_REJECTED",
          "workforce_staff_registration_request",
          requestId,
          { status: "REJECTED" },
          { type: "user", id: principal.userId },
          at,
        )),
      ]);
      return result;
    } catch (cause) {
      const raced = await this.findReceipt(evidence.idempotencyKeyHash);
      await this.access.authorizeFounderHo(principal);
      if (raced) return this.replayRejection(raced, evidence.requestFingerprint, principal.userId, requestId);
      return this.throwReviewedOrPersistenceConflict(requestId, cause);
    }
  }

  private async assertLegacyRequest(id: CanonicalId<"workforce_staff_registration_request">): Promise<void> {
    const row=await this.db.prepare("SELECT selected_center_id FROM workforce_staff_registration_requests WHERE id=?")
      .bind(id).first<{selected_center_id:string|null}>();
    if(row?.selected_center_id!==null&&row?.selected_center_id!==undefined)
      fail(ErrorCode.WorkforceStaffOnboardingConflict,"Selected-Center requests require the two-stage Center review and Founder finalization flow",409,"conflict");
  }

  private async requireUnreviewedCenterRequest(id:CanonicalId<"workforce_staff_registration_request">,centerId:CanonicalId<"center">):Promise<void>{
    const row=await this.db.prepare(`SELECT status,selected_center_id FROM workforce_staff_registration_requests WHERE id=?`)
      .bind(id).first<{status:string;selected_center_id:string|null}>();
    if(!row||row.selected_center_id!==centerId)
      fail(ErrorCode.AccessPermissionDenied,"Staff registration is outside the authorized Center",403,"forbidden");
    if(row.status!=="PENDING")
      fail(ErrorCode.WorkforceStaffOnboardingConflict,"Staff registration request is no longer pending",409,"conflict");
    const receipt=await this.centerReviewByRequest(id);
    if(receipt) fail(ErrorCode.WorkforceStaffOnboardingConflict,"Staff registration already has a Center review receipt",409,"conflict");
  }

  private async loadDossier(id:CanonicalId<"workforce_staff_registration_request">,centerId:CanonicalId<"center">,
    expectedVersion:number|undefined):Promise<StaffRegistrationDossier>{
    return (await this.loadDossierInternal(id,centerId,expectedVersion)).dossier;
  }

  private async loadDossierInternal(id:CanonicalId<"workforce_staff_registration_request">,centerId:CanonicalId<"center">,
    expectedVersion:number|undefined):Promise<{row:RegistrationDossierRow;dossier:StaffRegistrationDossier;documents:RegistrationDocumentRow[]}>{
    const row=await this.db.prepare(`SELECT id,selected_center_id,status,display_label,email_normalized,mobile,pii_ciphertext,
        government_id_last4,bank_account_last4,consent_recorded_at,consent_version,submitted_at,version
      FROM workforce_staff_registration_requests WHERE id=?`).bind(id).first<RegistrationDossierRow>();
    if(!row||row.id!==id||row.selected_center_id!==centerId)
      fail(ErrorCode.AccessPermissionDenied,"Staff registration is outside the authorized Center",403,"forbidden");
    if(row.status!=="PENDING") fail(ErrorCode.WorkforceStaffOnboardingConflict,"Staff registration request is no longer pending",409,"conflict");
    if(expectedVersion!==undefined&&row.version!==expectedVersion)
      fail(ErrorCode.Conflict,"Staff registration version changed",409,"conflict");
    if ((row.consent_recorded_at === null) !== (row.consent_version === null)
      || (row.consent_recorded_at !== null && (!row.consent_recorded_at.trim() || !row.consent_version?.trim()))) receiptIntegrity();
    const docs=(await this.db.prepare(`SELECT id,registration_request_id,side,object_key,mime_type,byte_size,sha256,etag,created_at
      FROM workforce_staff_registration_documents WHERE registration_request_id=? ORDER BY side,id`)
      .bind(id).all<RegistrationDocumentRow>()).results;
    if(docs.some(d=>d.registration_request_id!==id||!isCanonicalId(d.id)
      ||(d.side!=="front"&&d.side!=="back")
      ||!(["image/jpeg","image/png","image/webp"] as string[]).includes(d.mime_type)
      ||!Number.isSafeInteger(d.byte_size)||d.byte_size<1||d.byte_size>5*1024*1024
      ||!/^[0-9a-f]{64}$/.test(d.sha256)
      ||d.object_key!==registrationDocumentObjectKey(id,parseCanonicalId<"workforce_staff_registration_document">(d.id),
        d.side,d.mime_type as StaffRegistrationDocumentInput["mimeType"]))) receiptIntegrity();
    let pii:{dateOfBirth:string|null;currentAddress:string|null;governmentIdNumber:string|null;bankName:string|null;bankAccountNumber:string|null;bankAccountHolder:string|null;bankBranch:string|null}|null=null;
    if(row.pii_ciphertext){
      const key=this.registrationPiiKey?.trim();
      if(!key) fail(ErrorCode.DatabaseUnavailable,"Staff registration secure decryption is unavailable",503,"infrastructure");
      try{pii=await decryptStaffRegistrationPii(row.pii_ciphertext,key,id);}
      catch(cause){fail(ErrorCode.DatabaseUnavailable,"Staff registration secure decryption failed",503,"infrastructure",cause);}
    }
    const dossier:StaffRegistrationDossier={
      requestId:id,centerId,status:"PENDING",version:row.version,displayLabel:row.display_label,
      email:row.email_normalized,mobile:row.mobile,submittedAt:row.submitted_at,
      personal:{dateOfBirth:pii?.dateOfBirth??null,currentAddress:pii?.currentAddress??null},
      governmentId:{number:pii?.governmentIdNumber??null,last4:row.government_id_last4},
      bank:{name:pii?.bankName??null,accountNumber:pii?.bankAccountNumber??null,
        accountHolder:pii?.bankAccountHolder??null,branch:pii?.bankBranch??null,last4:row.bank_account_last4},
      consent:row.consent_recorded_at&&row.consent_version?{recordedAt:row.consent_recorded_at,version:row.consent_version}:null,
      documents:docs.map(d=>({id:parseCanonicalId<"workforce_staff_registration_document">(d.id),side:d.side,
        mimeType:d.mime_type,byteSize:d.byte_size,sha256:d.sha256,createdAt:d.created_at})),
    };
    return {row,dossier,documents:docs};
  }

  private async dossierDigest(row:RegistrationDossierRow,dossier:StaffRegistrationDossier,
    documents:RegistrationDocumentRow[]):Promise<string>{
    const privateEnvelopeHash=row.pii_ciphertext?await sha256Hex(row.pii_ciphertext):null;
    const material={requestId:dossier.requestId,centerId:dossier.centerId,version:dossier.version,
      displayLabel:dossier.displayLabel,email:dossier.email,mobile:dossier.mobile,submittedAt:dossier.submittedAt,
      piiEnvelopeSha256:privateEnvelopeHash,governmentIdLast4:row.government_id_last4,bankAccountLast4:row.bank_account_last4,
      consentRecordedAt:row.consent_recorded_at,consentVersion:row.consent_version,
      documents:documents.map(d=>({id:d.id,side:d.side,mimeType:d.mime_type,byteSize:d.byte_size,sha256:d.sha256,createdAt:d.created_at}))};
    return sha256Hex(JSON.stringify(material));
  }

  private centerReviewByKey(idempotencyKeyHash:string):Promise<CenterReviewReceiptRow|null>{
    return this.db.prepare(`SELECT receipt_id,registration_request_id,selected_center_id,decision,expected_version,dossier_sha256,
        reason,idempotency_key_hash,request_fingerprint,result_json,reviewed_by_user_id,request_id,created_at
      FROM workforce_staff_registration_review_receipts WHERE idempotency_key_hash=?`)
      .bind(idempotencyKeyHash).first<CenterReviewReceiptRow>();
  }
  private centerReviewByRequest(id:CanonicalId<"workforce_staff_registration_request">):Promise<CenterReviewReceiptRow|null>{
    return this.db.prepare(`SELECT receipt_id,registration_request_id,selected_center_id,decision,expected_version,dossier_sha256,
        reason,idempotency_key_hash,request_fingerprint,result_json,reviewed_by_user_id,request_id,created_at
      FROM workforce_staff_registration_review_receipts WHERE registration_request_id=?`)
      .bind(id).first<CenterReviewReceiptRow>();
  }

  private replayCenterReview(row:CenterReviewReceiptRow,fingerprint:string,actorId:CanonicalId<"access_user">,
    requestId:CanonicalId<"workforce_staff_registration_request">,centerId:CanonicalId<"center">,
    input:{centerId:CanonicalId<"center">;expectedVersion:number;decision:"APPROVE"|"REJECT";reason?:string;idempotencyKey:string}):StaffRegistrationCenterReviewResult{
    if(row.request_fingerprint!==fingerprint||row.reviewed_by_user_id!==actorId||row.registration_request_id!==requestId
      ||row.selected_center_id!==centerId||row.decision!==input.decision||row.expected_version!==input.expectedVersion){
      fail(ErrorCode.WorkforceStaffOnboardingIdempotencyConflict,"Idempotency key was already used for a different registration review",409,"conflict");
    }
    const result=JSON.parse(row.result_json) as StaffRegistrationCenterReviewResult;
    if(result.registrationRequestId!==requestId||result.receiptId!==requestId||result.selectedCenterId!==centerId
      ||result.decision!==input.decision||result.expectedVersion!==input.expectedVersion||result.dossierSha256!==row.dossier_sha256
      ||result.status!==(input.decision==="APPROVE"?"PENDING_FOR_FOUNDER":"REJECTED")) receiptIntegrity();
    return result;
  }

  private async requireFounderApprovedReceipt(id:CanonicalId<"workforce_staff_registration_request">):Promise<CenterReviewReceiptRow>{
    const row=await this.centerReviewByRequest(id);
    if(!row||row.receipt_id!==id||row.registration_request_id!==id)
      fail(ErrorCode.WorkforceStaffOnboardingConflict,"Approved Center review receipt was not found",404,"not_found");
    if(row.decision!=="APPROVE") fail(ErrorCode.WorkforceStaffOnboardingConflict,"Only an approved Center receipt can be finalized",409,"conflict");
    return row;
  }

  private async assertFinalizableReceipt(row:CenterReviewReceiptRow):Promise<void>{
    const request=await this.db.prepare(`SELECT status,version,selected_center_id FROM workforce_staff_registration_requests WHERE id=?`)
      .bind(row.registration_request_id).first<{status:string;version:number;selected_center_id:string|null}>();
    if(!request||request.status!=="PENDING"||request.version!==row.expected_version||request.selected_center_id!==row.selected_center_id)
      fail(ErrorCode.WorkforceStaffOnboardingConflict,"Approved Center receipt is stale or no longer finalizable",409,"conflict");
    const center=await this.db.prepare("SELECT 1 present FROM centers WHERE id=? AND status='active'")
      .bind(row.selected_center_id).first<{present:number}>();
    if(!center) fail(ErrorCode.AccessPermissionDenied,"Selected Center is no longer active",403,"forbidden");
    const finalization=await this.finalizationByRequest(parseCanonicalId<"workforce_staff_registration_request">(row.registration_request_id));
    if(finalization) fail(ErrorCode.WorkforceStaffOnboardingConflict,"Approved Center receipt has already been finalized",409,"conflict");
  }

  private finalizationByKey(key:string):Promise<FinalizationReceiptRow|null>{
    return this.db.prepare(`SELECT finalization_id,registration_request_id,review_receipt_id,selected_center_id,role_id,
        staff_member_id,access_user_id,expected_version,idempotency_key_hash,request_fingerprint,result_json,finalized_by_user_id,request_id,created_at
      FROM workforce_staff_registration_finalizations WHERE idempotency_key_hash=?`)
      .bind(key).first<FinalizationReceiptRow>();
  }
  private finalizationByRequest(id:CanonicalId<"workforce_staff_registration_request">):Promise<FinalizationReceiptRow|null>{
    return this.db.prepare(`SELECT finalization_id,registration_request_id,review_receipt_id,selected_center_id,role_id,
        staff_member_id,access_user_id,expected_version,idempotency_key_hash,request_fingerprint,result_json,finalized_by_user_id,request_id,created_at
      FROM workforce_staff_registration_finalizations WHERE registration_request_id=?`)
      .bind(id).first<FinalizationReceiptRow>();
  }

  private async replayFinalization(row:FinalizationReceiptRow,fingerprint:string,actorId:CanonicalId<"access_user">,
    requestId:CanonicalId<"workforce_staff_registration_request">):Promise<StaffRegistrationApprovalResult>{
    if(row.request_fingerprint!==fingerprint||row.finalized_by_user_id!==actorId||row.registration_request_id!==requestId||row.review_receipt_id!==requestId)
      fail(ErrorCode.WorkforceStaffOnboardingIdempotencyConflict,"Idempotency key was already used for a different Staff finalization",409,"conflict");
    const result=JSON.parse(row.result_json) as StaffRegistrationApprovalResult;
    if(result.status!=="APPROVED"||result.registrationRequestId!==requestId||result.staffMemberId!==row.staff_member_id||result.userId!==row.access_user_id||!Array.isArray(result.assignmentIds))
      receiptIntegrity();
    const request=await this.db.prepare(`SELECT status,approved_staff_member_id,approved_access_user_id FROM workforce_staff_registration_requests WHERE id=?`)
      .bind(requestId).first<{status:string;approved_staff_member_id:string|null;approved_access_user_id:string|null}>();
    const accessUser=await this.db.prepare("SELECT 1 present FROM access_users WHERE id=? AND staff_member_id=? AND status='active'")
      .bind(row.access_user_id,row.staff_member_id).first<{present:number}>();
    if(request?.status!=="APPROVED"||request.approved_staff_member_id!==row.staff_member_id||request.approved_access_user_id!==row.access_user_id||!accessUser)
      receiptIntegrity();
    return result;
  }

  private prepareFounderFinalizationCommitGuard(actorId:CanonicalId<"access_user">,receipt:CenterReviewReceiptRow,
    centerId:CanonicalId<"center">,expectedVersion:number,roleId:CanonicalId<"access_role">,permissionKeys:readonly string[]):D1PreparedStatement{
    return this.db.prepare(`INSERT INTO workforce_staff_registration_intake_settings(singleton_key,enabled,updated_at,version)
      SELECT 'staff_registration_intake',2,'',1 WHERE NOT EXISTS(
        SELECT 1 FROM workforce_staff_registration_requests req
        JOIN centers c ON c.id=req.selected_center_id AND c.status='active'
        JOIN workforce_staff_registration_review_receipts rr ON rr.receipt_id=? AND rr.registration_request_id=req.id
          AND rr.decision='APPROVE' AND rr.selected_center_id=c.id AND rr.expected_version=?
        JOIN access_users founder ON founder.id=? AND founder.status='active'
        JOIN access_role_assignments fa ON fa.user_id=founder.id AND fa.status='active'
          AND fa.scope_type='GLOBAL' AND fa.scope_id IS NULL
          AND fa.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          AND (fa.effective_until IS NULL OR fa.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        JOIN access_roles fr ON fr.id=fa.role_id AND fr.role_key='founder' AND fr.status='active'
        JOIN access_roles selected_role ON selected_role.id=? AND selected_role.status='active' AND selected_role.role_key<>'founder'
        WHERE req.id=? AND req.selected_center_id=? AND req.status='PENDING' AND req.version=?
          AND (SELECT COUNT(*) FROM access_role_permissions rp WHERE rp.role_id=selected_role.id)=json_array_length(?)
          AND NOT EXISTS(SELECT 1 FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
            WHERE rp.role_id=selected_role.id AND p.permission_key NOT IN (SELECT value FROM json_each(?)))
          AND NOT EXISTS(SELECT 1 FROM workforce_staff_registration_finalizations f WHERE f.registration_request_id=req.id)
      )`).bind(receipt.receipt_id,expectedVersion,actorId,roleId,receipt.registration_request_id,centerId,expectedVersion,
        JSON.stringify(permissionKeys),JSON.stringify(permissionKeys));
  }

  private async pending(id: CanonicalId<"workforce_staff_registration_request">): Promise<StaffRegistrationRequest> {
    const row = await this.db.prepare(`SELECT id,status,display_label,email_normalized,mobile,submitted_at,version
      FROM workforce_staff_registration_requests WHERE id=?`).bind(id).first<RegistrationRow>();
    if (!row) fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff registration request was not found", 404, "not_found");
    if (row.status !== "PENDING") fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff registration request is already reviewed", 409, "conflict");
    return mapPending(row);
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
  ): D1PreparedStatement {
    return this.db.prepare(`INSERT INTO workforce_staff_registration_review_commands(
      id,registration_request_id,command_type,idempotency_key_hash,request_fingerprint,result_json,created_by_user_id,request_id,created_at
    ) VALUES(?,(SELECT id FROM workforce_staff_registration_requests WHERE id=? AND status='PENDING'),?,?,?,?,?,?,?)`)
      .bind(createCanonicalId<"workforce_staff_registration_review_command">(), requestId, commandType, idempotencyKeyHash, requestFingerprint, JSON.stringify(result), actorUserId, requestContextId, at);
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

async function reserveRegistrationUpload(db: D1Database, requestId: string, intakeVersion: number, frontObjectKey: string, backObjectKey: string, at: string, selectedCenterId: CanonicalId<"center"> | null): Promise<void> {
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
  front: { objectKey: string; sha256: string; byteSize: number; etag: string }, back: { objectKey: string; sha256: string; byteSize: number; etag: string }, at: string, selectedCenterId: CanonicalId<"center"> | null, consentVersion: string,
): Promise<void> {
  await new D1AtomicWriter(db).commit([
    db.prepare(`UPDATE workforce_staff_registration_upload_reservations SET status='FINALIZED',updated_at=?,finalized_at=?
      WHERE registration_request_id=? AND status='UPLOADING' AND intake_settings_version=?
        AND EXISTS (SELECT 1 FROM workforce_staff_registration_intake_settings WHERE singleton_key='staff_registration_intake' AND enabled=1 AND version=?)`)
      .bind(at, at, requestId, intakeVersion, intakeVersion),
    registrationReservationStateGuard(db, requestId, 'FINALIZED', intakeVersion),
    db.prepare(`INSERT INTO workforce_staff_registration_requests(
      id,status,display_label,email_normalized,mobile,password_hash,password_salt,password_kdf,password_iterations,password_pepper_version,pii_ciphertext,pii_key_version,government_id_last4,bank_account_last4,pending_email_key,submitted_at,version,consent_recorded_at,consent_version,selected_center_id
    ) VALUES(?,'PENDING',?,?,?,?,?,?,?,?,?,1,?,?,?,?,1,?,?,?)`).bind(requestId, displayLabel, email, mobile, passwordMaterial.passwordHash, passwordMaterial.passwordSalt, passwordMaterial.kdf, passwordMaterial.iterations, passwordMaterial.pepperVersion, piiCiphertext, governmentIdLast4, bankAccountLast4, email, at, at, consentVersion, selectedCenterId),
    registrationDocumentInsert(db, requestId, frontDocumentId, "front", input.governmentIdFront, front, at),
    registrationDocumentInsert(db, requestId, backDocumentId, "back", input.governmentIdBack, back, at),
    new AuditRepository(db).prepareAppend(createAuditEvent(context, "WORKFORCE_STAFF_REGISTRATION_SUBMITTED", "workforce_staff_registration_request", requestId, { status: "PENDING", centerId:selectedCenterId, governmentIdStored: true, bankingStored: bankAccountLast4 !== null, consentVersion }, undefined, at)),
  ]);
}

async function submitRegistrationWithoutDocuments(
  db:D1Database,context:RequestContext,requestId:CanonicalId<"workforce_staff_registration_request">,
  intakeVersion:number,displayLabel:string,email:string,mobile:string|null,
  passwordMaterial:PreparedStaffPasswordMaterial,piiCiphertext:string|null,
  governmentIdLast4:string|null,bankAccountLast4:string|null,at:string,selectedCenterId:CanonicalId<"center">|null,consentVersion:string,
):Promise<void>{
  await new D1AtomicWriter(db).commit([
    db.prepare(`INSERT INTO workforce_staff_registration_requests(
      id,status,display_label,email_normalized,mobile,password_hash,password_salt,password_kdf,
      password_iterations,password_pepper_version,pii_ciphertext,pii_key_version,
      government_id_last4,bank_account_last4,pending_email_key,submitted_at,version,consent_recorded_at,consent_version,selected_center_id
    ) SELECT ?,'PENDING',?,?,?,?,?,?,?,?,?,1,?,?,?,?,1,?,?,?
      FROM workforce_staff_registration_intake_settings
      WHERE singleton_key='staff_registration_intake' AND enabled=1 AND version=?`).bind(
      requestId,displayLabel,email,mobile,passwordMaterial.passwordHash,passwordMaterial.passwordSalt,
      passwordMaterial.kdf,passwordMaterial.iterations,passwordMaterial.pepperVersion,piiCiphertext,
      governmentIdLast4,bankAccountLast4,email,at,at,consentVersion,selectedCenterId,intakeVersion),
    db.prepare(`INSERT INTO workforce_staff_registration_intake_settings(singleton_key,enabled,updated_at,version)
      SELECT 'staff_registration_intake',2,'',1 WHERE NOT EXISTS (
        SELECT 1 FROM workforce_staff_registration_requests WHERE id=? AND status='PENDING'
      )`).bind(requestId),
    new AuditRepository(db).prepareAppend(createAuditEvent(context,
      "WORKFORCE_STAFF_REGISTRATION_SUBMITTED","workforce_staff_registration_request",requestId,
      {status:"PENDING",centerId:selectedCenterId,governmentIdStored:false,bankingStored:bankAccountLast4!==null,consentVersion},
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

async function sha256Hex(value:string|ArrayBuffer):Promise<string>{
  const source=typeof value==="string"?new TextEncoder().encode(value):new Uint8Array(value);
  const bytes=new Uint8Array(source.byteLength);
  bytes.set(source);
  const digest=await crypto.subtle.digest("SHA-256",bytes.buffer);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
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
