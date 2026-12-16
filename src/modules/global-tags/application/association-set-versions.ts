import type {TagRecordRef} from "./tag-association-kernel";

/** Internal version statements for a trusted record already fenced by its resolver.
 * Absence means version zero, including older associations present at cutover.
 */
export const associationSetVersions = {
  read(db: D1Database, record: TagRecordRef): D1PreparedStatement {
    return db.prepare(`SELECT COALESCE((SELECT version FROM global_tag_association_versions
      WHERE record_kind = ? AND record_id = ?), 0) AS version`).bind(record.kind, record.id);
  },
  advance(db: D1Database, record: TagRecordRef, expected: number): D1PreparedStatement {
    if (!Number.isSafeInteger(expected) || expected < 0 || expected >= Number.MAX_SAFE_INTEGER) {
      throw new RangeError("Invalid Global Tag association-set version");
    }
    return db.prepare(`INSERT INTO global_tag_association_versions (record_kind, record_id, version)
      SELECT ?1, ?2, 1
      WHERE ?3 = 0 OR EXISTS (SELECT 1 FROM global_tag_association_versions
        WHERE record_kind = ?1 AND record_id = ?2)
      ON CONFLICT (record_kind, record_id) DO UPDATE SET version = version + 1
      WHERE version = ?3`).bind(record.kind, record.id, expected);
  },
};
