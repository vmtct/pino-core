import { describe, expect, it, vi } from 'vitest';
import { reconcileDutyTarget, reconcileDutyTargetBatch } from '../src/modules/workforce/application/duty-target-reconcile';
import type { DutyReconcileFact } from '../src/modules/workforce/domain/duty-materializer';
const fact: DutyReconcileFact = { definitionKey:'DIARY', assigneeKey:'staff-1', targetType:'SESSION', targetKey:'soft-1', effectiveBasis:'2026-10-19', definitionActive:true, sourceEvent:'SESSION_CREATED' };
const command = { fact, actorId:'operator', now:'2026-10-19T00:00:00Z', id:'identity-1' };
describe('PAP-674 command persistence', () => {
  it('uses one logical UPSERT and guards unchanged retries', async () => {
    const run=vi.fn(async()=>({success:true})); const bind=vi.fn(()=>({run})); const prepare=vi.fn(()=>({bind}));
    const db={prepare};
    await reconcileDutyTarget(db,command);
    await reconcileDutyTarget(db,{...command,id:'identity-2',fact:{...fact,candidateRefs:['session-1']}});
    expect(run).toHaveBeenCalledTimes(2);
    const sql=prepare.mock.calls[0]?.[0] ?? '';
    expect(sql).toContain('ON CONFLICT(definition_key,assignee_key,target_type,target_key,effective_basis)');
    expect(sql).toContain('WHERE workforce_duty_target_identities.target_ref IS NOT excluded.target_ref');
    expect(bind.mock.calls[0]?.[0]).toBe('identity-1');
    expect(bind.mock.calls[1]?.[0]).toBe('identity-2');
    expect(bind.mock.calls[1]?.[6]).toBe('session-1');
  });
  it('isolates local storage failures per item', async () => {
    const run=vi.fn().mockRejectedValueOnce(new Error('DB_BUSY')).mockResolvedValue({success:true});
    const db={prepare:()=>({bind:()=>({run})})};
    const result=await reconcileDutyTargetBatch(db,[command,command]);
    expect(result.map(item=>item.state)).toEqual(['ERROR_LOCAL','PENDING']);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
