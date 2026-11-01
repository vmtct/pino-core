/** PAP-1209 / PAP-1188: BO read projection from durable, explicit Diary↔Assignment links.
 * Diary detail and its privacy scope stay owned by the canonical Diary reader.
 */
import type {StudentMissionAssignmentRecord} from '../domain/student-mission-assignment';

interface LinkRow {id:string;diary_id:string;linked_at:string}
export interface LinkedDiaryPage {
 assignmentId:string;
 diaries:Array<{linkId:string;diaryId:string;linkedAt:string;diary:unknown}>;
 limit:number;offset:number;hasMore:boolean;
}
export interface LinkedDiaryRead {
 (diaryId:string,centerId:string):Promise<unknown>;
}
const MAX_SCAN=20000;
const PAGE_SIZE=100;
export async function listStudentMissionLinkedDiaries(
 db:Pick<D1Database,'prepare'>,
 assignment:Pick<StudentMissionAssignmentRecord,'id'|'centerId'|'studentId'|'missionId'>,
 readDiary:LinkedDiaryRead,
 opts:{limit?:number;offset?:number}={},
):Promise<LinkedDiaryPage> {
 const limit=opts.limit??50,offset=opts.offset??0;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100||
   !Number.isSafeInteger(offset)||offset<0||offset>10000)
  throw new RangeError('MISSION_DIARY_PAGE_INVALID');
 const visible:LinkedDiaryPage['diaries']=[];
 let rawOffset=0,skip=offset,exhausted=false;
 // Never infer a join from student/mission identity. Only a persisted assignment_id
 // qualifies; match link AND canonical Diary Center/Student to fail closed on drift.
 while(rawOffset<MAX_SCAN && visible.length<=limit) {
  const count=Math.min(PAGE_SIZE,MAX_SCAN-rawOffset);
  const rows=await db.prepare(
   'SELECT l.id,l.diary_id,l.linked_at FROM learning_path_diary_mission_links l '+
   'JOIN learning_path_diaries d ON d.id=l.diary_id AND d.center_id=l.center_id '+
   'AND d.student_id=l.student_profile_id '+
   'WHERE l.assignment_id=? AND l.center_id=? AND l.student_profile_id=? AND l.mission_id=? '+
   'ORDER BY d.registered_at DESC,l.diary_id DESC LIMIT ? OFFSET ?'
  ).bind(assignment.id,assignment.centerId,assignment.studentId,assignment.missionId,count,rawOffset)
   .all<LinkRow>();
  rawOffset+=rows.results.length;
  for(const row of rows.results) {
   // The source Diary reader applies Center+Path+RunningClass ACL and strips
   // legacy Diary-child Mission data. Its 403/404 must not leak existence.
   const diary=await readDiary(row.diary_id,assignment.centerId);
   if(diary==null)continue;
   if(skip>0){skip--;continue;}
   visible.push({linkId:row.id,diaryId:row.diary_id,linkedAt:row.linked_at,diary});
   if(visible.length>limit)break;
  }
  if(rows.results.length<count){exhausted=true;break;}
 }
 if(!exhausted && visible.length<=limit)
  throw new RangeError('MISSION_DIARY_SCAN_LIMIT');
 return {assignmentId:assignment.id,diaries:visible.slice(0,limit),
  limit,offset,hasMore:visible.length>limit};
}
