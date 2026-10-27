import type { RequestContext } from "./request-context";
import { decryptStaffRegistrationPii } from "./staff-registration-pii";
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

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

function publicDocument(row: DocumentRow): StaffPrivateDocumentMetadata {
  return { id: parseCanonicalId<"staff_private_document">(row.id), side: row.side, mimeType: row.mime_type, byteSize: row.byte_size, createdAt: row.created_at };
}
function notFoundDocument(): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentNotFound, message: "Staff document was not found", category: "not_found", httpStatus: 404 }); }
function storageUnavailable(cause?: unknown): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentStorageUnavailable, message: "Staff private data storage is unavailable", category: "infrastructure", httpStatus: 503, retryable: true, ...(cause === undefined ? {} : { cause }) }); }
function integrityFailure(): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentIntegrityError, message: "Staff private document integrity check failed", category: "internal", httpStatus: 500 }); }
