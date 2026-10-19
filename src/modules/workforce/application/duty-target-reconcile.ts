/** PAP-674: explicit command-side persistence. Never call from BO/TOS reads. */
import { planDutyReconcile, type DutyReconcileFact, type DutyReconcileResult } from '../domain/duty-materializer';
import { projectDiaryDutyCompletion, type DutyDiaryCoverage } from '../domain/duty-completion-projection';
export interface DutyTargetStore {
  prepare(sql: string): { bind(...values: unknown[]): { run(): Promise<unknown> } };
  batch?(statements: unknown[]): Promise<unknown>;
}
export interface DutyReconcileCommand {
  fact: DutyReconcileFact;
  actorId: string;
  now: string;
  id: string;
  centerRef?: string | null;
  workDate?: string | null;
  diaryCoverage?: DutyDiaryCoverage;
}
/** Logical uniqueness is DB-enforced. The no-op WHERE avoids version churn on retries. */
export async function reconcileDutyTarget(db: DutyTargetStore, command: DutyReconcileCommand): Promise<DutyReconcileResult> {
  const result = planDutyReconcile(command.fact);
  const { definitionKey, assigneeKey, targetType, targetKey, effectiveBasis } = command.fact;
  const completion = result.state === 'RESOLVED' && command.fact.targetType === 'SESSION' && command.diaryCoverage
    ? projectDiaryDutyCompletion(command.diaryCoverage) : 'UNKNOWN';
  const context = JSON.stringify({ sourceEvent: result.sourceEvent, inactive: result.inactive });
  const sql = `INSERT INTO workforce_duty_target_identities
    (id,definition_key,assignee_key,target_type,target_key,effective_basis,target_ref,center_ref,work_date,context_json,reconciliation_state,diagnostic,created_by_user_id,updated_by_user_id,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(definition_key,assignee_key,target_type,target_key,effective_basis) DO UPDATE SET
      target_ref=excluded.target_ref, center_ref=excluded.center_ref, work_date=excluded.work_date,
      context_json=excluded.context_json, reconciliation_state=excluded.reconciliation_state,
      diagnostic=excluded.diagnostic, updated_by_user_id=excluded.updated_by_user_id,
      updated_at=excluded.updated_at, version=workforce_duty_target_identities.version+1
    WHERE workforce_duty_target_identities.target_ref IS NOT excluded.target_ref
       OR workforce_duty_target_identities.center_ref IS NOT excluded.center_ref
       OR workforce_duty_target_identities.work_date IS NOT excluded.work_date
       OR workforce_duty_target_identities.context_json IS NOT excluded.context_json
       OR workforce_duty_target_identities.reconciliation_state IS NOT excluded.reconciliation_state
       OR workforce_duty_target_identities.diagnostic IS NOT excluded.diagnostic`;
  const identityStatement = db.prepare(sql).bind(command.id, definitionKey, assigneeKey, targetType, targetKey, effectiveBasis,
    result.targetRef, command.centerRef ?? null, command.workDate ?? null, context, result.state,
    result.diagnostic, command.actorId, command.actorId, command.now, command.now);
  // Record the converged lifecycle independently of the immutable legacy DutyInstance.
  const lifecycle = command.fact.cancelled ? 'CANCELLED' : !command.fact.definitionActive ? 'INACTIVE' : result.state === 'RESOLVED' ? 'OPEN' : 'PENDING';
  const lifecycleStatement = db.prepare(`INSERT INTO workforce_duty_instance_lifecycle
    (identity_id,lifecycle_state,completion_projection,last_source_event,updated_at)
    SELECT id,?,?,?,? FROM workforce_duty_target_identities
    WHERE definition_key=? AND assignee_key=? AND target_type=? AND target_key=? AND effective_basis=?
    ON CONFLICT(identity_id) DO UPDATE SET lifecycle_state=excluded.lifecycle_state,
      completion_projection=excluded.completion_projection,
      last_source_event=excluded.last_source_event,updated_at=excluded.updated_at,
      version=workforce_duty_instance_lifecycle.version+1
    WHERE workforce_duty_instance_lifecycle.completion_projection IS NOT excluded.completion_projection
       OR workforce_duty_instance_lifecycle.lifecycle_state IS NOT excluded.lifecycle_state
       OR workforce_duty_instance_lifecycle.last_source_event IS NOT excluded.last_source_event`)
    .bind(lifecycle,completion,result.sourceEvent,command.now,definitionKey,assigneeKey,targetType,targetKey,effectiveBasis);
  const attemptStatement = db.prepare(`INSERT INTO workforce_duty_reconcile_attempts
    (id,identity_id,definition_key,assignee_key,target_type,target_key,effective_basis,source_event,reconciliation_state,diagnostic,attempted_at,actor_id)
    SELECT ?,id,?,?,?,?,?,?,?,?,?,? FROM workforce_duty_target_identities
    WHERE definition_key=? AND assignee_key=? AND target_type=? AND target_key=? AND effective_basis=?`)
    .bind(crypto.randomUUID(),definitionKey,assigneeKey,targetType,targetKey,effectiveBasis,
      result.sourceEvent,result.state,result.diagnostic,command.now,command.actorId,
      definitionKey,assigneeKey,targetType,targetKey,effectiveBasis);
  if (!db.batch) throw new Error('DUTY_LOCAL_ATOMIC_BATCH_UNAVAILABLE');
  await db.batch([identityStatement, lifecycleStatement, attemptStatement]);
  return result;
}
/** A bad fact or local storage failure cannot abort unrelated reconciliation facts. */
export async function reconcileDutyTargetBatch(db: DutyTargetStore, commands: readonly DutyReconcileCommand[]) {
  const output: Array<DutyReconcileResult | { state: 'ERROR_LOCAL'; diagnostic: string; index: number }> = [];
  for (const [index, command] of commands.entries()) {
    try { output.push(await reconcileDutyTarget(db, command)); }
    catch (error) { output.push({ state: 'ERROR_LOCAL', diagnostic: error instanceof Error ? error.message : 'UNKNOWN_LOCAL_ERROR', index }); }
  }
  return output;
}
