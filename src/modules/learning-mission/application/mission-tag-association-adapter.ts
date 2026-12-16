import type {TagRecordAdapter} from "../../global-tags/application/tag-association-kernel";

import {activeGlobalFounder} from "../../access-control/application/global-founder-record-guard";

function missionTagAuthority(activeOnly: boolean): Pick<TagRecordAdapter, "kind" | "authorizedRecord" | "commitFence"> {
  const active = activeOnly ? " AND status = 'ACTIVE'" : "";
  return {
    kind: "learning_mission",
    authorizedRecord(db, context, record, mode) {
      const lifecycle = mode === "manage" ? active : "";
      return db.prepare(
        "SELECT version FROM learning_missions WHERE id = ? AND " + activeGlobalFounder + lifecycle
      ).bind(record.id, context.actorId);
    },
    commitFence(db, context, record) {
      return db.prepare("SELECT CASE WHEN EXISTS (" +
        "SELECT 1 FROM learning_missions WHERE id = ? AND " + activeGlobalFounder + active +
        ") THEN 1 ELSE abs(-9223372036854775808) END AS mission_tag_commit_guard")
        .bind(record.id, context.actorId);
    },
  };
}

// Central tags use an independent association version and can follow any existing Mission.
export const missionTagAssociationAuthority = missionTagAuthority(false);

export const missionTagAssociationAdapter: TagRecordAdapter = {
  ...missionTagAuthority(true),
  prepareRecordMutation(db, context, before, _after, at) {
    const recordCas = db.prepare(`UPDATE learning_missions
      SET version = version + 1, updated_at = ?, updated_by_user_id = ?
      WHERE id = ? AND version = ? AND status = 'ACTIVE' AND ${activeGlobalFounder}`)
      .bind(at, context.actorId, before.record.id, before.version, context.actorId);
    // The kernel writes the native Mission subject audit and receipt in this batch.
    return {recordCas, afterCas: []};
  },
};
