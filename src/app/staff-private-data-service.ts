import type { RequestContext } from "./request-context";
import { decryptStaffRegistrationPii } from "./staff-registration-pii";
import type { PersonGender } from "../modules/identity/domain/person";
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

export interface StaffPrivateDataProjection {
  staffMemberId: CanonicalId<"staff_member">;
  governmentId: { number: string | null; issueDate: string | null; issuePlace: string | null } | null;
  bank: { name: string | null; accountNumber: string | null; accountHolder: string | null; branch: string | null } | null;
  documents: StaffPrivateDocumentMetadata[];
  source: "APPROVED_REGISTRATION" | "STAFF_RECORD";
}

export interface StaffPrivateDocumentMetadata {
  id: CanonicalId<"staff_private_document">;
  side: "front" | "back" | "unspecified";
  mimeType: string;
  byteSize: number;
  createdAt: string;
}

/** PAP-2444/PAP-2488: original evidence, not the mutable Staff profile or edit CAS. */
export interface ApprovedStaffRegistrationEvidence {
  registrationId: CanonicalId<"workforce_staff_registration_request">;
  staffMemberId: CanonicalId<"staff_member">;
  selectedCenterId: CanonicalId<"center">;
  submittedAt: string;
  registrationVersion: number;
  consentAccepted: true | null;
  original: {
    legalName: string; email: string; mobile: string | null;
    dateOfBirth: string | null; gender: PersonGender | null; currentAddress: string | null;
    governmentIdNumber: string | null; bankName: string | null;
    bankAccountNumber: string | null; bankAccountHolder: string | null; bankBranch: string | null;
  };
  documents: StaffPrivateDocumentMetadata[];
  /** Independent protected document authority; never inferred from ordinary Staff read. */
  documentMetadataAuthorized: boolean;
}
type ApprovedEvidenceRow = {
  id: string; approved_staff_member_id: string; selected_center_id: string;
  display_label: string; email_normalized: string; mobile: string | null;
  submitted_at: string; version: number; pii_ciphertext: string | null;
};
type StaffRow = { government_id: string | null; government_id_issue_date: string | null; government_id_issue_place: string | null };
type RegistrationRow = { id: string; pii_ciphertext: string | null };
type DocumentRow = { id: string; side: "front" | "back" | "unspecified"; mime_type: string; byte_size: number; created_at: string; object_key: string; sha256: string };

