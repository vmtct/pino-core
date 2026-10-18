/** PAP-724 standalone two-phase Diary state transition contract.
 * Pure domain prep only; no Core transport, DB writer or R2 side effects.
 */
export type DiaryStatus='REGISTERED'|'CLOSED';
export interface DiaryMissionState {
 id:string;studentId:string;teachingContextKey:string;missionCodeSnapshot:string;
 status:DiaryStatus;missionCompleted:boolean|null;version:number;
}
export class DiaryTransitionError extends Error {
 constructor(readonly code:string){super(code);this.name='DiaryTransitionError';}
}
export function diaryLogicalKey(input:Pick<DiaryMissionState,'studentId'|'teachingContextKey'|'missionCodeSnapshot'>):string{
 if(!input.studentId.trim()||!input.teachingContextKey.trim()||!input.missionCodeSnapshot.trim())throw new DiaryTransitionError('DIARY_IDENTITY_REQUIRED');
 return JSON.stringify([input.studentId.trim(),input.teachingContextKey.trim(),input.missionCodeSnapshot.trim().toUpperCase()]);
}
export function registerDiary(input:Omit<DiaryMissionState,'status'|'missionCompleted'|'version'>):DiaryMissionState{
 diaryLogicalKey(input);
 if(!input.id.trim())throw new DiaryTransitionError('DIARY_ID_REQUIRED');
 return {...input,missionCodeSnapshot:input.missionCodeSnapshot.trim().toUpperCase(),status:'REGISTERED',missionCompleted:null,version:1};
}
export function closeDiary(existing:DiaryMissionState,expectedVersion:number,completed:boolean):DiaryMissionState{
 if(existing.status!=='REGISTERED')throw new DiaryTransitionError('DIARY_ALREADY_CLOSED');
 if(!Number.isSafeInteger(expectedVersion)||expectedVersion!==existing.version)throw new DiaryTransitionError('DIARY_VERSION_CONFLICT');
 if(typeof completed!=='boolean')throw new DiaryTransitionError('DIARY_OUTCOME_REQUIRED');
 return {...existing,status:'CLOSED',missionCompleted:completed,version:existing.version+1};
}
/** Diary Duty projection: REGISTERED is never sufficient; CLOSED false is sufficient evidence. */
export function diaryClosureEvidence(state:DiaryMissionState):boolean{
 return state.status==='CLOSED'&&typeof state.missionCompleted==='boolean';
}
