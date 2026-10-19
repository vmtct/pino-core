import { describe, expect, it } from 'vitest';
import { planDutyReconcile, planDutyReconcileBatch, type DutyReconcileFact } from '../src/modules/workforce/domain/duty-materializer';
const base: DutyReconcileFact = { definitionKey:'DIARY_CLOSE', assigneeKey:'teacher-1', targetType:'SESSION', targetKey:'session-snapshot-1', effectiveBasis:'2026-10-19', definitionActive:true, sourceEvent:'CLASS_OPENED' };
describe('PAP-674 bounded Duty reconciliation', () => {
  it('keeps identity stable through missing then resolved relationship', () => {
    const pending=planDutyReconcile(base);
    const resolved=planDutyReconcile({...base,candidateRefs:['session-123'],sourceEvent:'SESSION_REPAIRED'});
    expect(pending.state).toBe('PENDING');
    expect(resolved.state).toBe('RESOLVED');
    expect(resolved.targetRef).toBe('session-123');
    expect(pending.logicalKey).toBe(resolved.logicalKey);
    expect(planDutyReconcile({...base,candidateRefs:['session-123']})).toEqual(planDutyReconcile({...base,candidateRefs:['session-123']}));
  });
  it('ignores whitespace-only candidate refs', () => {
    expect(planDutyReconcile({...base,candidateRefs:['  ']}).state).toBe('PENDING');
    expect(planDutyReconcile({...base,candidateRefs:['  ','session-123']}).targetRef).toBe('session-123');
  });
  it('normalizes blank and duplicate target references without inventing resolution', () => {
    expect(planDutyReconcile({...base,targetRef:'   '}).state).toBe('PENDING');
    expect(planDutyReconcile({...base,targetRef:' session-123 ',candidateRefs:['session-123',' session-123 ']})).toMatchObject({state:'RESOLVED',targetRef:'session-123'});
    expect(planDutyReconcile({...base,candidateRefs:['a',' a ','b']}).state).toBe('AMBIGUOUS');
  });  it('does not guess an ambiguous target', () => {
    expect(planDutyReconcile({...base,candidateRefs:['a','b']}).state).toBe('AMBIGUOUS');
    expect(planDutyReconcile({...base,candidateRefs:['a','b']}).targetRef).toBeNull();
  });
  it('marks cancelled, disabled and stale sources without changing identity', () => {
    expect(planDutyReconcile({...base,cancelled:true}).diagnostic).toBe('SOURCE_CANCELLED');
    expect(planDutyReconcile({...base,definitionActive:false}).inactive).toBe(true);
    expect(planDutyReconcile({...base,targetRef:'old',candidateRefs:['new']}).state).toBe('STALE');
  });
  it('rejects identity keys that would violate the SQLite schema', () => {
    expect(() => planDutyReconcile({...base,definitionKey:'x'.repeat(161)})).toThrow('DUTY_LOCAL_INVALID_DEFINITION');
    expect(() => planDutyReconcile({...base,assigneeKey:'x'.repeat(161)})).toThrow('DUTY_LOCAL_INVALID_ASSIGNEE');
    expect(() => planDutyReconcile({...base,effectiveBasis:'x'.repeat(161)})).toThrow('DUTY_LOCAL_INVALID_BASIS');
    expect(() => planDutyReconcile({...base,targetKey:'x'.repeat(241)})).toThrow('DUTY_LOCAL_INVALID_TARGET');
    expect(planDutyReconcile({...base,definitionKey:'x'.repeat(160)}).state).toBe('PENDING');
  });
  it('isolates malformed local data in a batch', () => {
    const results=planDutyReconcileBatch([base,{...base,targetType:'INVALID' as DutyReconcileFact['targetType']},{...base,targetRef:'resolved'}]);
    expect(results.map(r=>r.state)).toEqual(['PENDING','ERROR_LOCAL','RESOLVED']);
  });
});