export class StaffPrivateDataService {
  constructor(
    private readonly db: D1Database,
    private readonly access: AccessService,
    private readonly piiKey: string | undefined,
    private readonly bucket: R2Bucket | undefined,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async get(context: RequestContext, principal: AccessPrincipal, staffMemberId: CanonicalId<"staff_member">, centerId?: CanonicalId<"center">): Promise<StaffPrivateDataProjection> {
    await this.authorize(principal, staffMemberId, centerId);
    const staff = await this.staffRow(staffMemberId);
    const registration = await this.approvedRegistration(staffMemberId);
    let governmentId = staff.government_id || staff.government_id_issue_date || staff.government_id_issue_place
      ? { number: staff.government_id, issueDate: staff.government_id_issue_date, issuePlace: staff.government_id_issue_place }
      : null;
    let bank: StaffPrivateDataProjection["bank"] = null;
    if (registration?.pii_ciphertext) {
      const privateData = await this.registrationPii(registration);
      if (privateData.governmentIdNumber) {
        governmentId = { number: privateData.governmentIdNumber, issueDate: staff.government_id_issue_date, issuePlace: staff.government_id_issue_place };
      }
      if (privateData.bankName || privateData.bankAccountNumber || privateData.bankAccountHolder || privateData.bankBranch) {
        bank = { name: privateData.bankName, accountNumber: privateData.bankAccountNumber, accountHolder: privateData.bankAccountHolder, branch: privateData.bankBranch };
      }
    }
    const documents = (await this.documentRows(staffMemberId)).map(publicDocument);
    await this.audit(context, principal, "WORKFORCE_STAFF_PRIVATE_DATA_VIEWED", staffMemberId, centerId, {
      categories: ["government_id", "bank", "government_id_documents"],
      source: registration ? "APPROVED_REGISTRATION" : "STAFF_RECORD",
    });
    return { staffMemberId, governmentId, bank, documents, source: registration ? "APPROVED_REGISTRATION" : "STAFF_RECORD" };
  }

  /** Exact selected record binding. Ambiguous history never auto-selects a submission. */
  async resolveApprovedRegistrationLink(
    context: RequestContext, principal: AccessPrincipal,
    staffMemberId: CanonicalId<"staff_member">, centerId: CanonicalId<"center">,
  ): Promise<{
    staffMemberId: CanonicalId<"staff_member">; selectedCenterId: CanonicalId<"center">;
    status: "AVAILABLE" | "UNAVAILABLE" | "AMBIGUOUS";
    registrationId: CanonicalId<"workforce_staff_registration_request"> | null;
    registrationVersion: number | null;
  }> {
    if (![staffMemberId, centerId].every(value => typeof value === "string" && isCanonicalId(value)))
      throw new DomainError({ code: ErrorCode.InvalidInput, message: "Explicit Staff and Center are required", category: "validation", httpStatus: 400 });
    const denied = () => new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Staff registration link is not authorized", category: "forbidden", httpStatus: 403 });
    if (principal.externalProvider === "support") throw denied();
    const authorize = async () => {
      await this.authorizeRegistrationRecord(principal, staffMemberId, centerId);
    };
    const read = async () => {
      const result = await this.db.prepare(
        "SELECT id,version FROM workforce_staff_registration_requests WHERE approved_staff_member_id=? AND selected_center_id=? AND status='APPROVED' ORDER BY id LIMIT 2"
      ).bind(staffMemberId, centerId).all<{ id: string; version: number }>();
      return result.results.map(row => {
        if (!isCanonicalId(row.id) || !Number.isSafeInteger(row.version) || row.version < 1) storageUnavailable();
        return { id: parseCanonicalId<"workforce_staff_registration_request">(row.id), version: row.version };
      });
    };
    await authorize();
    const first = await read();
    await authorize();
    const confirmed = await read();
    if (JSON.stringify(first) !== JSON.stringify(confirmed))
      throw new DomainError({ code: ErrorCode.Conflict, message: "Staff registration link changed; reload", category: "conflict", httpStatus: 409 });
    await authorize();
    const status = first.length === 1 ? "AVAILABLE" : first.length === 0 ? "UNAVAILABLE" : "AMBIGUOUS";
    const linked = first.length === 1 ? first[0]! : null;
    const result = {
      staffMemberId, selectedCenterId: centerId, status,
      registrationId: linked?.id ?? null, registrationVersion: linked?.version ?? null,
    } as const;
    await this.audit(context, principal, "WORKFORCE_STAFF_REGISTRATION_LINK_VIEWED", staffMemberId, centerId,
      { status, registrationId: result.registrationId, registrationVersion: result.registrationVersion });
    // PAP-2536: the asynchronous audit is not a final record or authority fence.
    await authorize();
    if (JSON.stringify(confirmed) !== JSON.stringify(await read()))
      throw new DomainError({ code: ErrorCode.Conflict, message: "Staff registration link changed; reload", category: "conflict", httpStatus: 409 });
    await authorize();
    return result;
  }
  /** Internal read unit only. A future transport must preserve the same record boundary. */
  async getApprovedRegistrationEvidence(
    context: RequestContext, principal: AccessPrincipal,
    staffMemberId: CanonicalId<"staff_member">,
    registrationId: CanonicalId<"workforce_staff_registration_request">,
    centerId: CanonicalId<"center">,
  ): Promise<ApprovedStaffRegistrationEvidence> {
    if (![staffMemberId, registrationId, centerId].every(value => typeof value === "string" && isCanonicalId(value))) {
      throw new DomainError({ code: ErrorCode.InvalidInput, message: "Explicit Staff, registration and Center are required", category: "validation", httpStatus: 400 });
    }
    if (principal.externalProvider === "support") {
      throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Staff registration evidence is not available in support mode", category: "forbidden", httpStatus: 403 });
    }
    const authorize = () => this.authorizeRegistrationRecord(principal, staffMemberId, centerId);
    await authorize();
    const read = () => this.db.prepare(
      "SELECT r.id,r.approved_staff_member_id,r.selected_center_id,r.display_label,r.email_normalized,r.mobile,r.submitted_at,r.version,r.pii_ciphertext " +
      "FROM workforce_staff_registration_requests r JOIN centers c ON c.id=r.selected_center_id AND c.status='active' " +
      "WHERE r.id=? AND r.approved_staff_member_id=? AND r.selected_center_id=? AND r.status='APPROVED'"
    ).bind(registrationId, staffMemberId, centerId).first<ApprovedEvidenceRow>();
    const row = await read();
    if (!row || row.id !== registrationId || row.approved_staff_member_id !== staffMemberId || row.selected_center_id !== centerId) {
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff registration evidence was not found", category: "not_found", httpStatus: 404 });
    }
    if (typeof row.display_label !== "string" || !row.display_label.trim() ||
      typeof row.email_normalized !== "string" || !row.email_normalized.trim() ||
      typeof row.submitted_at !== "string" || !Number.isFinite(Date.parse(row.submitted_at)) ||
      !Number.isSafeInteger(row.version) || row.version < 1) storageUnavailable();
    const pii = row.pii_ciphertext ? await this.registrationPii(row) : null;
    if (row.pii_ciphertext !== null && (!pii || typeof pii !== "object" || Array.isArray(pii))) storageUnavailable();
    if (pii && Object.hasOwn(pii, "consentAccepted") && pii.consentAccepted !== true) storageUnavailable();
    // PAP-2486: ordinary record read admits scalar original evidence, never protected documents.
    const documentMetadataAuthorized = await this.canReadDocumentMetadata(principal, staffMemberId, centerId);
    const rows = documentMetadataAuthorized ? (await this.db.prepare(
      "SELECT id,side,mime_type,byte_size,created_at FROM workforce_staff_registration_documents WHERE registration_request_id=? ORDER BY side,id"
    ).bind(registrationId).all<Pick<DocumentRow, "id" | "side" | "mime_type" | "byte_size" | "created_at">>()).results : [];
    const originalText = (value: unknown): string | null => {
      if (value === null || value === undefined) return null;
      if (typeof value !== "string") storageUnavailable();
      return value;
    };
    const documentSides = new Set<string>();
    const documents = rows.map(document => {
      if (!isCanonicalId(document.id) || (document.side !== "front" && document.side !== "back") ||
        documentSides.has(document.side) || !["image/jpeg", "image/png", "image/webp"].includes(document.mime_type) ||
        !Number.isSafeInteger(document.byte_size) || document.byte_size < 1 || document.byte_size > 5242880 ||
        typeof document.created_at !== "string" || !Number.isFinite(Date.parse(document.created_at))) integrityFailure();
      documentSides.add(document.side);
      return publicDocument(document);
    });
    const evidence: ApprovedStaffRegistrationEvidence = {
      registrationId, staffMemberId, selectedCenterId: centerId, submittedAt: row.submitted_at,
      registrationVersion: row.version, consentAccepted: pii?.consentAccepted === true ? true : null,
      original: {
        legalName: row.display_label, email: row.email_normalized, mobile: originalText(row.mobile),
        dateOfBirth: originalText(pii?.dateOfBirth), gender: pii?.gender ?? null, currentAddress: originalText(pii?.currentAddress),
        governmentIdNumber: originalText(pii?.governmentIdNumber), bankName: originalText(pii?.bankName),
        bankAccountNumber: originalText(pii?.bankAccountNumber), bankAccountHolder: originalText(pii?.bankAccountHolder),
        bankBranch: originalText(pii?.bankBranch),
      },
      documents, documentMetadataAuthorized,
    };
    // Re-attest scope and the exact original record after reading sensitive data.
    await authorize();
    const verifyRecord = async () => {
      if (JSON.stringify(row) !== JSON.stringify(await read()))
        throw new DomainError({ code: ErrorCode.Conflict, message: "Staff registration evidence changed; reload", category: "conflict", httpStatus: 409 });
    };
    await verifyRecord();
    if (evidence.documentMetadataAuthorized && !await this.canReadDocumentMetadata(principal, staffMemberId, centerId)) {
      evidence.documents = [];
      evidence.documentMetadataAuthorized = false;
    }
    await authorize();
    await this.audit(context, principal, "WORKFORCE_STAFF_REGISTRATION_EVIDENCE_VIEWED", staffMemberId, centerId,
      { registrationId, registrationVersion: row.version, categories: evidence.documentMetadataAuthorized
        ? ["original_submission", "document_metadata"] : ["original_submission"] });
    // PAP-2536: after asynchronous audit, re-attest the exact original record,
    // ordinary authority, and independent document permission. Never disclose stale evidence.
    await authorize();
    await verifyRecord();
    if (evidence.documentMetadataAuthorized && !await this.canReadDocumentMetadata(principal, staffMemberId, centerId)) {
      evidence.documents = [];
      evidence.documentMetadataAuthorized = false;
    }
    await authorize();
    return evidence;
  }

  async document(context: RequestContext, principal: AccessPrincipal, staffMemberId: CanonicalId<"staff_member">, documentId: CanonicalId<"staff_private_document">, centerId?: CanonicalId<"center">): Promise<{ metadata: StaffPrivateDocumentMetadata; bytes: ArrayBuffer }> {
    await this.authorize(principal, staffMemberId, centerId);
    await this.staffRow(staffMemberId);
    const row = await this.documentRow(staffMemberId, documentId);
    if (!row) notFoundDocument();
    const bucket = this.bucket;
    if (!bucket) storageUnavailable();
    let object: R2ObjectBody | null;
    try { object = await bucket.get(row.object_key); } catch (cause) { storageUnavailable(cause); }
    if (!object) integrityFailure();
    if (object.size !== row.byte_size || object.httpMetadata?.contentType !== row.mime_type || object.customMetadata?.sha256 !== row.sha256) integrityFailure();
    let bytes: ArrayBuffer;
    try { bytes = await new Response(object.body).arrayBuffer(); } catch (cause) { storageUnavailable(cause); }
    await this.audit(context, principal, "WORKFORCE_STAFF_PRIVATE_DOCUMENT_VIEWED", staffMemberId, centerId, { documentId, side: row.side });
    return { metadata: publicDocument(row), bytes };
  }

  private async authorizeRegistrationRecord(principal: AccessPrincipal, staffMemberId: CanonicalId<"staff_member">, centerId: CanonicalId<"center">): Promise<void> {
    await this.access.authorizeSurface(principal, "BO", { centerId });
    await this.access.authorize(principal, "staff.record.view", { centerId, targetStaffMemberId: staffMemberId });
    await this.requireDirectTargetCenter(staffMemberId, centerId);
    if (!await this.db.prepare("SELECT 1 ok FROM centers WHERE id=? AND status='active'").bind(centerId).first())
      throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Selected Center is not active", category: "forbidden", httpStatus: 403 });
  }

  private async canReadDocumentMetadata(principal: AccessPrincipal, staffMemberId: CanonicalId<"staff_member">, centerId: CanonicalId<"center">): Promise<boolean> {
    try {
      await this.access.authorize(principal, "staff.record.private.view", { centerId, targetStaffMemberId: staffMemberId });
      return true;
    } catch (error) {
      if (error instanceof DomainError && error.code === ErrorCode.AccessPermissionDenied && error.httpStatus === 403) return false;
      throw error;
    }
  }

  /** The historical mixed capability remains the genuine protected-document gate. */
  async authorize(principal: AccessPrincipal, staffMemberId: CanonicalId<"staff_member">, centerId?: CanonicalId<"center">): Promise<void> {
    const resource = { ...(centerId ? { centerId } : {}), targetStaffMemberId: staffMemberId };
    await this.access.authorize(principal, "staff.record.private.view", resource);
    if (centerId) await this.requireDirectTargetCenter(staffMemberId, centerId);
  }

  private async requireDirectTargetCenter(staffMemberId: CanonicalId<"staff_member">, centerId: CanonicalId<"center">): Promise<void> {
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`SELECT 1 ok
      FROM access_users u
      JOIN access_role_assignments a ON a.user_id=u.id
      JOIN access_roles r ON r.id=a.role_id
      WHERE u.staff_member_id=? AND u.status='active'
        AND a.scope_type='CENTER' AND a.scope_id=? AND a.status='active'
        AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
        AND r.status='active'
        AND EXISTS(SELECT 1 FROM access_role_permissions rp WHERE rp.role_id=r.id)
      LIMIT 1`).bind(staffMemberId, centerId, at, at).first<{ ok: number }>();
    if (!row) throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Target Staff is outside the authorized Center context", category: "forbidden", httpStatus: 403 });
  }

