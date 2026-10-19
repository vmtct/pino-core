/** PAP-674: command-side lifecycle adapter. Invoke from explicit source writes/wakes only, never reads. */
import { reconcileDutyTargetBatch, type DutyReconcileCommand, type DutyTargetStore } from './duty-target-reconcile';
import type { DutyReconcileResult } from '../domain/duty-materializer';

export interface DutyLifecycleWake {
  eventKey: string;
  commands: readonly DutyReconcileCommand[];
}

/** A bounded wake preserves per-fact failure isolation and never blocks source writes. */
export async function processDutyLifecycleWake(
  db: DutyTargetStore,
  wake: DutyLifecycleWake,
): Promise<Array<DutyReconcileResult | { state: 'ERROR_LOCAL'; diagnostic: string; index: number }>> {
  if (!wake.eventKey.trim()) throw new Error('DUTY_LIFECYCLE_EVENT_REQUIRED');
  if (!wake.commands.length) return [];
  if (wake.commands.length > 100) throw new Error('DUTY_LIFECYCLE_WAKE_TOO_LARGE');
  if (wake.commands.some(command => command.fact.sourceEvent !== wake.eventKey)) throw new Error('DUTY_LIFECYCLE_EVENT_MISMATCH');
  return reconcileDutyTargetBatch(db, wake.commands.map(command => ({
    ...command,
    fact: { ...command.fact, sourceEvent: wake.eventKey },
  })));
}
/** Best-effort post-commit wake: a Duty failure cannot roll back the source write. */
export async function tryProcessDutyLifecycleWake(db: DutyTargetStore, wake: DutyLifecycleWake): Promise<{ok:true;results:Awaited<ReturnType<typeof processDutyLifecycleWake>>}|{ok:false;diagnostic:string}> {
  try { return {ok:true,results:await processDutyLifecycleWake(db,wake)}; }
  catch(error) { return {ok:false,diagnostic:error instanceof Error?error.message:'DUTY_WAKE_UNKNOWN_FAILURE'}; }
}
