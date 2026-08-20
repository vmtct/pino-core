import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { LegacyIdMappingRepository } from "../../../platform/legacy-identity/legacy-id-mapping-repository";
import type { StaffMemberStatus } from "../domain/staff-member";
import { staffDocumentObjectKey } from "./private-staff-document-storage";

export interface NotionSourceValue { label: string; legacyId?: string | null }
export interface NotionStaffDocumentSource {
  sourceLegacyId: string;
  name: string;
  side: "front" | "back" | "unspecified";
  mimeType: string;
  byteSize: number;
  sha256: string;
  extension: string;
  sourceCreatedAt?: string | null;
  sourceUpdatedAt?: string | null;
}
export interface NotionStaffSourceRecord {
  pageId: string;
  name: string;
  userId: string;
  email: string;
  mobile: string;
  employmentStatus: string;
  department: string;
  functions: readonly NotionSourceValue[];
  programs: readonly NotionSourceValue[];
  appAccess: string;
  companionAccess: boolean;
  dateOfBirth: string;
  gender: string;
  governmentId: string;
  governmentIdIssueDate: string;
  governmentIdIssuePlace: string;
  legalAddress: string;
  documents: readonly NotionStaffDocumentSource[];
  employmentType: string;
  startDate: string;
  role: string;
  sourceCreatedAt?: string | null;
  sourceUpdatedAt?: string | null;
}

export interface StaffImportInventory {
  sourceScope: string;
  recordCount: number;
  documentCount: number;
  exactSourceFields: readonly string[];
  records: readonly NotionStaffSourceRecord[];
}
export interface StaffImportPlanItem {
  source: NotionStaffSourceRecord;
  action: "create" | "unchanged";
  canonicalId: CanonicalId<"staff_member">;
  checksum: string;
  documents: readonly { source: NotionStaffDocumentSource; documentId: CanonicalId<"staff_document">; objectKey: string }[];
}
export interface StaffImportPlan { sourceScope: string; inventoryChecksum: string; items: readonly StaffImportPlanItem[] }
export interface StaffImportResult { created: number; unchanged: number; sourceValues: number; documents: number }
export interface StaffImportVerification { ok: true; verifiedRecords: number; verifiedDocuments: number; inventoryChecksum: string }

export const NOTION_STAFF_SOURCE_FIELDS = [
  "page.id", "Name", "User ID", "Email", "Mobile", "Employment Status", "Department", "Functions", "Programs",
  "App Access", "Companion Access", "Date of Birth", "Gender", "CCCD", "ID Issue Date", "ID Issue Place",
  "LEG Address", "ID Documents", "Employment Type", "Start Date", "Role", "page.created_time", "page.last_edited_time",
] as const;