  private async staffRow(staffMemberId: CanonicalId<"staff_member">): Promise<StaffRow> {
    const row = await this.db.prepare(`SELECT government_id,government_id_issue_date,government_id_issue_place FROM workforce_staff_members WHERE id=?`).bind(staffMemberId).first<StaffRow>();
    if (!row) throw new DomainError({ code: ErrorCode.WorkforceStaffMemberNotFound, message: "StaffMember was not found", category: "not_found", httpStatus: 404 });
    return row;
  }

  private approvedRegistration(staffMemberId: CanonicalId<"staff_member">): Promise<RegistrationRow | null> {
    return this.db.prepare(`SELECT id,pii_ciphertext FROM workforce_staff_registration_requests
      WHERE status='APPROVED' AND approved_staff_member_id=? ORDER BY reviewed_at DESC,id DESC LIMIT 1`).bind(staffMemberId).first<RegistrationRow>();
  }

  private async registrationPii(row: RegistrationRow) {
    const key = this.piiKey?.trim();
    if (!key || !row.pii_ciphertext) storageUnavailable();
    try { return await decryptStaffRegistrationPii(row.pii_ciphertext, key, row.id); }
    catch (cause) { storageUnavailable(cause); }
  }

  private documentRows(staffMemberId: CanonicalId<"staff_member">) {
    return this.db.prepare(`SELECT d.id,d.side,d.mime_type,d.byte_size,d.created_at,d.object_key,d.sha256
      FROM workforce_staff_registration_documents d
      JOIN workforce_staff_registration_requests r ON r.id=d.registration_request_id
      WHERE r.status='APPROVED' AND r.approved_staff_member_id=?
      UNION ALL
      SELECT d.id,d.side,d.mime_type,d.byte_size,d.created_at,d.object_key,d.sha256
      FROM workforce_staff_documents d WHERE d.staff_member_id=?
      ORDER BY created_at,id`).bind(staffMemberId, staffMemberId).all<DocumentRow>().then((result) => result.results);
  }

