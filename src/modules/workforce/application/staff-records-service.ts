import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { PrivateStaffDocumentStorage } from "./private-staff-document-storage";

export interface StaffRecordAuthorizer {
  authorize(principal: AccessPrincipal, permissionKey: string, resource: AccessResourceContext): Promise<void>;
  authorizeInternalDirectoryRead(principal: AccessPrincipal): Promise<void>;
}

export interface BroadStaffRecord {
  id: CanonicalId<"staff_member">;
  displayLabel: string;
  status: "active" | "inactive";
  department: string | null;
  roleLabel: string | null;
}

export interface PrivateStaffProfile {
  id: CanonicalId<"staff_member">;
  displayLabel: string;
  email: string | null;
  mobile: string | null;
  employmentType: string | null;
  department: string | null;
  roleLabel: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  governmentId: string | null;
  governmentIdIssueDate: string | null;
  governmentIdIssuePlace: string | null;
  legalAddress: string | null;
  startDate: string | null;
  appAccess: string | null;
  companionAccess: boolean;
}

export interface PrivateStaffDocumentMetadata {
  id: CanonicalId<"staff_document">;
  kind: "government_id";
  side: "front" | "back" | "unspecified";
  mimeType: string;
  byteSize: number;
  sha256: string;
  importedAt: string;
}

interface ProfileRow extends Record<string, unknown> { id: string; display_label: string; companion_access: number }
interface DocumentRow { id: string; document_kind: "government_id"; side: "front" | "back" | "unspecified"; object_key: string; mime_type: string; byte_size: number; sha256: string; imported_at: string }

export class StaffRecordsService {
  constructor(private readonly db: D1Database, private readonly authorizer: StaffRecordAuthorizer, private readonly storage?: PrivateStaffDocumentStorage) {}

  async listBroad(principal: AccessPrincipal): Promise<BroadStaffRecord[]> {
    requireLinkedStaff(principal);
    await this.authorizer.authorizeInternalDirectoryRead(principal);
    const result = await this.db.prepare(`SELECT id,display_label,status,department,role_label FROM workforce_staff_members ORDER BY display_label,id`).all<{ id: string; display_label: string; status: "active" | "inactive"; department: string | null; role_label: string | null }>();
    return result.results.map((row) => ({ id: parseCanonicalId<"staff_member">(row.id), displayLabel: row.display_label, status: row.status, department: row.department, roleLabel: row.role_label }));
  }

  async getSelfProfile(principal: AccessPrincipal): Promise<PrivateStaffProfile> {
    const staffMemberId = requireLinkedStaff(principal);
    await this.authorizer.authorize(principal, "staff.profile.view_self", { targetStaffMemberId: staffMemberId });
    const row = await this.db.prepare(`SELECT id,display_label,email,mobile,employment_type,department,role_label,date_of_birth,gender,government_id,government_id_issue_date,government_id_issue_place,legal_address,start_date,app_access,companion_access FROM workforce_staff_members WHERE id=? AND status='active'`).bind(staffMemberId).first<ProfileRow>();
    if (!row) throw new Error("WORKFORCE_STAFF_MEMBER_NOT_FOUND_OR_INACTIVE");
    return { id: parseCanonicalId<"staff_member">(row.id), displayLabel: row.display_label, email: stringOrNull(row.email), mobile: stringOrNull(row.mobile), employmentType: stringOrNull(row.employment_type), department: stringOrNull(row.department), roleLabel: stringOrNull(row.role_label), dateOfBirth: stringOrNull(row.date_of_birth), gender: stringOrNull(row.gender), governmentId: stringOrNull(row.government_id), governmentIdIssueDate: stringOrNull(row.government_id_issue_date), governmentIdIssuePlace: stringOrNull(row.government_id_issue_place), legalAddress: stringOrNull(row.legal_address), startDate: stringOrNull(row.start_date), appAccess: stringOrNull(row.app_access), companionAccess: row.companion_access === 1 };
  }

  async listSelfDocuments(principal: AccessPrincipal): Promise<PrivateStaffDocumentMetadata[]> {
    const staffMemberId = requireLinkedStaff(principal);
    await this.authorizer.authorize(principal, "staff.profile.view_self", { targetStaffMemberId: staffMemberId });
    const result = await this.db.prepare(`SELECT id,document_kind,side,object_key,mime_type,byte_size,sha256,imported_at FROM workforce_staff_documents WHERE staff_member_id=? ORDER BY side,id`).bind(staffMemberId).all<DocumentRow>();
    return result.results.map(publicDocumentMetadata);
  }

  async getSelfDocument(principal: AccessPrincipal, documentId: CanonicalId<"staff_document">): Promise<{ body: R2ObjectBody; metadata: PrivateStaffDocumentMetadata; headers: Readonly<Record<string, string>> }> {
    if (!this.storage) throw new Error("WORKFORCE_PRIVATE_DOCUMENT_STORAGE_UNAVAILABLE");
    const staffMemberId = requireLinkedStaff(principal);
    await this.authorizer.authorize(principal, "staff.profile.view_self", { targetStaffMemberId: staffMemberId });
    const row = await this.db.prepare(`SELECT id,document_kind,side,object_key,mime_type,byte_size,sha256,imported_at FROM workforce_staff_documents WHERE id=? AND staff_member_id=?`).bind(documentId, staffMemberId).first<DocumentRow>();
    if (!row) throw new Error("WORKFORCE_STAFF_DOCUMENT_NOT_FOUND");
    const object = await this.storage.get(row.object_key);
    if (!object) throw new Error("WORKFORCE_STAFF_DOCUMENT_OBJECT_MISSING");
    if (object.size !== row.byte_size || object.customMetadata?.sha256 !== row.sha256 || object.httpMetadata?.contentType !== row.mime_type) throw new Error("WORKFORCE_STAFF_DOCUMENT_INTEGRITY_ERROR");
    return { body: object, metadata: publicDocumentMetadata(row), headers: { "Cache-Control": "private, no-store", "Content-Type": row.mime_type, "Content-Length": String(row.byte_size), "X-Content-Type-Options": "nosniff" } };
  }
}

function requireLinkedStaff(principal: AccessPrincipal): CanonicalId<"staff_member"> { if (!principal.staffMemberId) throw new Error("WORKFORCE_STAFF_MEMBER_REQUIRED"); return principal.staffMemberId; }
function stringOrNull(value: unknown): string | null { return typeof value === "string" ? value : null; }
function publicDocumentMetadata(row: DocumentRow): PrivateStaffDocumentMetadata { return { id: parseCanonicalId<"staff_document">(row.id), kind: row.document_kind, side: row.side, mimeType: row.mime_type, byteSize: row.byte_size, sha256: row.sha256, importedAt: row.imported_at }; }
