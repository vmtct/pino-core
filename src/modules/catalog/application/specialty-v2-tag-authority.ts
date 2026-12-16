import {activeGlobalFounder} from "../../access-control/application/global-founder-record-guard";
import type {TagRecordAdapter} from "../../global-tags/application/tag-association-kernel";

/** Association metadata is independent of the Specialty catalogue and its published snapshots. */
export const specialtyV2TagAuthority: Pick<TagRecordAdapter, "kind" | "authorizedRecord" | "commitFence"> = {
  kind: "learning_specialty_v2",
  authorizedRecord(db, context, record) {
    return db.prepare(
      `SELECT version FROM learning_specialties_v2 WHERE id = ? AND ${activeGlobalFounder}`
    ).bind(record.id, context.actorId);
  },
  commitFence(db, context, record) {
    return db.prepare(`SELECT CASE WHEN EXISTS (
      SELECT 1 FROM learning_specialties_v2 WHERE id = ? AND ${activeGlobalFounder}
    ) THEN 1 ELSE abs(-9223372036854775808) END AS specialty_tag_commit_guard`)
      .bind(record.id, context.actorId);
  },
};
