import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import { staffDocumentObjectKey, type PrivateStaffDocumentStorage } from "./private-staff-document-storage";
import { normalizePersonMobile } from "../../identity/application/person-actor-bootstrap";
import { prepareStaffRecordCreation } from "./staff-record-creation";

export interface StaffRecordAuthorizer {
  authorize(principal: AccessPrincipal, permissionKey: string, resource: AccessResourceContext): Promise<void>;
  authorizeSelfProfileMutation?(principal: AccessPrincipal, targetStaffMemberId: CanonicalId<"staff_member">): Promise<void>;
  authorizeInternalDirectoryRead(principal: AccessPrincipal): Promise<void>;
}

export interface BroadStaffRecord { id: CanonicalId<"staff_member">; displayLabel: string; status: "active" | "inactive"; department: string | null; roleLabel: string | null }
export interface PrivateStaffProfile extends BroadStaffRecord { email: string | null; mobile: string | null; employmentType: string | null; dateOfBirth: string | null; gender: string | null; governmentId: string | null; governmentIdIssueDate: string | null; governmentIdIssuePlace: string | null; legalAddress: string | null; startDate: string | null }
export type OperationalStaffProfile = Omit<PrivateStaffProfile, "governmentId" | "governmentIdIssueDate" | "governmentIdIssuePlace">;
export type StaffProfileInput = Partial<Omit<PrivateStaffProfile, "id" | "status">>;
export interface PrivateStaffDocumentMetadata { id: CanonicalId<"staff_document">; kind: "government_id"; side: "front" | "back" | "unspecified"; mimeType: string; byteSize: number; sha256: string; createdAt: string }

interface ProfileRow extends Record<string, unknown> { id: string; display_label: string; status: "active" | "inactive"; person_id?: string | null; person_mobile?: string | null; person_version?: number | null }
interface DocumentRow { id: string; document_kind: "government_id"; side: "front" | "back" | "unspecified"; object_key: string; mime_type: string; byte_size: number; sha256: string; created_at: string }

export class StaffRecordsService {
  constructor(private readonly db: D1Database, private readonly authorizer: StaffRecordAuthorizer, private readonly storage?: PrivateStaffDocumentStorage) {}

  async create(context: RequestContext, principal: AccessPrincipal, input: { displayLabel: string } & StaffProfileInput): Promise<CanonicalId<"staff_member">> {
    await this.authorizer.authorize(principal, "staff.record.create", {});
    const id = createCanonicalId<"staff_member">(); const at = new Date().toISOString();
    const prepared = prepareStaffRecordCreation(this.db, context, principal, input, id, at);
    try { await new D1AtomicWriter(this.db).commit(prepared.statements); } catch (cause) { mapStaffWriteError(cause); }
    return id;
  }

  async get(principal: AccessPrincipal, id: CanonicalId<"staff_member">): Promise<OperationalStaffProfile> { await this.authorizer.authorize(principal, "staff.record.view", {}); return operationalProfile(await this.readProfile(id, false)); }
  async listBroad(principal: AccessPrincipal): Promise<BroadStaffRecord[]> { requireLinkedStaff(principal); await this.authorizer.authorizeInternalDirectoryRead(principal); return this.readBroadRecords(); }
  async listAdminBroad(principal: AccessPrincipal): Promise<BroadStaffRecord[]> { await this.authorizer.authorize(principal, "staff.record.view", {}); return this.readBroadRecords(); }

