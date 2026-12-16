import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { normalizeTagKey } from "../domain/tag-definition";
import { TAG_RECORD_KINDS, TagAssociationError, type TagRecordKind } from "./tag-association-kernel";

type TagSelector = { key: string } | { id: string };
type TagVisibility = "active" | "historical";
export type AuthorizedTagQuery =
  | { mode: "UNTAGGED"; visibility?: TagVisibility }
  | { mode: "ALL" | "ANY" | "NONE"; tags: readonly TagSelector[]; visibility?: TagVisibility };

const maxSelectors = 20;

function selector(value: unknown): readonly [string, string] {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const entry = value as Record<string, unknown>;
    if (Object.keys(entry).length === 1) {
      if (Object.hasOwn(entry, "key")) return ["key", normalizeTagKey(entry.key)];
      if (typeof entry.id === "string" && isCanonicalId(entry.id)) return ["id", entry.id];
    }
  }
  throw new TagAssociationError("TAG_QUERY_SELECTOR_INVALID", 400);
}

/** Append to the domain's already-authorized record predicate before ordering or pagination.
 * Active-only is the default, including when deciding whether a record is untagged.
 * Historical mode includes archived definitions. Any unavailable selector yields no matches
 * for every operator, including NONE. Resolution and matching share one database snapshot.
 */
export function authorizedTagPredicate(
  recordKind: TagRecordKind,
  query: AuthorizedTagQuery,
  alias: "tag_record" | "s" = "tag_record",
): { sql: string; params: readonly string[] } {
  if (!TAG_RECORD_KINDS.includes(recordKind) || (alias !== "tag_record" && alias !== "s")) {
    throw new TagAssociationError("TAG_QUERY_RECORD_INVALID", 400);
  }
  if (!query || !["ALL", "ANY", "NONE", "UNTAGGED"].includes(query.mode) ||
      (query.visibility !== undefined && query.visibility !== "active" && query.visibility !== "historical")) {
    throw new TagAssociationError("TAG_QUERY_MODE_INVALID", 400);
  }
  const visible = query.visibility === "historical" ? "" : " AND d.status='ACTIVE'";
  const owner = "a.record_kind=? AND a.record_id=" + alias + ".id";
  if (query.mode === "UNTAGGED") {
    if ("tags" in query) throw new TagAssociationError("TAG_QUERY_SELECTOR_INVALID", 400);
    return {
      sql: "NOT EXISTS(SELECT 1 FROM global_tag_associations a JOIN global_tag_definitions d" +
        " ON d.id=a.tag_id WHERE " + owner + visible + ")",
      params: [recordKind],
    };
  }
  if (!Array.isArray(query.tags) || query.tags.length < 1 || query.tags.length > maxSelectors) {
    throw new TagAssociationError("TAG_QUERY_BOUND_EXCEEDED", 400);
  }

  const selectors = [...new Set(Array.from(query.tags, value => JSON.stringify(selector(value))))].sort();
  const resolved = "WITH input AS (SELECT json_extract(value,'$[0]') AS type," +
    " json_extract(value,'$[1]') AS value FROM json_each(?)), resolved AS (" +
    "SELECT d.id FROM input i JOIN global_tag_definitions d ON d.tag_key=i.value WHERE i.type='key'" + visible +
    " UNION ALL SELECT d.id FROM input i JOIN global_tag_definitions d ON d.id=i.value WHERE i.type='id'" + visible + ")";
  const matched = "SELECT COUNT(DISTINCT a.tag_id) FROM global_tag_associations a" +
    " WHERE " + owner + " AND a.tag_id IN (SELECT id FROM resolved)";
  const comparisons = {
    ALL: "=(SELECT COUNT(DISTINCT id) FROM resolved)",
    ANY: ">0",
    NONE: "=0",
  };
  return {
    sql: "EXISTS(" + resolved + " SELECT 1 WHERE (SELECT COUNT(*) FROM input)=(SELECT COUNT(*) FROM resolved)" +
      " AND (" + matched + ")" + comparisons[query.mode] + ")",
    params: ["[" + selectors.join(",") + "]", recordKind],
  };
}
