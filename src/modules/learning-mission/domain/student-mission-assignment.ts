import {parseCanonicalId} from '../../../platform/ids/canonical-id';

/** PAP-1208: Mission Assignment is not a Diary, Result, or Progression. */
export type AssignmentStatus = 'ASSIGNED'|'CANCELLED';
export class StudentMissionAssignmentError extends Error {
 constructor(readonly code:string){super(code);this.name='StudentMissionAssignmentError';}
}
export interface AssignmentInput {
 centerId:string;
 studentId:string;
 missionId:string;
 contextKey?:string|null;
 contextLabel?:string|null;
}
export interface AssignmentChange {
 expectedVersion:number;
 contextLabel?:string|null;
 cancelReason?:string;
}
export interface StudentMissionAssignmentRecord {
 id:string;centerId:string;studentId:string;missionId:string;
 missionCodeSnapshot:string;missionNameSnapshot:string;
 contextKey:string;contextLabel:string|null;status:AssignmentStatus;
 assignedAt:string;assignedByUserId:string;
 updatedAt:string;updatedByUserId:string;cancelledAt:string|null;cancelledReason:string|null;version:number;
}
const bad=(reason:string):never=>{throw new StudentMissionAssignmentError(reason);};
const text=(value:string|null|undefined,max:number,field:string):string|null=>{
 if(value==null)return null;
 if(typeof value!=='string')return bad(field+'_INVALID');
 const v=value.trim();return v&&v.length<=max?v:bad(field+'_INVALID');
};
export function normalizeAssignmentInput(value:AssignmentInput):Required<Pick<AssignmentInput,'centerId'|'studentId'|'missionId'|'contextKey'>>&{contextLabel:string|null}{
 let centerId:string,studentId:string,missionId:string;
 try{
  centerId=parseCanonicalId<'center'>(value.centerId);
  studentId=parseCanonicalId<'student_profile'>(value.studentId);
  missionId=parseCanonicalId<'learning_mission'>(value.missionId);
 }catch{return bad('MISSION_ASSIGNMENT_ID_INVALID');}
 const contextKey=value.contextKey==null?'':text(value.contextKey,120,'MISSION_ASSIGNMENT_CONTEXT_KEY');
 return {centerId,studentId,missionId,contextKey:contextKey??'',contextLabel:text(value.contextLabel,200,'MISSION_ASSIGNMENT_CONTEXT_LABEL')};
}
export function normalizeAssignmentChange(value:AssignmentChange):{expectedVersion:number;contextLabel:string|null;cancelReason:string|null}{
 if(!Number.isSafeInteger(value.expectedVersion)||value.expectedVersion<1)return bad('MISSION_ASSIGNMENT_VERSION_INVALID');
 return {expectedVersion:value.expectedVersion,
  contextLabel:text(value.contextLabel,200,'MISSION_ASSIGNMENT_CONTEXT_LABEL'),
  cancelReason:value.cancelReason===undefined?null:text(value.cancelReason,500,'MISSION_ASSIGNMENT_CANCEL_REASON')};
}
