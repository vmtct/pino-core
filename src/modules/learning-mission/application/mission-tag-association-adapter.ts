import type {TagRecordAdapter} from "../../global-tags/application/tag-association-kernel";

// The protected system Founder receives the registered GLOBAL Mission permissions.
// The transport also checks the action-specific permission through AccessService.
const activeGlobalFounder = `EXISTS (
  SELECT 1
  FROM access_users u
  JOIN access_role_assignments a ON a.user_id = u.id
  JOIN access_roles r ON r.id = a.role_id
  WHERE u.id = ? AND u.status = 'active'
    AND a.status = 'active' AND r.status = 'active'
    AND r.role_key = 'founder' AND r.role_type = 'system'
    AND a.scope_type = 'GLOBAL' AND a.scope_id IS NULL
    AND julianday(a.effective_from) <= julianday('now')
    AND (a.effective_until IS NULL OR julianday(a.effective_until) > julianday('now'))
)`;

export const missionTagAssociationAdapter: TagRecordAdapter = {
  kind: "learning_mission",
  authorizedRecord(db, context, record, mode) {
    const lifecycle = mode === "manage" ? " AND status = 'ACTIVE'" : "";
    return db.prepare(
      `SELECT version FROM learning_missions WHERE id = ? AND ${activeGlobalFounder}${lifecycle}`
    ).bind(record.id, context.actorId);
  },
  commitFence(db, context, record) {
    return db.prepare(`SELECT CASE WHEN EXISTS (
      SELECT 1 FROM learning_missions WHERE id = ? AND status = 'ACTIVE' AND ${activeGlobalFounder}
    ) THEN 1 ELSE abs(-9223372036854775808) END AS mission_tag_commit_guard`)
      .bind(record.id, context.actorId);
  },
  prepareRecordMutation(db, context, before, _after, at) {
    const recordCas = db.prepare(`UPDATE learning_missions
      SET version = version + 1, updated_at = ?, updated_by_user_id = ?
      WHERE id = ? AND version = ? AND status = 'ACTIVE' AND ${activeGlobalFounder}`)
      .bind(at, context.actorId, before.record.id, before.version, context.actorId);
    // The kernel writes the native Mission subject audit and receipt in this batch.
    return {recordCas, afterCas: []};
  },
};
