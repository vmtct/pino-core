import type {AssociatedTag} from "../../global-tags/application/tag-association-kernel";
import {readTagsForAuthorizedRecords} from "../../global-tags/application/tag-association-projection";

export async function projectMissionTags<T extends {id: string}>(
  db: D1Database, environment: string, records: readonly T[],
): Promise<readonly (T & {tags?: readonly AssociatedTag[]})[]> {
  if (environment !== "staging" && environment !== "development") return records;
  const tags = await readTagsForAuthorizedRecords(db, "learning_mission", records.map(record => record.id));
  return records.map(record => ({...record, tags: tags.get(record.id) ?? []}));
}
