/** PAP-674: best-effort bounded reconciliation after canonical Workforce write commits. */
import { tryProcessDutyLifecycleWake } from './duty-reconcile-lifecycle';
import type { DutyTargetStore } from './duty-target-reconcile';

interface DutyDefinitionRow { definition_key: string; }
export interface WorkforceDutyWakeStore extends DutyTargetStore {
  prepare(sql: string): DutyTargetStore['prepare'] extends (...args: never[]) => infer R ? R : never;
}
export interface WorkforceDutyWriteFact {
  responsibilityId: string;
  runningClassId: string;
  staffMemberId: string;
  centerId: string;
  workDate: string;
  actorUserId: string;
  eventKey: string;
  now: string;
}
/** Explicit write-only hook; never called from boards or projections. */
export async function wakeAfterWorkforceResponsibilityWrite(db: D1Database, facts: readonly WorkforceDutyWriteFact[]): Promise<void> {
  if (!facts.length) return;
  try {
    const definitions = (await db.prepare(`SELECT definition_key FROM workforce_duty_definitions WHERE active=1 AND generation_mode='AUTOMATIC' AND handler_key='CLASSROOM_DIARY_CLOSED' ORDER BY definition_key LIMIT 20`).all<DutyDefinitionRow>()).results;
    for (const fact of facts) {
      for (const definition of definitions) {
        const command = {
          id: crypto.randomUUID(), actorId: fact.actorUserId, now: fact.now,
          centerRef: fact.centerId, workDate: fact.workDate,
          fact: {
            definitionKey: definition.definition_key,
            assigneeKey: fact.staffMemberId,
            targetType: 'RUNNING_CLASS' as const,
            targetKey: fact.responsibilityId,
            targetRef: fact.runningClassId,
            effectiveBasis: fact.workDate,
            definitionActive: true,
            sourceEvent: fact.eventKey,
          },
        };
        // Each item is isolated; an unavailable Duty store cannot roll back Workforce.
        await tryProcessDutyLifecycleWake(db, { eventKey: fact.eventKey, commands: [command] });
      }
    }
  } catch {
    // Optional projection cannot turn a committed Workforce command into a failure.
  }
}