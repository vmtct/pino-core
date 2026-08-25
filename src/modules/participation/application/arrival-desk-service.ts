import {canonicalLocalDate} from "../../delivery/domain/calendar-exclusion";
import type {SessionId} from "../../delivery/domain/session";
import {StudentProfileService} from "../../identity/application/student-profile-service";
import type {StudentProfileId} from "../../identity/domain/student-profile";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {ExpectedRosterService} from "./expected-roster-service";
import {StudentVisitService} from "./student-visit-service";
import type {StudentVisit} from "../domain/learning-record";

interface SessionRow{id:string;path_program_id:string;learning_space_id:string|null;running_class_id:string|null;scheduled_starts_local:string;scheduled_ends_local:string}
interface OpenVisitRow{id:string;student_profile_id:string}
type ArrivalLearner={studentProfileId:StudentProfileId;displayName:string;sessionIds:SessionId[];hasRosterConflict:boolean;openVisit:StudentVisit|null};

export class ArrivalDeskService{
  constructor(private readonly db:D1Database){}

  async project(centerId:CanonicalId<"center">,localDate:string){
    const date=canonicalLocalDate(localDate);
    const sessions=(await this.db.prepare(`SELECT id,path_program_id,learning_space_id,running_class_id,scheduled_starts_local,scheduled_ends_local FROM sessions WHERE center_id=? AND local_date=? AND status<>'CANCELLED' ORDER BY scheduled_starts_at,id`).bind(centerId,date).all<SessionRow>()).results;
    const rosters=new ExpectedRosterService(this.db),students=new StudentProfileService(this.db),visits=new StudentVisitService(this.db);
    const learners=new Map<string,ArrivalLearner>();
    const sessionProjections=[] as Array<{id:SessionId;pathProgramId:string;learningSpaceId:string|null;runningClassId:string|null;scheduledStartsLocal:string;scheduledEndsLocal:string;unresolvedRegistrations:Array<{registrationId:string;sessionId:SessionId}>}>;

    for(const session of sessions){
      const sessionId=parseCanonicalId<"session">(session.id),roster=await rosters.project(sessionId);
      sessionProjections.push({id:sessionId,pathProgramId:session.path_program_id,learningSpaceId:session.learning_space_id,runningClassId:session.running_class_id,scheduledStartsLocal:session.scheduled_starts_local,scheduledEndsLocal:session.scheduled_ends_local,unresolvedRegistrations:roster.unresolvedRegistrations});
      for(const entry of roster.entries){
        const existing=learners.get(entry.studentProfileId);
        if(existing){if(!existing.sessionIds.includes(sessionId))existing.sessionIds.push(sessionId);existing.hasRosterConflict ||= entry.status==="CONFLICT";continue;}
        const student=await students.get(entry.studentProfileId);
        if(!student||student.status!=="ACTIVE")continue;
        learners.set(entry.studentProfileId,{studentProfileId:entry.studentProfileId,displayName:student.displayName,sessionIds:[sessionId],hasRosterConflict:entry.status==="CONFLICT",openVisit:await visits.getOpen(entry.studentProfileId,centerId)});
      }
    }

    const openRows=(await this.db.prepare(`SELECT id,student_profile_id FROM student_visits WHERE center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at,id`).bind(centerId).all<OpenVisitRow>()).results;
    for(const row of openRows){
      const studentId=parseCanonicalId<"student_profile">(row.student_profile_id),visit=await visits.get(parseCanonicalId<"student_visit">(row.id));
      if(!visit)continue;
      const existing=learners.get(studentId);
      if(existing){existing.openVisit=visit;continue;}
      const student=await students.get(studentId);
      if(!student||student.status!=="ACTIVE")continue;
      learners.set(studentId,{studentProfileId:studentId,displayName:student.displayName,sessionIds:[],hasRosterConflict:false,openVisit:visit});
    }

    return{centerId,localDate:date,sessions:sessionProjections,learners:[...learners.values()].sort((a,b)=>a.displayName.localeCompare(b.displayName,"vi"))};
  }
}