  async update(context: RequestContext, principal: AccessPrincipal, id: CanonicalId<"staff_member">, input: StaffProfileInput): Promise<void> { await this.authorizer.authorize(principal, "staff.record.update", {}); await this.updateProfile(context, principal, id, input, "WORKFORCE_STAFF_UPDATED"); }
  async setStatus(context: RequestContext, principal: AccessPrincipal, id: CanonicalId<"staff_member">, status: "active" | "inactive"): Promise<void> {
    await this.authorizer.authorize(principal, "staff.record.status.manage", {});
    const current = await this.db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`).bind(id).first<{ status: "active" | "inactive" }>();
    if (!current) staffNotFound();
    if (current.status === status) staffConflict("Staff status is already in the requested state");
    const at = new Date().toISOString();
    const event = createAuditEvent(context, status === "active" ? "WORKFORCE_STAFF_ACTIVATED" : "WORKFORCE_STAFF_DEACTIVATED", "staff_member", id, {}, { type: "user", id: principal.userId }, at);
    const result = await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE workforce_staff_members SET status=?,updated_at=? WHERE id=? AND status=?`).bind(status, at, id, current.status),
      prepareConditionalStaffAudit(this.db, event, id, at),
    ]);
    if (Number(result[0]?.meta.changes ?? 0) !== 1) staffConflict("Staff status changed concurrently");
  }

  async getSelfProfile(principal: AccessPrincipal): Promise<PrivateStaffProfile> { const id = requireLinkedStaff(principal); await this.authorizer.authorize(principal, "staff.profile.view_self", { targetStaffMemberId: id }); return this.readProfile(id, true); }
  async updateSelfProfile(context: RequestContext, principal: AccessPrincipal, input: Pick<StaffProfileInput, "email" | "mobile" | "legalAddress">): Promise<void> { const id = requireLinkedStaff(principal); await this.authorizeSelfProfileMutation(principal, id); await this.updateProfile(context, principal, id, input, "WORKFORCE_STAFF_SELF_PROFILE_UPDATED"); }

  async uploadSelfDocument(principal: AccessPrincipal, input: { body: ArrayBuffer; mimeType: string; side: "front" | "back" | "unspecified"; extension: string }): Promise<PrivateStaffDocumentMetadata> {
    const staffMemberId = requireLinkedStaff(principal);
    await this.authorizeSelfProfileMutation(principal, staffMemberId);
    validateDocumentInput(input);
    const storage = this.storage;
    if (!storage) documentStorageUnavailable();
    const id = createCanonicalId<"staff_document">();
    const sha256 = bytesToHex(await crypto.subtle.digest("SHA-256", input.body));
    const objectKey = staffDocumentObjectKey(staffMemberId, id, input.side, input.extension);
    let stored: { byteSize: number; etag: string };
    try { stored = await storage.put({ objectKey, body: input.body, mimeType: input.mimeType, sha256 }); }
    catch (cause) { documentStorageUnavailable(cause); }
    if (stored.byteSize !== input.body.byteLength) documentIntegrity("Private document storage size did not match the uploaded body");
    const at = new Date().toISOString();
    try {
      await this.db.prepare(`INSERT INTO workforce_staff_documents(id,staff_member_id,document_kind,side,object_key,sha256,mime_type,byte_size,created_at,created_by_user_id) VALUES(?,?,'government_id',?,?,?,?,?,?,?)`).bind(id, staffMemberId, input.side, objectKey, sha256, input.mimeType, stored.byteSize, at, principal.userId).run();
    } catch (cause) { mapStaffWriteError(cause); }
    return { id, kind: "government_id", side: input.side, mimeType: input.mimeType, byteSize: stored.byteSize, sha256, createdAt: at };
  }

  async listSelfDocuments(principal: AccessPrincipal): Promise<PrivateStaffDocumentMetadata[]> { const id = requireLinkedStaff(principal); await this.authorizer.authorize(principal, "staff.profile.view_self", { targetStaffMemberId: id }); const rows = await this.db.prepare(`SELECT id,document_kind,side,object_key,mime_type,byte_size,sha256,created_at FROM workforce_staff_documents WHERE staff_member_id=? ORDER BY side,id`).bind(id).all<DocumentRow>(); return rows.results.map(publicDocumentMetadata); }
  async getSelfDocument(principal: AccessPrincipal, documentId: CanonicalId<"staff_document">): Promise<{ body: R2ObjectBody; metadata: PrivateStaffDocumentMetadata; headers: Readonly<Record<string, string>> }> {
    const id = requireLinkedStaff(principal);
    await this.authorizer.authorize(principal, "staff.profile.view_self", { targetStaffMemberId: id });
    const storage = this.storage;
    if (!storage) documentStorageUnavailable();
    const row = await this.db.prepare(`SELECT id,document_kind,side,object_key,mime_type,byte_size,sha256,created_at FROM workforce_staff_documents WHERE id=? AND staff_member_id=?`).bind(documentId, id).first<DocumentRow>();
    if (!row) documentNotFound();
    let object: R2ObjectBody | null;
    try { object = await storage.get(row.object_key); }
    catch (cause) { documentStorageUnavailable(cause); }
    if (!object) documentIntegrity("Private document object is missing");
    if (object.size !== row.byte_size || object.customMetadata?.sha256 !== row.sha256 || object.httpMetadata?.contentType !== row.mime_type) documentIntegrity("Private document metadata integrity check failed");
    return { body: object, metadata: publicDocumentMetadata(row), headers: { "Cache-Control": "private, no-store", "Content-Type": row.mime_type, "Content-Length": String(row.byte_size), "X-Content-Type-Options": "nosniff" } };
  }

  private async authorizeSelfProfileMutation(principal: AccessPrincipal, staffMemberId: CanonicalId<"staff_member">): Promise<void> {
    if (this.authorizer.authorizeSelfProfileMutation) {
      await this.authorizer.authorizeSelfProfileMutation(principal, staffMemberId);
      return;
    }
    await this.authorizer.authorize(principal, "staff.profile.update_self", { targetStaffMemberId: staffMemberId });
  }

  private async readBroadRecords(): Promise<BroadStaffRecord[]> { const result = await this.db.prepare(`SELECT id,display_label,status,department,role_label FROM workforce_staff_members ORDER BY display_label,id`).all<{ id: string; display_label: string; status: "active" | "inactive"; department: string | null; role_label: string | null }>(); return result.results.map((row) => ({ id: parseCanonicalId<"staff_member">(row.id), displayLabel: row.display_label, status: row.status, department: row.department, roleLabel: row.role_label })); }
  private async readProfile(id: CanonicalId<"staff_member">, activeOnly: boolean): Promise<PrivateStaffProfile> {
    const row = await this.db.prepare("SELECT w.*,l.person_id AS person_id,p.mobile AS person_mobile,p.version AS person_version FROM workforce_staff_members w LEFT JOIN person_staff_member_links l ON l.staff_member_id=w.id LEFT JOIN persons p ON p.id=l.person_id WHERE w.id=?").bind(id).first<ProfileRow>();
    if (!row) staffNotFound();
    if (activeOnly && row.status !== "active") staffInactive();
    return mapProfile(row);
  }
  private async updateProfile(context: RequestContext, principal: AccessPrincipal, id: CanonicalId<"staff_member">, input: StaffProfileInput, action: string): Promise<void> {
    const current = await this.db.prepare("SELECT w.*,l.person_id AS person_id,p.mobile AS person_mobile,p.version AS person_version FROM workforce_staff_members w LEFT JOIN person_staff_member_links l ON l.staff_member_id=w.id LEFT JOIN persons p ON p.id=l.person_id WHERE w.id=?").bind(id).first<ProfileRow>();
    if (!current) staffNotFound();
    const hasMobileInput = Object.hasOwn(input, "mobile") && input.mobile !== undefined;
    const personId = typeof current.person_id === "string" ? current.person_id : null;
    const personMobile = personId ? optional(current.person_mobile) : null;
    const personVersion = typeof current.person_version === "number" ? current.person_version : null;
    let requestedMobile: string | null = null;
    if (hasMobileInput) {
      requestedMobile = personId ? normalizePersonMobile(input.mobile ?? null) : optional(input.mobile);
    }
    if (personId && hasMobileInput && personVersion === null) staffConflict("Linked Person is unavailable");
    const personMobileChanged = Boolean(personId) && hasMobileInput && requestedMobile !== personMobile;
    const merged = { ...mapProfile(current), ...input, mobile: personId ? personMobile : (hasMobileInput ? requestedMobile : optional(current.mobile)) };
    const staffMobileToPersist = personId ? optional(current.mobile) : merged.mobile;
    const at = new Date().toISOString();
    const values = normalizeProfile({ ...merged, mobile: personId ? null : staffMobileToPersist });
    const staffAssignments = ["display_label=?", "email=?"];
    const staffBindings: unknown[] = [required(merged.displayLabel), values[0]];
    if (!personId) {
      staffAssignments.push("mobile=?");
      staffBindings.push(values[1]);
    }
    staffAssignments.push("employment_type=?", "department=?", "role_label=?", "date_of_birth=?", "gender=?", "government_id=?", "government_id_issue_date=?", "government_id_issue_place=?", "legal_address=?", "start_date=?", "updated_at=?");
    staffBindings.push(...values.slice(2), at, id);
    const personMobileStatements: D1PreparedStatement[] = [];
    if (personMobileChanged && personId && personVersion !== null) {
      const personEvent = createAuditEvent(context, "identity.person_mobile_updated", "person", parseCanonicalId<"person">(personId), { sourceType: "STAFF", sourceId: id, changedFields: ["mobile"] }, { type: "user", id: principal.userId }, at);
      personMobileStatements.push(
        this.db.prepare("UPDATE persons SET mobile=?,updated_at=?,version=version+1 WHERE id=? AND version=?").bind(requestedMobile, at, personId, personVersion),
        this.db.prepare("INSERT INTO persons(id,mobile,created_at,updated_at,version) SELECT ?,NULL,?,?,1 WHERE changes()<>1").bind(personId, at, at),
        new AuditRepository(this.db).prepareAppend(personEvent),
      );
    }
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE workforce_staff_members SET "+staffAssignments.join(",")+" WHERE id=?").bind(...staffBindings),
        ...personMobileStatements,
        new AuditRepository(this.db).prepareAppend(createAuditEvent(context, action, "staff_member", id, { changedFields: Object.keys(input).sort() }, { type: "user", id: principal.userId }, at)),
      ]);
    } catch (cause) { mapStaffWriteError(cause); }
  }
}

