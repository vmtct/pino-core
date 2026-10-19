import { describe, expect, it, vi } from 'vitest';
import { processDutyLifecycleWake, tryProcessDutyLifecycleWake } from '../src/modules/workforce/application/duty-reconcile-lifecycle';
import type { DutyReconcileFact } from '../src/modules/workforce/domain/duty-materializer';
const fact: DutyReconcileFact = {definitionKey:'DIARY',assigneeKey:'staff',targetType:'SESSION',targetKey:'soft',effectiveBasis:'2026-10-19',definitionActive:true,sourceEvent:'OLD'};
const command = {fact,actorId:'operator',now:'2026-10-19T00:00:00Z',id:'identity'};
describe('PAP-674 explicit lifecycle wake',()=>{
  it('returns diagnostic instead of throwing for best-effort post-commit wake',async()=>{
    expect(await tryProcessDutyLifecycleWake({prepare:vi.fn()} as never,{eventKey:' ',commands:[command]})).toEqual({ok:false,diagnostic:'DUTY_LIFECYCLE_EVENT_REQUIRED'});
  });
  it('rejects untraceable wakes',async()=>{
    await expect(processDutyLifecycleWake({prepare:vi.fn()} as never,{eventKey:' ',commands:[command]})).rejects.toThrow('DUTY_LIFECYCLE_EVENT_REQUIRED');
  });
  it('skips empty wakes without touching storage',async()=>{
    const db={prepare:vi.fn()};
    expect(await processDutyLifecycleWake(db as never,{eventKey:'CLASS_OPENED',commands:[]})).toEqual([]);
    expect(db.prepare).not.toHaveBeenCalled();
  });
  it('rejects a source-event mismatch instead of rewriting provenance',async()=>{
    await expect(processDutyLifecycleWake({prepare:vi.fn()} as never,{eventKey:'NEW',commands:[command]})).rejects.toThrow('DUTY_LIFECYCLE_EVENT_MISMATCH');
  });
  it('bounds each explicit wake to 100 facts',async()=>{
    await expect(processDutyLifecycleWake({prepare:vi.fn()} as never,{eventKey:'BATCH',commands:Array(101).fill(command)})).rejects.toThrow('DUTY_LIFECYCLE_WAKE_TOO_LARGE');
  });
  it('isolates invalid facts without blocking the remaining wake',async()=>{
    const db={prepare:vi.fn((sql:string)=>({bind:vi.fn((..._args:unknown[])=>({run:vi.fn()}))})),batch:vi.fn(async(_rows:unknown[])=>[])};
    const result=await processDutyLifecycleWake(db,{eventKey:'CLASS_OPENED',commands:[{...command,fact:{...fact,sourceEvent:'CLASS_OPENED',targetType:'BAD' as DutyReconcileFact['targetType']}},{...command,fact:{...fact,sourceEvent:'CLASS_OPENED'}}]});
    expect(result.map(row=>row.state)).toEqual(['ERROR_LOCAL','PENDING']);
    expect(db.batch).toHaveBeenCalledTimes(1);
    expect(db.prepare.mock.calls.some(([sql])=>sql.includes('INSERT INTO workforce_duty_reconcile_attempts'))).toBe(true);
  });
});