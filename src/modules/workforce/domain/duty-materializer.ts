/** PAP-674: explicit/lifecycle-triggered reconciliation planner. Never invoke from reads. */
export type DutyTargetState = 'RESOLVED' | 'PENDING' | 'AMBIGUOUS' | 'STALE' | 'ERROR_LOCAL';
export type DutyTargetKind = 'SPACE' | 'SHIFT_SPACE' | 'SHIFT' | 'RUNNING_CLASS' | 'SESSION' | 'MANUAL';
export interface DutyReconcileFact {
  definitionKey: string;
  assigneeKey: string;
  targetType: DutyTargetKind;
  targetKey: string;
  effectiveBasis: string;
  targetRef?: string | null;
  candidateRefs?: readonly string[];
  cancelled?: boolean;
  definitionActive: boolean;
  sourceEvent: string;
}
export interface DutyReconcileResult {
  logicalKey: string;
  state: DutyTargetState;
  targetRef: string | null;
  diagnostic: string;
  inactive: boolean;
  sourceEvent: string;
}
const kinds = new Set<DutyTargetKind>(['SPACE','SHIFT_SPACE','SHIFT','RUNNING_CLASS','SESSION','MANUAL']);
const required = (value: string, name: string, maxLength = 240): string => {
  if (!value || !value.trim() || value.trim().length > maxLength) throw new Error(`DUTY_LOCAL_INVALID_${name}`);
  return value;
};
/** The logical key never depends on a late canonical reference, preserving instance identity. */
export function planDutyReconcile(fact: DutyReconcileFact): DutyReconcileResult {
  const { definitionKey, assigneeKey, targetType, targetKey, effectiveBasis } = fact;
  required(definitionKey, 'DEFINITION', 160);
  required(assigneeKey, 'ASSIGNEE', 160);
  required(targetKey, 'TARGET');
  required(effectiveBasis, 'BASIS', 160);
  if (!kinds.has(targetType)) throw new Error('DUTY_LOCAL_INVALID_TARGET_TYPE');
  const logicalKey = JSON.stringify([definitionKey, assigneeKey, targetType, targetKey, effectiveBasis]);
  const candidates = [...new Set((fact.candidateRefs ?? []).map(ref => ref.trim()).filter(Boolean))];
  const suppliedRef = fact.targetRef?.trim() || null;
  const inactive = !fact.definitionActive || Boolean(fact.cancelled);
  let state: DutyTargetState = 'PENDING';
  let diagnostic = 'TARGET_UNRESOLVED';
  let targetRef: string | null = null;
  if (inactive) { state = 'STALE'; diagnostic = fact.cancelled ? 'SOURCE_CANCELLED' : 'DEFINITION_DISABLED'; }
  else if (candidates.length > 1) { state = 'AMBIGUOUS'; diagnostic = 'MULTIPLE_TARGET_CANDIDATES'; }
  else if (suppliedRef && candidates.length && !candidates.includes(suppliedRef)) { state = 'STALE'; diagnostic = 'TARGET_REFERENCE_STALE'; }
  else if (suppliedRef || candidates.length === 1) { state = 'RESOLVED'; diagnostic = 'TARGET_RESOLVED'; targetRef = suppliedRef ?? candidates[0] ?? null; }
  return { logicalKey, state, targetRef, diagnostic, inactive, sourceEvent: required(fact.sourceEvent, 'EVENT') };
}
/** A corrupt fact is isolated; unrelated facts in the same bounded wake still reconcile. */
export function planDutyReconcileBatch(facts: readonly DutyReconcileFact[]): Array<DutyReconcileResult | { state: 'ERROR_LOCAL'; diagnostic: string; index: number }> {
  return facts.map((fact, index) => {
    try { return planDutyReconcile(fact); }
    catch (error) { return { state: 'ERROR_LOCAL' as const, diagnostic: error instanceof Error ? error.message : 'UNKNOWN_LOCAL_ERROR', index }; }
  });
}
