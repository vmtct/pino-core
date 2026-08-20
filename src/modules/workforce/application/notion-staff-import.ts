import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { LegacyIdMappingRepository } from "../../../platform/legacy-identity/legacy-id-mapping-repository";
import type { StaffMemberStatus } from "../domain/staff-member";
import { staffDocumentObjectKey } from "./private-staff-document-storage";

export interface NotionSourceValue { label: string; legacyId?: string | null }
export interface NotionStaffDocumentSource { sourceLegacyId: string; name: string; side: "front" | "back" | "unspecified"; mimeType: string; byteSize: number; sha256: string; extension: string; sourceCreatedAt?: string | null; sourceUpdatedAt?: string | null }
export interface NotionStaffSourceRecord { pageId: string; name: string; userId: string; email: string; mobile: string; employmentStatus: string; department: string; functions: readonly NotionSourceValue[]; programs: readonly NotionSourceValue[]; appAccess: string; companionAccess: boolean; dateOfBirth: string; gender: string; governmentId: string; governmentIdIssueDate: string; governmentIdIssuePlace: string; legalAddress: string; documents: readonly NotionStaffDocumentSource[]; employmentType: string; startDate: string; role: string; sourceCreatedAt?: string | null; sourceUpdatedAt?: string | null }
export interface StaffImportInventory { sourceScope: string; recordCount: number; documentCount: number; exactSourceFields: readonly string[]; records: readonly NotionStaffSourceRecord[] }
interface PlannedDocument { source: NotionStaffDocumentSource; documentId: CanonicalId<"staff_document">; objectKey: string; mappingScope: string; mappingAction: "create" | "reuse" }
export interface StaffImportPlanItem { source: NotionStaffSourceRecord; action: "create" | "enrich" | "unchanged"; canonicalId: CanonicalId<"staff_member">; checksum: string; documents: readonly PlannedDocument[] }
export interface StaffImportPlan { sourceScope: string; inventoryChecksum: string; items: readonly StaffImportPlanItem[] }
export interface StaffImportResult { created: number; enriched: number; unchanged: number; sourceValues: number; documents: number }
export interface StaffImportVerification { ok: true; verifiedRecords: number; verifiedSourceValues: number; verifiedDocuments: number; inventoryChecksum: string }

