/** PAP-727 · Classroom Learning — PAP-2222 · Core Diary read projections.
 * Call only after the Diary read permission and row scope have been verified.
 * Related labels come from their owning services; unavailable labels stay null.
 */
import {StudentProfileService} from '../modules/identity/application/student-profile-service';
import {RunningClassService} from '../modules/delivery/application/running-class-service';
import {CenterService} from '../modules/center/application/center-service';
import {D1CenterRepository} from '../modules/center/infrastructure/d1/center-repository';
import {verifiedDiaryTeacherLegalName} from '../modules/learning-mission/application/verified-diary-teacher-name';
import {parseCanonicalId} from '../platform/ids/canonical-id';

export interface PathDiaryLabelSource {
 studentId:string;
 runningClassId:string|null;
 registeredByUserId:string;
}
export interface PathDiaryLabels {
 studentDisplayName:string|null;
 runningClassDisplayName:string|null;
 centerDisplayName:string|null;
 registeredByDisplayName:string|null;
}
export type PathDiaryLabelProjector=(source:PathDiaryLabelSource,centerId:string)=>Promise<PathDiaryLabels>;

export function createPathDiaryLabelProjector(db:D1Database):PathDiaryLabelProjector {
 const students=new Map<string,Promise<{displayName:string}|null>>();
 const classes=new Map<string,Promise<{operationalName:string}|null>>();
 const centers=new Map<string,Promise<{displayName:string}|null>>();
 const staff=new Map<string,Promise<string|null>>();
 const name=(value:string|null|undefined):string|null=>{const normalized=value?.trim();return normalized||null;};
 const load=<T,>(cache:Map<string,Promise<T|null>>,key:string,read:()=>Promise<T|null>):Promise<T|null>=>{
  if(!cache.has(key))cache.set(key,Promise.resolve().then(read).catch(()=>null));
  return cache.get(key)!;
 };
 return async(source,centerId)=>{
  const studentId=String(source.studentId),runningClassId=source.runningClassId?String(source.runningClassId):'';
  const [student,runningClass,center,teacher]=await Promise.all([
   load(students,studentId,()=>new StudentProfileService(db).get(parseCanonicalId<'student_profile'>(studentId))),
   runningClassId?load(classes,runningClassId,()=>new RunningClassService(db).get(parseCanonicalId<'running_class'>(runningClassId))):Promise.resolve(null),
   load(centers,centerId,()=>new CenterService(new D1CenterRepository(db)).getCenter(parseCanonicalId<'center'>(centerId))),
   load(staff,String(source.registeredByUserId),()=>verifiedDiaryTeacherLegalName(db,String(source.registeredByUserId))),
  ]);
  return {
   studentDisplayName:name(student?.displayName),
   runningClassDisplayName:name(runningClass?.operationalName),
   centerDisplayName:name(center?.displayName),
   registeredByDisplayName:name(teacher),
  };
 };
}
