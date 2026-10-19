import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wakeAfterWorkforceResponsibilityWrite } from '../src/modules/workforce/application/duty-workforce-write-wake';
const fact = {responsibilityId:'resp-1',runningClassId:'class-1',staffMemberId:'staff-1',centerId:'center-1',workDate:'2026-10-19',actorUserId:'user-1',eventKey:'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_ASSIGNED',now:'2026-10-19T02:00:00Z'};
function store(definitions: string[], failFirstBatch=false) {
  const all=vi.fn(()=>Promise.resolve({results:definitions.map(definition_key=>({definition_key}))}));
  const prepare=vi.fn(()=>({all,bind:vi.fn(()=>({run:vi.fn(()=>Promise.resolve({}))}))}));
  let batches=0;
  const batch=vi.fn(()=>{batches++;if(failFirstBatch&&batches===1)return Promise.reject(new Error('LOCAL_DB_BUSY'));return Promise.resolve([]);});
  return {db:{prepare,batch} as unknown as D1Database,prepare,all,batch};
}
describe('PAP-674 canonical Workforce post-commit Duty wake',()=>{
  beforeEach(()=>{vi.stubGlobal('crypto',{randomUUID:()=> '00000000-0000-4000-8000-000000000001'});});
  it('does not read the registry for an empty write set',async()=>{
    const {db,prepare}=store(['DIARY']);
    await wakeAfterWorkforceResponsibilityWrite(db,[]);
    expect(prepare).not.toHaveBeenCalled();
  });
  it('ignores non-eligible definitions without writing Duty',async()=>{
    const {db,batch}=store([]);
    await wakeAfterWorkforceResponsibilityWrite(db,[fact]);
    expect(batch).not.toHaveBeenCalled();
  });
  it('writes canonical responsibility provenance in an atomic Duty batch',async()=>{
    const {db,prepare,batch}=store(['DIARY']);
    await wakeAfterWorkforceResponsibilityWrite(db,[fact]);
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining("generation_mode='AUTOMATIC'"));
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO workforce_duty_target_identities'));
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalledWith(expect.arrayContaining([expect.anything(),expect.anything(),expect.anything()]));
  });
  it('cannot roll back Workforce on Duty registry failure',async()=>{
    const db={prepare:vi.fn(()=>({all:vi.fn(()=>Promise.reject(new Error('D1_UNAVAILABLE')))}))} as unknown as D1Database;
    await expect(wakeAfterWorkforceResponsibilityWrite(db,[fact])).resolves.toBeUndefined();
  });
  it('does not block subsequent responsibilities when one Duty batch fails',async()=>{
    const {db,batch}=store(['DIARY'],true);
    await expect(wakeAfterWorkforceResponsibilityWrite(db,[fact,{...fact,responsibilityId:'resp-2'}])).resolves.toBeUndefined();
    expect(batch).toHaveBeenCalledTimes(2);
  });
});