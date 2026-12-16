import type {AssociatedTag, TagRecordKind} from "./tag-association-kernel";

export async function readTagsForAuthorizedRecords(
  db: D1Database, kind: TagRecordKind, recordIds: readonly string[],
): Promise<ReadonlyMap<string, AssociatedTag[]>> {
  const tags = new Map<string, AssociatedTag[]>();
  if (!recordIds.length) return tags;
  // Callers supply IDs from their existing authorized, bounded record page.
  const result = await db.prepare(`SELECT a.record_id AS recordId, t.id, t.tag_key AS key,
        t.label, t.color, t.status, t.version
      FROM global_tag_associations a
      JOIN global_tag_definitions t ON t.id = a.tag_id
      WHERE a.record_kind = ?
        AND a.record_id IN (SELECT value FROM json_each(?))
      ORDER BY a.record_id, t.tag_key, t.id`)
    .bind(kind, JSON.stringify(recordIds)).all<AssociatedTag & {recordId: string}>();
  for (const {recordId, ...tag} of result.results) {
    const existing = tags.get(recordId) ?? [];
    existing.push(tag);
    tags.set(recordId, existing);
  }
  return tags;
}
