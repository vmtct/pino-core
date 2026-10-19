import { describe, expect, it, vi } from 'vitest';
import { processDutyLifecycleWake, tryProcessDutyLifecycleWake } from '../src/modules/workforce/application/duty-reconcile-lifecycle';
import type { DutyReconcileFact } from '../src/modules/workforce/domain/duty-materializer';
const fact: DutyReconcileFact = {definitionKey:'DIARY',assigneeKey:'staff',targetType:'SESSION',targetKey:'soft',effectiveBasis:'2026-10-19',definitionActive:true,sourceEvent:'OLD'};
const command = {fact,actorId:'operator',now:'2026-10-19T00:00:00Z',id:'identity'};
describe('PAP-674 explicit lifecycle wake',()=>{
  it('returns diagnostic instead of throwing for best-effort post-commit wake',async()=>{
    expect(await tryProcessDutyLifecycleWake({prepare:vi.fn()},{eventKey:' ',commands:[command]})).toEqual({ok:false,diagnostic:'DUTY_LIFECYCLE_EVENT_REQUIRED'});
  });
  it('rejects untraceable wakes',async()=>{
    await expect(processDutyLifecycleWake({prepare:vi.fn()},{eventKey:' ',commands:[command]})).rejects.toThrow('DUTY_LIFECYCLE_EVENT_REQUIRED');
  });
  it('skips empty wakes without touching storage',async()=>{
    const db={prepare:vi.fn()};
    expect(await processDutyLifecycleWake(db,{eventKey:'CLASS_OPENED',commands:[]})).toEqual([]);
    expect(db.prepare).not.toHaveBeenCalled();
  });
  it('rejects a source-event mismatch instead of rewriting provenance',async()=>{
    await expect(processDutyLifecycleWake({prepare:vi.fn()},{eventKey:'NEW',commands:[command]})).rejects.toThrow('DUTY_LIFECYCLE_EVENT_MISMATCH');
  });
  it('bounds each explicit wake to 100 facts',async()=>{
    await expect(processDutyLifecycleWake({prepare:vi.fn()},{eventKey:'BATCH',commands:Array(101).fill(command)})).rejects.toThrow('DUTY_LIFECYCLE_WAKE_TOO_LARGE');
  });
  it('continues after a transient local storage failure on an earlier fact',async()=>{
    let attempts=0;
    const db={prepare:vi.fn(()=>({bind:vi.fn(()=>({run:vi.fn()}))})),batch:vi.fn(()=>{
      attempts++;
      if(attempts===1)throw new Error('LOCAL_DB_BUSY');
      return Promise.resolve([]);
    })};
    const first={...command,fact:{...fact,sourceEvent:'CLASS_OPENED',targetKey:'first'}};
    const second={...command,fact:{...fact,sourceEvent:'CLASS_OPENED',targetKey:'second'}};
    const results=await processDutyLifecycleWake(db,{eventKey:'CLASS_OPENED',commands:[first,second]});
    expect(results[0]).toMatchObject({state:'ERROR_LOCAL',diagnostic:'LOCAL_DB_BUSY',index:0});
    expect(results[1]).toMatchObject({state:'PENDING'});
    expect(db.batch).toHaveBeenCalledTimes(2);
  });  it('isolates invalid facts without blocking the remaining wake',async()=>{
    const db={prepare:vi.fn(()=>({bind:vi.fn(()=>({run:vi.fn()}))})),batch:vi.fn(()=>Promise.resolve([]))};
    const result=await processDutyLifecycleWake(db,{eventKey:'CLASS_OPENED',commands:[{...command,fact:{...fact,sourceEvent:'CLASS_OPENED',targetType:'BAD' as DutyReconcileFact['targetType']}},{...command,fact:{...fact,sourceEvent:'CLASS_OPENED'}}]});
    expect(result.map(row=>row.state)).toEqual(['ERROR_LOCAL','PENDING']);
    expect(db.batch).toHaveBeenCalledTimes(1);
    expect(db.prepare).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO workforce_duty_reconcile_attempts'));
  });
});