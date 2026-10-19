import { describe, expect, it, vi } from 'vitest';
import { reconcileDutyTarget, reconcileDutyTargetBatch } from '../src/modules/workforce/application/duty-target-reconcile';
import type { DutyReconcileFact } from '../src/modules/workforce/domain/duty-materializer';
const fact: DutyReconcileFact = { definitionKey:'DIARY', assigneeKey:'staff-1', targetType:'SESSION', targetKey:'soft-1', effectiveBasis:'2026-10-19', definitionActive:true, sourceEvent:'SESSION_CREATED' };
const command = { fact, actorId:'operator', now:'2026-10-19T00:00:00Z', id:'identity-1' };
function mockStore() {
  const bound: unknown[][]=[];
  const prepare=vi.fn((sql:string)=>({bind:(...args:unknown[])=>{bound.push([sql,...args]);return {run:vi.fn()};}}));
  const batch=vi.fn((_statements:unknown[])=>Promise.resolve(_statements.slice(0,0)));
  return {prepare,batch,bound};
}
describe('PAP-674 atomic command persistence',()=>{
  it('batches identity, lifecycle and unique attempt per wake',async()=>{
    const db=mockStore();
    await reconcileDutyTarget(db,command);
    await reconcileDutyTarget(db,{...command,id:'identity-2',fact:{...fact,candidateRefs:['session-1']}});
    expect(db.batch).toHaveBeenCalledTimes(2);
    expect(db.batch.mock.calls[0]?.[0]).toHaveLength(3);
    expect(db.bound[0]?.[0]).toContain('ON CONFLICT(definition_key,assignee_key,target_type,target_key,effective_basis)');
    expect(db.bound[0]?.[1]).toBe('identity-1');
    expect(db.bound[3]?.[7]).toBe('session-1');
    const attemptIds=db.bound.filter(row=>String(row[0]).includes('INSERT INTO workforce_duty_reconcile_attempts')).map(row=>row[1]);
    expect(new Set(attemptIds).size).toBe(2);
  });
  it('isolates a failed atomic batch and continues next fact',async()=>{
    const db=mockStore();
    db.batch.mockRejectedValueOnce(new Error('DB_BUSY')).mockResolvedValue([]);
    const output=await reconcileDutyTargetBatch(db,[command,command]);
    expect(output.map(item=>item.state)).toEqual(['ERROR_LOCAL','PENDING']);
  });
  it('persists CLOSED diary coverage and refuses REGISTERED completion',async()=>{
    const db=mockStore();
    const resolved={...command,fact:{...fact,targetRef:'session-1'}};
    await reconcileDutyTarget(db,{...resolved,diaryCoverage:{lifecycle:'REGISTERED',expectedParticipantIds:['a'],closedDiaryParticipantIds:['a']}});
    await reconcileDutyTarget(db,{...resolved,diaryCoverage:{lifecycle:'CLOSED',expectedParticipantIds:['a'],closedDiaryParticipantIds:['a']}});
    const lifecycleStatements=db.bound.filter(row=>String(row[0]).includes('INSERT INTO workforce_duty_instance_lifecycle'));
    expect(lifecycleStatements.map(row=>row[2])).toEqual(['NOT_SATISFIED','SATISFIED']);
    expect(String(lifecycleStatements[1]?.[0])).toContain('completion_projection=excluded.completion_projection');
  });
  it('never applies diary evidence to non-session targets',async()=>{
    const db=mockStore();
    await reconcileDutyTarget(db,{...command,fact:{...fact,targetType:'SPACE',targetRef:'space-1'},diaryCoverage:{lifecycle:'CLOSED',expectedParticipantIds:['a'],closedDiaryParticipantIds:['a']}});
    const lifecycle=db.bound.find(row=>String(row[0]).includes('INSERT INTO workforce_duty_instance_lifecycle'));
    expect(lifecycle?.[2]).toBe('UNKNOWN');
  });
  it('clears completion when the source is cancelled or becomes unresolved',async()=>{
    const db=mockStore();
    const coverage={lifecycle:'CLOSED' as const,expectedParticipantIds:['a'],closedDiaryParticipantIds:['a']};
    await reconcileDutyTarget(db,{...command,fact:{...fact,targetRef:'session-1'},diaryCoverage:coverage});
    await reconcileDutyTarget(db,{...command,fact:{...fact,targetRef:'session-1',cancelled:true},diaryCoverage:coverage});
    await reconcileDutyTarget(db,{...command,diaryCoverage:coverage});
    const lifecycle=db.bound.filter(row=>String(row[0]).includes('INSERT INTO workforce_duty_instance_lifecycle'));
    expect(lifecycle.map(row=>row[2])).toEqual(['SATISFIED','UNKNOWN','UNKNOWN']);
  });
  it('refuses a non-atomic store',async()=>{
    const db=mockStore();
    const nonAtomic={prepare:db.prepare};
    await expect(reconcileDutyTarget(nonAtomic,command)).rejects.toThrow('DUTY_LOCAL_ATOMIC_BATCH_UNAVAILABLE');
  });
});