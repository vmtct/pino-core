import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { LegacyIdMappingRepository } from "../../../platform/legacy-identity/legacy-id-mapping-repository";
import type { StaffMemberStatus } from "../domain/staff-member";

export interface NotionStaffSourceRecord { pageId: string; name: string; employmentStatus: string }
export interface StaffImportPlanItem { source: NotionStaffSourceRecord; action: "create" | "unchanged"; canonicalId: CanonicalId<"staff_member"> }
export interface StaffImportPlan { sourceScope: string; items: readonly StaffImportPlanItem[] }

const SOURCE_SYSTEM = "notion";
const ENTITY_KIND = "staff_member";

export class NotionStaffImporter {
  private readonly mappings: LegacyIdMappingRepository;
  constructor(private readonly db: D1Database) { this.mappings = new LegacyIdMappingRepository(db); }

  async plan(sourceScope: string, records: readonly NotionStaffSourceRecord[]): Promise<StaffImportPlan> {
    if (!sourceScope.trim()) throw new Error("NOTION_STAFF_SOURCE_SCOPE_REQUIRED");
    const seen = new Set<string>();
    const items: StaffImportPlanItem[] = [];
    for (const record of records) {
      const pageId = record.pageId.trim();
      const name = record.name.trim();
      const status = sourceStatus(record.employmentStatus);
      if (!pageId || !name) throw new Error("NOTION_STAFF_SOURCE_INVALID");
      if (seen.has(pageId)) throw new Error("NOTION_STAFF_SOURCE_AMBIGUOUS");
      seen.add(pageId);
      const mapping = await this.mappings.findByLegacyId(SOURCE_SYSTEM, sourceScope, pageId);
      if (!mapping) { items.push({ source: { ...record, pageId, name }, action: "create", canonicalId: createCanonicalId<"staff_member">() }); continue; }
      if (mapping.entityKind !== ENTITY_KIND) throw new Error("NOTION_STAFF_MAPPING_CONFLICT");
      const canonicalId = parseCanonicalId<"staff_member">(mapping.canonicalId);
      const existing = await this.db.prepare(`SELECT display_label label, status FROM workforce_staff_members WHERE id=?`).bind(canonicalId).first<{ label: string; status: StaffMemberStatus }>();
      if (!existing || existing.label !== name || existing.status !== status) throw new Error("NOTION_STAFF_MAPPING_CONFLICT");
      items.push({ source: { ...record, pageId, name }, action: "unchanged", canonicalId });
    }
    return { sourceScope, items };
  }

  async apply(plan: StaffImportPlan, at = new Date().toISOString()): Promise<{ created: number; unchanged: number }> {
    const statements: D1PreparedStatement[] = [];
    for (const item of plan.items) {
      if (item.action === "unchanged") continue;
      const status = sourceStatus(item.source.employmentStatus);
      statements.push(this.db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,?,?,?)`).bind(item.canonicalId, item.source.name, status, at, at));
      statements.push(this.mappings.prepareInsert({ id: createCanonicalId<"legacy_id_mapping">(), sourceSystem: SOURCE_SYSTEM, sourceScope: plan.sourceScope, legacyId: item.source.pageId, entityKind: ENTITY_KIND, canonicalId: item.canonicalId, createdAt: at, createdBy: null, metadata: { sourceFields: ["page.id", "Name", "Employment Status"] } }));
    }
    if (statements.length) await new D1AtomicWriter(this.db).commit(statements);
    return { created: plan.items.filter((item) => item.action === "create").length, unchanged: plan.items.filter((item) => item.action === "unchanged").length };
  }
}

function sourceStatus(value: string): StaffMemberStatus {
  if (value === "Active") return "active";
  if (value === "Inactive") return "inactive";
  throw new Error("NOTION_STAFF_STATUS_UNSUPPORTED");
}
