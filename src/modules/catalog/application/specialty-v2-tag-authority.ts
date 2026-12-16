import {activeGlobalFounder} from "../../access-control/application/global-founder-record-guard";
import type {TagRecordAdapter} from "../../global-tags/application/tag-association-kernel";

/** The existing Specialty catalogue allows Founder reads and draft-only metadata edits. */
export const specialtyV2TagAuthority: Pick<TagRecordAdapter, "kind" | "authorizedRecord" | "commitFence"> = {
  kind: "learning_specialty_v2",
  authorizedRecord(db, context, record, mode) {
    const draft = mode === "manage" ? " AND status = 'DRAFT'" : "";
    return db.prepare(
      `SELECT version FROM learning_specialties_v2 WHERE id = ? AND ${activeGlobalFounder}${draft}`
    ).bind(record.id, context.actorId);
  },
  commitFence(db, context, record) {
    return db.prepare(`SELECT CASE WHEN EXISTS (
      SELECT 1 FROM learning_specialties_v2 WHERE id = ? AND status = 'DRAFT' AND ${activeGlobalFounder}
    ) THEN 1 ELSE abs(-9223372036854775808) END AS specialty_tag_commit_guard`)
      .bind(record.id, context.actorId);
  },
};
