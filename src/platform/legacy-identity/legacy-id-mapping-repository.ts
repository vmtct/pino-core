import { parseCanonicalId } from "../ids/canonical-id";
import type { SqlExecutor } from "../persistence/sql-executor";
import type { LegacyIdMapping } from "./legacy-id-mapping";

interface LegacyIdMappingRow {
  id: string;
  source_system: string;
  source_scope: string;
  legacy_id: string;
  entity_kind: string;
  canonical_id: string;
  created_at: string;
  created_by: string | null;
  metadata_json: string | null;
}

export class LegacyIdMappingRepository {
  constructor(readonly executor: SqlExecutor) {}

  prepareInsert(mapping: LegacyIdMapping): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO legacy_id_mappings (
        id, source_system, source_scope, legacy_id, entity_kind,
        canonical_id, created_at, created_by, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      mapping.id,
      mapping.sourceSystem,
      mapping.sourceScope,
      mapping.legacyId,
      mapping.entityKind,
      mapping.canonicalId,
      mapping.createdAt,
      mapping.createdBy,
      mapping.metadata === null ? null : JSON.stringify(mapping.metadata),
    );
  }

  async findByLegacyId(
    sourceSystem: string,
    sourceScope: string,
    legacyId: string,
  ): Promise<LegacyIdMapping | null> {
    const row = await this.executor.prepare(`
      SELECT id, source_system, source_scope, legacy_id, entity_kind,
             canonical_id, created_at, created_by, metadata_json
      FROM legacy_id_mappings
      WHERE source_system = ? AND source_scope = ? AND legacy_id = ?
    `).bind(sourceSystem, sourceScope, legacyId).first<LegacyIdMappingRow>();

    return row === null ? null : mapRow(row);
  }
}

function mapRow(row: LegacyIdMappingRow): LegacyIdMapping {
  return {
    id: parseCanonicalId<"legacy_id_mapping">(row.id),
    sourceSystem: row.source_system,
    sourceScope: row.source_scope,
    legacyId: row.legacy_id,
    entityKind: row.entity_kind,
    canonicalId: parseCanonicalId(row.canonical_id),
    createdAt: row.created_at,
    createdBy: row.created_by === null ? null : parseCanonicalId(row.created_by),
    metadata: row.metadata_json === null ? null : JSON.parse(row.metadata_json) as Record<string, unknown>,
  };
}