const SOURCE_SYSTEM = "notion";
const ENTITY_KIND = "staff_member";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export class NotionStaffImporter {
  private readonly mappings: LegacyIdMappingRepository;
  constructor(private readonly db: D1Database) { this.mappings = new LegacyIdMappingRepository(db); }

  inventory(sourceScope: string, records: readonly NotionStaffSourceRecord[]): StaffImportInventory {
    const scope = sourceScope.trim();
    if (!scope) throw new Error("NOTION_STAFF_SOURCE_SCOPE_REQUIRED");
    const seen = new Set<string>();
    const seenEmails = new Set<string>();
    const normalized = records.map((record) => normalizeRecord(record));
    for (const record of normalized) {
      if (seen.has(record.pageId)) throw new Error("NOTION_STAFF_SOURCE_DUPLICATE_ID");
      seen.add(record.pageId);
      const emailKey = record.email.toLowerCase();
      if (emailKey && seenEmails.has(emailKey)) throw new Error("NOTION_STAFF_SOURCE_AMBIGUOUS_IDENTITY");
      if (emailKey) seenEmails.add(emailKey);
    }
    return { sourceScope: scope, recordCount: normalized.length, documentCount: normalized.reduce((n, r) => n + r.documents.length, 0), exactSourceFields: NOTION_STAFF_SOURCE_FIELDS, records: normalized };
  }

  async plan(sourceScope: string, records: readonly NotionStaffSourceRecord[]): Promise<StaffImportPlan> {
    const inventory = this.inventory(sourceScope, records);
    const items: StaffImportPlanItem[] = [];
    for (const source of inventory.records) {
      const checksum = await checksumOf(source);
      const mapping = await this.mappings.findByLegacyId(SOURCE_SYSTEM, inventory.sourceScope, source.pageId);
      let canonicalId: CanonicalId<"staff_member">;
      let action: "create" | "unchanged";
      if (!mapping) {
        canonicalId = createCanonicalId<"staff_member">();
        action = "create";
      } else {
        if (mapping.entityKind !== ENTITY_KIND) throw new Error("NOTION_STAFF_MAPPING_CONFLICT");
        canonicalId = parseCanonicalId<"staff_member">(mapping.canonicalId);
        await this.assertExistingMatches(canonicalId, source, checksum);
        action = "unchanged";
      }
      const documents = await Promise.all(source.documents.map(async (document) => {
        const documentId = await deterministicDocumentId(canonicalId, document.sourceLegacyId);
        return { source: document, documentId, objectKey: staffDocumentObjectKey(canonicalId, documentId, document.side, document.extension) };
      }));
      items.push({ source, action, canonicalId, checksum, documents });
    }
    return { sourceScope: inventory.sourceScope, inventoryChecksum: await checksumOf(inventory.records), items };
  }

  dryRun(plan: StaffImportPlan): Readonly<StaffImportPlan> {
    return structuredClone(plan);
  }

  async apply(plan: StaffImportPlan, at = new Date().toISOString()): Promise<StaffImportResult> {
    const statements: D1PreparedStatement[] = [];
    let sourceValues = 0;
    let documents = 0;
    for (const item of plan.items) {
      if (item.action === "unchanged") continue;
      const s = item.source;
      statements.push(this.db.prepare(`INSERT INTO workforce_staff_members(
        id,display_label,status,email,mobile,employment_type,department,role_label,date_of_birth,gender,government_id,
        government_id_issue_date,government_id_issue_place,legal_address,start_date,app_access,companion_access,source_checksum,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
        item.canonicalId, s.name, sourceStatus(s.employmentStatus), nullable(s.email), nullable(s.mobile), nullable(s.employmentType), nullable(s.department),
        nullable(s.role), nullable(s.dateOfBirth), nullable(s.gender), nullable(s.governmentId), nullable(s.governmentIdIssueDate),
        nullable(s.governmentIdIssuePlace), nullable(s.legalAddress), nullable(s.startDate), nullable(s.appAccess), s.companionAccess ? 1 : 0,
        item.checksum, at, at,
      ));
      statements.push(this.mappings.prepareInsert({ id: createCanonicalId<"legacy_id_mapping">(), sourceSystem: SOURCE_SYSTEM, sourceScope: plan.sourceScope, legacyId: s.pageId, entityKind: ENTITY_KIND, canonicalId: item.canonicalId, createdAt: at, createdBy: null, metadata: { sourceFields: NOTION_STAFF_SOURCE_FIELDS, sourceChecksum: item.checksum, sourceCreatedAt: s.sourceCreatedAt ?? null, sourceUpdatedAt: s.sourceUpdatedAt ?? null } }));
      for (const [fieldKind, values] of [["function", s.functions], ["program", s.programs]] as const) {
        for (const [order, value] of values.entries()) {
          statements.push(this.db.prepare(`INSERT INTO workforce_staff_source_values(id,staff_member_id,field_kind,source_label,source_legacy_id,source_order,provenance_json,created_at) VALUES(?,?,?,?,?,?,?,?)`)
            .bind(createCanonicalId<"staff_source_value">(), item.canonicalId, fieldKind, value.label, nullable(value.legacyId ?? ""), order, JSON.stringify({ sourceSystem: SOURCE_SYSTEM, sourceScope: plan.sourceScope, sourcePageId: s.pageId, sourceProperty: fieldKind === "function" ? "Functions" : "Programs", sourceChecksum: item.checksum }), at));
          sourceValues++;
        }
      }
      statements.push(this.db.prepare(`INSERT INTO workforce_staff_source_values(id,staff_member_id,field_kind,source_label,source_legacy_id,source_order,provenance_json,created_at) VALUES(?,?,'unsupported',?,NULL,0,?,?)`)
        .bind(createCanonicalId<"staff_source_value">(), item.canonicalId, s.userId, JSON.stringify({ sourceSystem: SOURCE_SYSTEM, sourceScope: plan.sourceScope, sourcePageId: s.pageId, sourceProperty: "User ID", sourceChecksum: item.checksum }), at));
      sourceValues++;
      for (const document of item.documents) {
        statements.push(this.db.prepare(`INSERT INTO workforce_staff_documents(id,staff_member_id,document_kind,side,object_key,sha256,mime_type,byte_size,source_created_at,source_updated_at,imported_at,provenance_json) VALUES(?,?,'government_id',?,?,?,?,?,?,?,?,?)`)
          .bind(document.documentId, item.canonicalId, document.source.side, document.objectKey, document.source.sha256, document.source.mimeType, document.source.byteSize, nullable(document.source.sourceCreatedAt ?? ""), nullable(document.source.sourceUpdatedAt ?? ""), at, JSON.stringify({ sourceSystem: SOURCE_SYSTEM, sourceScope: plan.sourceScope, sourcePageId: s.pageId, sourceProperty: "ID Documents", sourceLegacyId: document.source.sourceLegacyId, sourceName: document.source.name, sourceChecksum: item.checksum })));
        documents++;
      }
    }
    if (statements.length) await new D1AtomicWriter(this.db).commit(statements);
    return { created: plan.items.filter((i) => i.action === "create").length, unchanged: plan.items.filter((i) => i.action === "unchanged").length, sourceValues, documents };
  }

  async verify(plan: StaffImportPlan): Promise<StaffImportVerification> {
    let verifiedDocuments = 0;
    for (const item of plan.items) {
      await this.assertExistingMatches(item.canonicalId, item.source, item.checksum);
      const row = await this.db.prepare(`SELECT count(*) count FROM workforce_staff_documents WHERE staff_member_id=?`).bind(item.canonicalId).first<{ count: number }>();
      if ((row?.count ?? 0) !== item.documents.length) throw new Error("NOTION_STAFF_VERIFY_DOCUMENT_CONFLICT");
      verifiedDocuments += item.documents.length;
    }
    return { ok: true, verifiedRecords: plan.items.length, verifiedDocuments, inventoryChecksum: plan.inventoryChecksum };
  }

  private async assertExistingMatches(id: CanonicalId<"staff_member">, source: NotionStaffSourceRecord, checksum: string): Promise<void> {
    const row = await this.db.prepare(`SELECT display_label,status,email,mobile,employment_type,department,role_label,date_of_birth,gender,government_id,government_id_issue_date,government_id_issue_place,legal_address,start_date,app_access,companion_access,source_checksum FROM workforce_staff_members WHERE id=?`).bind(id).first<Record<string, unknown>>();
    const expected = [source.name, sourceStatus(source.employmentStatus), nullable(source.email), nullable(source.mobile), nullable(source.employmentType), nullable(source.department), nullable(source.role), nullable(source.dateOfBirth), nullable(source.gender), nullable(source.governmentId), nullable(source.governmentIdIssueDate), nullable(source.governmentIdIssuePlace), nullable(source.legalAddress), nullable(source.startDate), nullable(source.appAccess), source.companionAccess ? 1 : 0, checksum];
    const actual = row && [row.display_label, row.status, row.email, row.mobile, row.employment_type, row.department, row.role_label, row.date_of_birth, row.gender, row.government_id, row.government_id_issue_date, row.government_id_issue_place, row.legal_address, row.start_date, row.app_access, row.companion_access, row.source_checksum];
    if (!actual || JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("NOTION_STAFF_MAPPING_CONFLICT");
  }
}

function normalizeRecord(record: NotionStaffSourceRecord): NotionStaffSourceRecord {
  const text = (value: string) => value.trim();
  const normalized = { ...record, pageId: text(record.pageId), name: text(record.name), userId: text(record.userId), email: text(record.email), mobile: text(record.mobile), employmentStatus: text(record.employmentStatus), department: text(record.department), appAccess: text(record.appAccess), dateOfBirth: text(record.dateOfBirth), gender: text(record.gender), governmentId: text(record.governmentId), governmentIdIssueDate: text(record.governmentIdIssueDate), governmentIdIssuePlace: text(record.governmentIdIssuePlace), legalAddress: text(record.legalAddress), employmentType: text(record.employmentType), startDate: text(record.startDate), role: text(record.role), functions: record.functions.map(normalizeValue), programs: record.programs.map(normalizeValue), documents: record.documents.map(normalizeDocument) };
  if (!normalized.pageId || !normalized.name) throw new Error("NOTION_STAFF_SOURCE_INVALID");
  sourceStatus(normalized.employmentStatus);
  for (const value of [normalized.dateOfBirth, normalized.governmentIdIssueDate, normalized.startDate]) if (value && !validDate(value)) throw new Error("NOTION_STAFF_DATE_MALFORMED");
  if (new Set(normalized.documents.map((d) => d.sourceLegacyId)).size !== normalized.documents.length) throw new Error("NOTION_STAFF_DOCUMENT_DUPLICATE_ID");
  if (new Set(normalized.documents.map((d) => d.side)).size !== normalized.documents.length) throw new Error("NOTION_STAFF_DOCUMENT_SIDE_CONFLICT");
  return normalized;
}
function normalizeValue(value: NotionSourceValue): NotionSourceValue { const label = value.label.trim(); if (!label) throw new Error("NOTION_STAFF_SOURCE_VALUE_INVALID"); return { label, legacyId: value.legacyId?.trim() || null }; }
function normalizeDocument(d: NotionStaffDocumentSource): NotionStaffDocumentSource { const result = { ...d, sourceLegacyId: d.sourceLegacyId.trim(), name: d.name.trim(), mimeType: d.mimeType.trim().toLowerCase(), sha256: d.sha256.trim().toLowerCase(), extension: d.extension.trim().toLowerCase() }; if (!result.sourceLegacyId || !result.name || !result.mimeType || result.byteSize <= 0 || !Number.isSafeInteger(result.byteSize) || !SHA256.test(result.sha256)) throw new Error("NOTION_STAFF_DOCUMENT_INVALID"); return result; }
function validDate(value: string): boolean { if (!DATE.test(value)) return false; const date = new Date(`${value}T00:00:00.000Z`); return !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(value); }
function nullable(value: string): string | null { return value || null; }
function sourceStatus(value: string): StaffMemberStatus { if (value === "Active") return "active"; if (value === "Inactive") return "inactive"; throw new Error("NOTION_STAFF_STATUS_UNSUPPORTED"); }
async function checksumOf(value: unknown): Promise<string> { const bytes = new TextEncoder().encode(stableJson(value)); const digest = await crypto.subtle.digest("SHA-256", bytes); return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
function stableJson(value: unknown): string { if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`; if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`; return JSON.stringify(value); }
async function deterministicDocumentId(staffId: string, sourceId: string): Promise<CanonicalId<"staff_document">> { const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${staffId}:${sourceId}`))).slice(0, 16); bytes[6] = 0x70 | (bytes[6]! & 0x0f); bytes[8] = 0x80 | (bytes[8]! & 0x3f); const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(""); return parseCanonicalId<"staff_document">(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`); }