  private documentRow(staffMemberId: CanonicalId<"staff_member">, documentId: CanonicalId<"staff_private_document">) {
    return this.db.prepare(`SELECT id,side,mime_type,byte_size,created_at,object_key,sha256 FROM (
      SELECT d.id,d.side,d.mime_type,d.byte_size,d.created_at,d.object_key,d.sha256
      FROM workforce_staff_registration_documents d
      JOIN workforce_staff_registration_requests r ON r.id=d.registration_request_id
      WHERE r.status='APPROVED' AND r.approved_staff_member_id=?
      UNION ALL
      SELECT d.id,d.side,d.mime_type,d.byte_size,d.created_at,d.object_key,d.sha256
      FROM workforce_staff_documents d WHERE d.staff_member_id=?
    ) WHERE id=? LIMIT 1`).bind(staffMemberId, staffMemberId, documentId).first<DocumentRow>();
  }

  private async audit(context: RequestContext, principal: AccessPrincipal, action: string, staffMemberId: CanonicalId<"staff_member">, centerId: CanonicalId<"center"> | undefined, payload: Record<string, unknown>) {
    const event = createAuditEvent(context, action, "staff_member", staffMemberId, { ...payload, scopeType: centerId ? "CENTER" : "GLOBAL", ...(centerId ? { centerId } : {}) }, { type: "user", id: principal.userId }, this.clock().toISOString());
    await new AuditRepository(this.db).prepareAppend(event).run();
  }
}

function publicDocument(row: Pick<DocumentRow, "id" | "side" | "mime_type" | "byte_size" | "created_at">): StaffPrivateDocumentMetadata {
  return { id: parseCanonicalId<"staff_private_document">(row.id), side: row.side, mimeType: row.mime_type, byteSize: row.byte_size, createdAt: row.created_at };
}
function notFoundDocument(): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentNotFound, message: "Staff document was not found", category: "not_found", httpStatus: 404 }); }
function storageUnavailable(cause?: unknown): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentStorageUnavailable, message: "Staff private data storage is unavailable", category: "infrastructure", httpStatus: 503, retryable: true, ...(cause === undefined ? {} : { cause }) }); }
function integrityFailure(): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentIntegrityError, message: "Staff private document integrity check failed", category: "internal", httpStatus: 500 }); }