export const NOTION_STAFF_SOURCE_FIELDS = ["page.id", "Name", "User ID", "Email", "Mobile", "Employment Status", "Department", "Functions", "Programs", "App Access", "Companion Access", "Date of Birth", "Gender", "CCCD", "ID Issue Date", "ID Issue Place", "LEG Address", "ID Documents", "Employment Type", "Start Date", "Role", "page.created_time", "page.last_edited_time"] as const;
const SOURCE_SYSTEM = "notion";
const STAFF_ENTITY_KIND = "staff_member";
const DOCUMENT_ENTITY_KIND = "staff_document";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export class NotionStaffImporter {
  private readonly mappings: LegacyIdMappingRepository;
  constructor(private readonly db: D1Database) { this.mappings = new LegacyIdMappingRepository(db); }

  inventory(sourceScope: string, records: readonly NotionStaffSourceRecord[]): StaffImportInventory {
    const scope = sourceScope.trim();
    if (!scope) throw new Error("NOTION_STAFF_SOURCE_SCOPE_REQUIRED");
    const seen = new Set<string>(); const seenEmails = new Set<string>();
    const normalized = records.map(normalizeRecord);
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
    const inventory = this.inventory(sourceScope, records); const items: StaffImportPlanItem[] = [];
    for (const source of inventory.records) {
      const checksum = await checksumOf(source);
      const mapping = await this.mappings.findByLegacyId(SOURCE_SYSTEM, inventory.sourceScope, source.pageId);
      let canonicalId: CanonicalId<"staff_member">; let action: StaffImportPlanItem["action"];
      if (!mapping) { canonicalId = createCanonicalId<"staff_member">(); action = "create"; }
      else {
        if (mapping.entityKind !== STAFF_ENTITY_KIND) throw new Error("NOTION_STAFF_MAPPING_CONFLICT");
        canonicalId = parseCanonicalId<"staff_member">(mapping.canonicalId);
        action = await this.classifyExisting(canonicalId, source, checksum);
      }
      const mappingScope = await documentMappingScope(inventory.sourceScope, source.pageId);
      const documents: PlannedDocument[] = [];
      for (const document of source.documents) {
        const documentMapping = await this.mappings.findByLegacyId(SOURCE_SYSTEM, mappingScope, document.sourceLegacyId);
        if (documentMapping && documentMapping.entityKind !== DOCUMENT_ENTITY_KIND) throw new Error("NOTION_STAFF_DOCUMENT_MAPPING_CONFLICT");
        const documentId = documentMapping ? parseCanonicalId<"staff_document">(documentMapping.canonicalId) : createCanonicalId<"staff_document">();
        documents.push({ source: document, documentId, mappingScope, mappingAction: documentMapping ? "reuse" : "create", objectKey: staffDocumentObjectKey(canonicalId, documentId, document.side, document.extension) });
      }
      if (action === "unchanged") await this.assertRelatedMatches(canonicalId, inventory.sourceScope, source, checksum, documents);
      items.push({ source, action, canonicalId, checksum, documents });
    }
    return { sourceScope: inventory.sourceScope, inventoryChecksum: await checksumOf(inventory.records), items };
  }

  dryRun(plan: StaffImportPlan): Readonly<StaffImportPlan> { return structuredClone(plan); }

  async apply(plan: StaffImportPlan, at = new Date().toISOString()): Promise<StaffImportResult> {
    const statements: D1PreparedStatement[] = []; let sourceValues = 0; let documents = 0;
    for (const item of plan.items) {
      if (item.action === "unchanged") continue;
      const s = item.source; const values = staffValues(s, item.checksum);
      if (item.action === "create") {
        statements.push(this.db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,mobile,employment_type,department,role_label,date_of_birth,gender,government_id,government_id_issue_date,government_id_issue_place,legal_address,start_date,app_access,companion_access,source_checksum,source_created_at,source_updated_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(item.canonicalId, ...values, at, at));
        statements.push(this.mappings.prepareInsert({ id: createCanonicalId<"legacy_id_mapping">(), sourceSystem: SOURCE_SYSTEM, sourceScope: plan.sourceScope, legacyId: s.pageId, entityKind: STAFF_ENTITY_KIND, canonicalId: item.canonicalId, createdAt: at, createdBy: null, metadata: { sourceFields: NOTION_STAFF_SOURCE_FIELDS, sourceChecksum: item.checksum, sourceCreatedAt: s.sourceCreatedAt ?? null, sourceUpdatedAt: s.sourceUpdatedAt ?? null } }));
      } else {
        statements.push(this.db.prepare(`UPDATE workforce_staff_members SET email=?,mobile=?,employment_type=?,department=?,role_label=?,date_of_birth=?,gender=?,government_id=?,government_id_issue_date=?,government_id_issue_place=?,legal_address=?,start_date=?,app_access=?,companion_access=?,source_checksum=?,source_created_at=?,source_updated_at=?,updated_at=? WHERE id=? AND display_label=? AND status=? AND source_checksum IS NULL AND source_created_at IS NULL AND source_updated_at IS NULL AND email IS NULL AND mobile IS NULL AND employment_type IS NULL AND department IS NULL AND role_label IS NULL AND date_of_birth IS NULL AND gender IS NULL AND government_id IS NULL AND government_id_issue_date IS NULL AND government_id_issue_place IS NULL AND legal_address IS NULL AND start_date IS NULL AND app_access IS NULL AND companion_access=0`).bind(...values.slice(2), at, item.canonicalId, values[0], values[1]));
      }
      for (const [fieldKind, valuesList] of [["function", s.functions], ["program", s.programs]] as const) for (const [order, value] of valuesList.entries()) {
        statements.push(this.db.prepare(`INSERT INTO workforce_staff_source_values(id,staff_member_id,field_kind,source_label,source_legacy_id,source_order,provenance_json,created_at) SELECT ?,?,?,?,?,?,?,? FROM workforce_staff_members WHERE id=? AND source_checksum=?`).bind(createCanonicalId<"staff_source_value">(), item.canonicalId, fieldKind, value.label, nullable(value.legacyId ?? ""), order, JSON.stringify(sourceValueProvenance(plan.sourceScope, s.pageId, fieldKind === "function" ? "Functions" : "Programs", item.checksum)), at, item.canonicalId, item.checksum)); sourceValues++;
      }
      statements.push(this.db.prepare(`INSERT INTO workforce_staff_source_values(id,staff_member_id,field_kind,source_label,source_legacy_id,source_order,provenance_json,created_at) SELECT ?,?,'unsupported',?,NULL,0,?,? FROM workforce_staff_members WHERE id=? AND source_checksum=?`).bind(createCanonicalId<"staff_source_value">(), item.canonicalId, s.userId, JSON.stringify(sourceValueProvenance(plan.sourceScope, s.pageId, "User ID", item.checksum)), at, item.canonicalId, item.checksum)); sourceValues++;
      for (const document of item.documents) {
        if (document.mappingAction === "create") statements.push(this.db.prepare(`INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) SELECT ?,?,?,?,?,?,?,NULL,? FROM workforce_staff_members WHERE id=? AND source_checksum=?`).bind(createCanonicalId<"legacy_id_mapping">(), SOURCE_SYSTEM, document.mappingScope, document.source.sourceLegacyId, DOCUMENT_ENTITY_KIND, document.documentId, at, JSON.stringify({ staffMemberId: item.canonicalId, sourceScope: plan.sourceScope, sourcePageId: s.pageId, sourceChecksum: item.checksum }), item.canonicalId, item.checksum));
        statements.push(this.db.prepare(`INSERT INTO workforce_staff_documents(id,staff_member_id,document_kind,side,object_key,sha256,mime_type,byte_size,source_created_at,source_updated_at,imported_at,provenance_json) SELECT ?,?,'government_id',?,?,?,?,?,?,?,?,? FROM workforce_staff_members WHERE id=? AND source_checksum=?`).bind(document.documentId, item.canonicalId, document.source.side, document.objectKey, document.source.sha256, document.source.mimeType, document.source.byteSize, nullable(document.source.sourceCreatedAt ?? ""), nullable(document.source.sourceUpdatedAt ?? ""), at, JSON.stringify(documentProvenance(plan.sourceScope, s.pageId, document.source, item.checksum)), item.canonicalId, item.checksum)); documents++;
      }
    }
    if (statements.length) await new D1AtomicWriter(this.db).commit(statements);
    for (const item of plan.items) if (item.action !== "unchanged") { await this.assertExistingMatches(item.canonicalId, item.source, item.checksum); await this.assertRelatedMatches(item.canonicalId, plan.sourceScope, item.source, item.checksum, item.documents); }
    return { created: plan.items.filter((i) => i.action === "create").length, enriched: plan.items.filter((i) => i.action === "enrich").length, unchanged: plan.items.filter((i) => i.action === "unchanged").length, sourceValues, documents };
  }

  async verify(plan: StaffImportPlan): Promise<StaffImportVerification> {
    let verifiedDocuments = 0; let verifiedSourceValues = 0;
    for (const item of plan.items) { await this.assertExistingMatches(item.canonicalId, item.source, item.checksum); await this.assertRelatedMatches(item.canonicalId, plan.sourceScope, item.source, item.checksum, item.documents); verifiedDocuments += item.documents.length; verifiedSourceValues += expectedSourceValues(item.source, plan.sourceScope, item.checksum).length; }
    return { ok: true, verifiedRecords: plan.items.length, verifiedSourceValues, verifiedDocuments, inventoryChecksum: plan.inventoryChecksum };
  }

  private async classifyExisting(id: CanonicalId<"staff_member">, source: NotionStaffSourceRecord, checksum: string): Promise<"enrich" | "unchanged"> {
    const row = await this.staffRow(id); if (!row) throw new Error("NOTION_STAFF_MAPPING_CONFLICT");
    if (JSON.stringify(staffActual(row)) === JSON.stringify(staffValues(source, checksum))) return "unchanged";
    const baseCompatible = row.display_label === source.name && row.status === sourceStatus(source.employmentStatus);
    const unpopulated = row.source_checksum === null && row.source_created_at === null && row.source_updated_at === null && [row.email,row.mobile,row.employment_type,row.department,row.role_label,row.date_of_birth,row.gender,row.government_id,row.government_id_issue_date,row.government_id_issue_place,row.legal_address,row.start_date,row.app_access].every((v) => v === null) && Number(row.companion_access) === 0;
    const related = await this.db.prepare(`SELECT (SELECT count(*) FROM workforce_staff_source_values WHERE staff_member_id=?) source_count,(SELECT count(*) FROM workforce_staff_documents WHERE staff_member_id=?) document_count`).bind(id, id).first<{ source_count: number; document_count: number }>();
    if (baseCompatible && unpopulated && Number(related?.source_count ?? 0) === 0 && Number(related?.document_count ?? 0) === 0) return "enrich";
    throw new Error("NOTION_STAFF_MAPPING_CONFLICT");
  }

  private async assertExistingMatches(id: CanonicalId<"staff_member">, source: NotionStaffSourceRecord, checksum: string): Promise<void> { const row = await this.staffRow(id); if (!row || JSON.stringify(staffActual(row)) !== JSON.stringify(staffValues(source, checksum))) throw new Error("NOTION_STAFF_MAPPING_CONFLICT"); }
  private staffRow(id: CanonicalId<"staff_member">): Promise<Record<string, unknown> | null> { return this.db.prepare(`SELECT display_label,status,email,mobile,employment_type,department,role_label,date_of_birth,gender,government_id,government_id_issue_date,government_id_issue_place,legal_address,start_date,app_access,companion_access,source_checksum,source_created_at,source_updated_at FROM workforce_staff_members WHERE id=?`).bind(id).first<Record<string, unknown>>(); }
  private async assertRelatedMatches(id: CanonicalId<"staff_member">, sourceScope: string, source: NotionStaffSourceRecord, checksum: string, documents: readonly PlannedDocument[]): Promise<void> {
    const sourceRows = await this.db.prepare(`SELECT field_kind,source_label,source_legacy_id,source_order,provenance_json FROM workforce_staff_source_values WHERE staff_member_id=? ORDER BY field_kind,source_order`).bind(id).all<Record<string, unknown>>();
    const actualValues = sourceRows.results.map((row) => ({ fieldKind: row.field_kind, label: row.source_label, legacyId: row.source_legacy_id, order: Number(row.source_order), provenance: parseJson(row.provenance_json) }));
    if (JSON.stringify(actualValues.sort(byJson)) !== JSON.stringify(expectedSourceValues(source, sourceScope, checksum))) throw new Error("NOTION_STAFF_VERIFY_SOURCE_VALUE_CONFLICT");
    const documentRows = await this.db.prepare(`SELECT id,staff_member_id,document_kind,side,object_key,sha256,mime_type,byte_size,source_created_at,source_updated_at,provenance_json FROM workforce_staff_documents WHERE staff_member_id=? ORDER BY id`).bind(id).all<Record<string, unknown>>();
    const actualDocuments = documentRows.results.map(documentActual).sort(byJson); const expectedDocuments = documents.map((document) => documentExpected(id, sourceScope, source.pageId, document, checksum)).sort(byJson);
    if (JSON.stringify(actualDocuments) !== JSON.stringify(expectedDocuments)) throw new Error("NOTION_STAFF_VERIFY_DOCUMENT_CONFLICT");
    for (const document of documents) { const mapping = await this.mappings.findByLegacyId(SOURCE_SYSTEM, document.mappingScope, document.source.sourceLegacyId); if (!mapping || mapping.entityKind !== DOCUMENT_ENTITY_KIND || mapping.canonicalId !== document.documentId) throw new Error("NOTION_STAFF_DOCUMENT_MAPPING_CONFLICT"); }
  }
}

