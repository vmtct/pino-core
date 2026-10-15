export interface AiTermDisplayNameUpdateStatementInput {
  termId:string;
  displayName:string;
  expectedUpdatedAt:string;
  updatedAt:string;
  attemptId:string;
  changeSetId:string;
  planHash:string;
  snapshotGuardToken:string|null;
}

/** Physical mutation primitive owned by Operating Cycle. The caller supplies identifiers and values, never SQL/table selection. */
export function prepareAiTermDisplayNameUpdate(db:D1Database,input:AiTermDisplayNameUpdateStatementInput):D1PreparedStatement{
  const snapshotFence=input.snapshotGuardToken?" AND reconcile_json=?":"";
  const fenceArgs=input.snapshotGuardToken?[input.changeSetId,input.attemptId,input.planHash,input.snapshotGuardToken]:[input.changeSetId,input.attemptId,input.planHash];
  return db.prepare(`UPDATE terms SET display_name=?,updated_at=?,ai_apply_attempt_id=?
    WHERE id=? AND updated_at=? AND EXISTS (SELECT 1 FROM ai_change_sets
      WHERE id=? AND status='APPLYING' AND apply_attempt_id=? AND plan_hash=?${snapshotFence})`).bind(
    input.displayName,input.updatedAt,input.attemptId,input.termId,input.expectedUpdatedAt,...fenceArgs);
}
