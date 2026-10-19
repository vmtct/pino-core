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