function operationalProfile(profile: PrivateStaffProfile): OperationalStaffProfile { return { id: profile.id, displayLabel: profile.displayLabel, status: profile.status, department: profile.department, roleLabel: profile.roleLabel, email: profile.email, mobile: profile.mobile, employmentType: profile.employmentType, dateOfBirth: profile.dateOfBirth, gender: profile.gender, legalAddress: profile.legalAddress, startDate: profile.startDate }; }
function normalizeProfile(input: StaffProfileInput): unknown[] { return [optional(input.email), optional(input.mobile), optional(input.employmentType), optional(input.department), optional(input.roleLabel), optional(input.dateOfBirth), optional(input.gender), optional(input.governmentId), optional(input.governmentIdIssueDate), optional(input.governmentIdIssuePlace), optional(input.legalAddress), optional(input.startDate)]; }
function mapProfile(row: ProfileRow): PrivateStaffProfile { return { id: parseCanonicalId<"staff_member">(row.id), displayLabel: String(row.display_label), status: row.status, email: optional(row.email), mobile: typeof row.person_id === "string" ? optional(row.person_mobile) : optional(row.mobile), employmentType: optional(row.employment_type), department: optional(row.department), roleLabel: optional(row.role_label), dateOfBirth: optional(row.date_of_birth), gender: optional(row.gender), governmentId: optional(row.government_id), governmentIdIssueDate: optional(row.government_id_issue_date), governmentIdIssuePlace: optional(row.government_id_issue_place), legalAddress: optional(row.legal_address), startDate: optional(row.start_date) }; }
function required(value: unknown): string { if (typeof value !== "string") staffInvalid(); const result = value.trim(); if (!result || result.length > 160) staffInvalid(); return result; }
function optional(value: unknown): string | null { if (value === undefined || value === null || value === "") return null; if (typeof value !== "string") staffInvalid(); return value.trim() || null; }
function requireLinkedStaff(principal: AccessPrincipal): CanonicalId<"staff_member"> { if (!principal.staffMemberId) throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "A linked StaffMember is required", category: "forbidden", httpStatus: 403 }); return principal.staffMemberId; }
function validateDocumentInput(input: { body: ArrayBuffer; mimeType: string; side: string; extension: string }): void {
  if (!(input.body instanceof ArrayBuffer) || input.body.byteLength < 1) staffInvalid("Document body must be non-empty");
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(input.mimeType)) staffInvalid("Document MIME type is invalid");
  if (input.side !== "front" && input.side !== "back" && input.side !== "unspecified") staffInvalid("Document side is invalid");
  if (!/^[a-z0-9]+$/.test(input.extension)) staffInvalid("Document extension is invalid");
}
function mapStaffWriteError(cause: unknown): never {
  if (cause instanceof DomainError) throw cause;
  const message = String(cause);
  if (message.includes("UNIQUE constraint failed") || message.includes("idx_workforce_staff_members_email")) staffConflict("Staff data conflicts with an existing canonical record", cause);
  throw cause;
}
function staffInvalid(message = "Staff input is invalid"): never { throw new DomainError({ code: ErrorCode.WorkforceStaffInvalidInput, message, category: "validation", httpStatus: 400 }); }
function staffNotFound(): never { throw new DomainError({ code: ErrorCode.WorkforceStaffMemberNotFound, message: "StaffMember was not found", category: "not_found", httpStatus: 404 }); }
function staffInactive(): never { throw new DomainError({ code: ErrorCode.WorkforceStaffMemberInactive, message: "StaffMember is inactive", category: "forbidden", httpStatus: 403 }); }
function staffConflict(message: string, cause?: unknown): never { throw new DomainError({ code: ErrorCode.WorkforceStaffConflict, message, category: "conflict", httpStatus: 409, ...(cause === undefined ? {} : { cause }) }); }
function documentNotFound(): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentNotFound, message: "Staff document was not found", category: "not_found", httpStatus: 404 }); }
function documentStorageUnavailable(cause?: unknown): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentStorageUnavailable, message: "Private Staff document storage is unavailable", category: "infrastructure", httpStatus: 503, retryable: true, ...(cause === undefined ? {} : { cause }) }); }
function documentIntegrity(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceStaffDocumentIntegrityError, message, category: "internal", httpStatus: 500 }); }
function publicDocumentMetadata(row: DocumentRow): PrivateStaffDocumentMetadata { return { id: parseCanonicalId<"staff_document">(row.id), kind: row.document_kind, side: row.side, mimeType: row.mime_type, byteSize: row.byte_size, sha256: row.sha256, createdAt: row.created_at }; }
function bytesToHex(value: ArrayBuffer): string { return [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, "0")).join(""); }
function prepareConditionalStaffAudit(db: D1Database, event: ReturnType<typeof createAuditEvent>, id: CanonicalId<"staff_member">, updatedAt: string): D1PreparedStatement { return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_staff_members WHERE id=? AND updated_at=?)`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,id,updatedAt); }
