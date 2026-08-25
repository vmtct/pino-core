import {canonicalLocalDate} from "../../delivery/domain/calendar-exclusion";
import type {SessionId} from "../../delivery/domain/session";
import {StudentProfileService} from "../../identity/application/student-profile-service";
import type {StudentProfileId} from "../../identity/domain/student-profile";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {ExpectedRosterService} from "./expected-roster-service";
import {StudentVisitService} from "./student-visit-service";

interface SessionRow{id:string;path_program_id:string;learning_space_id:string|null;running_class_id:string|null;scheduled_starts_local:string;scheduled_ends_local:string}

export class ArrivalDeskService{
  constructor(private readonly db:D1Database){}

  async project(centerId:CanonicalId<"center">,localDate:string){
    const date=canonicalLocalDate(localDate);
    const sessions=(await this.db.prepare(`SELECT id,path_program_id,learning_space_id,running_class_id,scheduled_starts_local,scheduled_ends_local FROM sessions WHERE center_id=? AND local_date=? AND status='SCHEDULED' ORDER BY scheduled_starts_at,id`).bind(centerId,date).all<SessionRow>()).results;
    const rosters=new ExpectedRosterService(this.db),students=new StudentProfileService(this.db),visits=new StudentVisitService(this.db);
    const learners=new Map<string,{studentProfileId:StudentProfileId;displayName:string;sessionIds:SessionId[];hasRosterConflict:boolean;openVisit:Awaited<ReturnType<StudentVisitService["getOpen"]>>}>();
    const sessionProjections=[] as Array<{id:SessionId;pathProgramId:string;learningSpaceId:string|null;runningClassId:string|null;scheduledStartsLocal:string;scheduledEndsLocal:string;unresolvedRegistrations:Array<{registrationId:string;sessionId:SessionId}>}>;

    for(const session of sessions){
      const sessionId=session.id as SessionId,roster=await rosters.project(sessionId);
      sessionProjections.push({id:sessionId,pathProgramId:session.path_program_id,learningSpaceId:session.learning_space_id,runningClassId:session.running_class_id,scheduledStartsLocal:session.scheduled_starts_local,scheduledEndsLocal:session.scheduled_ends_local,unresolvedRegistrations:roster.unresolvedRegistrations});
      for(const entry of roster.entries){
        const existing=learners.get(entry.studentProfileId);
        if(existing){existing.sessionIds.push(sessionId);existing.hasRosterConflict ||= entry.status==="CONFLICT";continue;}
        const student=await students.get(entry.studentProfileId);
        if(!student||student.status!=="ACTIVE")continue;
        learners.set(entry.studentProfileId,{studentProfileId:entry.studentProfileId,displayName:student.displayName,sessionIds:[sessionId],hasRosterConflict:entry.status==="CONFLICT",openVisit:await visits.getOpen(entry.studentProfileId,centerId)});
      }
    }

    return{centerId,localDate:date,sessions:sessionProjections,learners:[...learners.values()].sort((a,b)=>a.displayName.localeCompare(b.displayName,"vi"))};
  }
}
