import {describe,it,expect} from 'vitest';
import {registerDiary,closeDiary,diaryLogicalKey,diaryClosureEvidence,DiaryTransitionError} from '../src/modules/learning-mission/domain/classroom-diary-transition';
const draft={id:'diary-1',studentId:'student-1',teachingContextKey:'class-2026-10-18-1',missionCodeSnapshot:'mission-1'};
describe('PAP-724 two-phase diary local invariants',()=>{
 it('registers once with no invented outcome',()=>{const r=registerDiary(draft);expect(r).toMatchObject({status:'REGISTERED',missionCompleted:null,version:1});expect(diaryClosureEvidence(r)).toBe(false);});
 it.each([true,false])('closes same row with explicit outcome %s',outcome=>{const r=registerDiary(draft);const closed=closeDiary(r,1,outcome);expect(closed).toMatchObject({id:r.id,missionCodeSnapshot:r.missionCodeSnapshot,status:'CLOSED',missionCompleted:outcome,version:2});expect(diaryClosureEvidence(closed)).toBe(true);});
 it('rejects missing outcome',()=>expect(()=>closeDiary(registerDiary(draft),1,null as unknown as boolean)).toThrowError(new DiaryTransitionError('DIARY_OUTCOME_REQUIRED')));
 it('rejects stale version',()=>expect(()=>closeDiary(registerDiary(draft),2,true)).toThrowError(new DiaryTransitionError('DIARY_VERSION_CONFLICT')));
 it('does not close same record twice',()=>expect(()=>closeDiary(closeDiary(registerDiary(draft),1,false),2,true)).toThrowError(new DiaryTransitionError('DIARY_ALREADY_CLOSED')));
 it('distinguishes multiple missions per occurrence',()=>expect(diaryLogicalKey(draft)).not.toBe(diaryLogicalKey({...draft,missionCodeSnapshot:'mission-2'})));
 it('distinguishes later occurrence',()=>expect(diaryLogicalKey(draft)).not.toBe(diaryLogicalKey({...draft,teachingContextKey:'class-2026-10-19-1'})));
 it('normalizes code and rejects missing local identity',()=>{expect(diaryLogicalKey({...draft,missionCodeSnapshot:' mission-1 '})).toBe(diaryLogicalKey(draft));expect(()=>registerDiary({...draft,teachingContextKey:''})).toThrowError(new DiaryTransitionError('DIARY_IDENTITY_REQUIRED'));});
});