function staffValues(source: NotionStaffSourceRecord, checksum: string): unknown[] { return [source.name, sourceStatus(source.employmentStatus), nullable(source.email), nullable(source.mobile), nullable(source.employmentType), nullable(source.department), nullable(source.role), nullable(source.dateOfBirth), nullable(source.gender), nullable(source.governmentId), nullable(source.governmentIdIssueDate), nullable(source.governmentIdIssuePlace), nullable(source.legalAddress), nullable(source.startDate), nullable(source.appAccess), source.companionAccess ? 1 : 0, checksum, nullable(source.sourceCreatedAt ?? ""), nullable(source.sourceUpdatedAt ?? "")]; }
function staffActual(row: Record<string, unknown>): unknown[] { return [row.display_label,row.status,row.email,row.mobile,row.employment_type,row.department,row.role_label,row.date_of_birth,row.gender,row.government_id,row.government_id_issue_date,row.government_id_issue_place,row.legal_address,row.start_date,row.app_access,Number(row.companion_access),row.source_checksum,row.source_created_at,row.source_updated_at]; }
function sourceValueProvenance(sourceScope: string, pageId: string, sourceProperty: string, checksum: string): Record<string, unknown> { return { sourceSystem: SOURCE_SYSTEM, sourceScope, sourcePageId: pageId, sourceProperty, sourceChecksum: checksum }; }
function expectedSourceValues(source: NotionStaffSourceRecord, sourceScope: string | undefined, checksum: string): unknown[] { const result: unknown[] = []; for (const [fieldKind, values] of [["function",source.functions],["program",source.programs]] as const) for (const [order,value] of values.entries()) result.push({ fieldKind,label:value.label,legacyId:value.legacyId ?? null,order,provenance:sourceValueProvenance(sourceScope ?? "",source.pageId,fieldKind === "function" ? "Functions" : "Programs",checksum) }); result.push({ fieldKind:"unsupported",label:source.userId,legacyId:null,order:0,provenance:sourceValueProvenance(sourceScope ?? "",source.pageId,"User ID",checksum) }); return result.sort(byJson); }
function documentProvenance(sourceScope: string, pageId: string, source: NotionStaffDocumentSource, checksum: string): Record<string, unknown> { return { sourceSystem: SOURCE_SYSTEM,sourceScope,sourcePageId:pageId,sourceProperty:"ID Documents",sourceLegacyId:source.sourceLegacyId,sourceName:source.name,sourceChecksum:checksum }; }
function documentExpected(staffId: string, sourceScope: string, pageId: string, document: PlannedDocument, checksum: string): unknown { return { id:document.documentId,staffId,kind:"government_id",side:document.source.side,objectKey:document.objectKey,sha256:document.source.sha256,mimeType:document.source.mimeType,byteSize:document.source.byteSize,sourceCreatedAt:document.source.sourceCreatedAt ?? null,sourceUpdatedAt:document.source.sourceUpdatedAt ?? null,provenance:documentProvenance(sourceScope,pageId,document.source,checksum) }; }
function documentActual(row: Record<string, unknown>): unknown { return { id:row.id,staffId:row.staff_member_id,kind:row.document_kind,side:row.side,objectKey:row.object_key,sha256:row.sha256,mimeType:row.mime_type,byteSize:Number(row.byte_size),sourceCreatedAt:row.source_created_at,sourceUpdatedAt:row.source_updated_at,provenance:parseJson(row.provenance_json) }; }
function byJson(a: unknown,b: unknown): number { return JSON.stringify(a).localeCompare(JSON.stringify(b)); }
function parseJson(value: unknown): unknown { try { return JSON.parse(String(value)); } catch { throw new Error("NOTION_STAFF_VERIFY_PROVENANCE_CONFLICT"); } }
async function documentMappingScope(sourceScope: string, pageId: string): Promise<string> { return `staff_document:${await checksumOf({ sourceScope, pageId })}`; }
function normalizeRecord(record: NotionStaffSourceRecord): NotionStaffSourceRecord { const text=(value:string)=>value.trim(); const normalized={...record,pageId:text(record.pageId),name:text(record.name),userId:text(record.userId),email:text(record.email),mobile:text(record.mobile),employmentStatus:text(record.employmentStatus),department:text(record.department),appAccess:text(record.appAccess),dateOfBirth:text(record.dateOfBirth),gender:text(record.gender),governmentId:text(record.governmentId),governmentIdIssueDate:text(record.governmentIdIssueDate),governmentIdIssuePlace:text(record.governmentIdIssuePlace),legalAddress:text(record.legalAddress),employmentType:text(record.employmentType),startDate:text(record.startDate),role:text(record.role),functions:record.functions.map(normalizeValue),programs:record.programs.map(normalizeValue),documents:record.documents.map(normalizeDocument)}; if(!normalized.pageId||!normalized.name)throw new Error("NOTION_STAFF_SOURCE_INVALID"); sourceStatus(normalized.employmentStatus); for(const value of [normalized.dateOfBirth,normalized.governmentIdIssueDate,normalized.startDate])if(value&&!validDate(value))throw new Error("NOTION_STAFF_DATE_MALFORMED"); if(new Set(normalized.documents.map((d)=>d.sourceLegacyId)).size!==normalized.documents.length)throw new Error("NOTION_STAFF_DOCUMENT_DUPLICATE_ID"); if(new Set(normalized.documents.map((d)=>d.side)).size!==normalized.documents.length)throw new Error("NOTION_STAFF_DOCUMENT_SIDE_CONFLICT"); return normalized; }
function normalizeValue(value:NotionSourceValue):NotionSourceValue{const label=value.label.trim();if(!label)throw new Error("NOTION_STAFF_SOURCE_VALUE_INVALID");return{label,legacyId:value.legacyId?.trim()||null};}
function normalizeDocument(d:NotionStaffDocumentSource):NotionStaffDocumentSource{const result={...d,sourceLegacyId:d.sourceLegacyId.trim(),name:d.name.trim(),mimeType:d.mimeType.trim().toLowerCase(),sha256:d.sha256.trim().toLowerCase(),extension:d.extension.trim().toLowerCase()};if(!result.sourceLegacyId||result.sourceLegacyId.length>255||!result.name||!result.mimeType||result.byteSize<=0||!Number.isSafeInteger(result.byteSize)||!SHA256.test(result.sha256))throw new Error("NOTION_STAFF_DOCUMENT_INVALID");return result;}
function validDate(value:string):boolean{if(!DATE.test(value))return false;const date=new Date(`${value}T00:00:00.000Z`);return!Number.isNaN(date.valueOf())&&date.toISOString().startsWith(value);}
function nullable(value:string):string|null{return value||null;}
function sourceStatus(value:string):StaffMemberStatus{if(value==="Active")return"active";if(value==="Inactive")return"inactive";throw new Error("NOTION_STAFF_STATUS_UNSUPPORTED");}
async function checksumOf(value:unknown):Promise<string>{const bytes=new TextEncoder().encode(stableJson(value));const digest=await crypto.subtle.digest("SHA-256",bytes);return[...new Uint8Array(digest)].map((b)=>b.toString(16).padStart(2,"0")).join("");}
function stableJson(value:unknown):string{if(Array.isArray(value))return`[${value.map(stableJson).join(",")}]`;if(value&&typeof value==="object")return`{${Object.entries(value as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;return JSON.stringify(value);}
