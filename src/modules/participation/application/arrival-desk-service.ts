import {canonicalLocalDate} from "../../delivery/domain/calendar-exclusion";
import {localWindowToUtc} from "../../delivery/domain/occurrence";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {SessionId} from "../../delivery/domain/session";
import {StudentProfileService} from "../../identity/application/student-profile-service";
import type {StudentProfileId} from "../../identity/domain/student-profile";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {ExpectedRosterService} from "./expected-roster-service";
import {StudentVisitService} from "./student-visit-service";
import type {StudentVisit} from "../domain/learning-record";

interface SessionRow{id:string;path_program_id:string;learning_space_id:string|null;running_class_id:string|null;scheduled_starts_local:string;scheduled_ends_local:string;path_name:string|null;class_name:string|null;space_name:string|null}
interface DayVisitRow{id:string;student_profile_id:string;display_name:string;checked_in_at:string;checked_out_at:string|null;version:number}
const MAX_DAY_VISITS=1000;
function dayWindow(date:string,timeZone:string){
  const next=new Date(Date.parse(date+"T00:00:00.000Z")+86_400_000).toISOString().slice(0,10);
  return {
    startsAt:localWindowToUtc(date,"00:00","00:01",timeZone).utcInterval.startsAt,
    endsAt:localWindowToUtc(next,"00:00","00:01",timeZone).utcInterval.startsAt,
  };
}
interface OpenVisitRow{id:string;student_profile_id:string}
type ArrivalLearner={studentProfileId:StudentProfileId;displayName:string;sessionIds:SessionId[];hasRosterConflict:boolean;openVisit:StudentVisit|null};

export class ArrivalDeskService{
  constructor(private readonly db:D1Database){}

  async project(centerId:CanonicalId<"center">,localDate:string){
    const date=canonicalLocalDate(localDate);
    const sessions=(await this.db.prepare(`SELECT s.id,s.path_program_id,s.learning_space_id,s.running_class_id,s.scheduled_starts_local,s.scheduled_ends_local,p.display_name path_name,rc.operational_name class_name,ls.display_name space_name FROM sessions s LEFT JOIN path_programs p ON p.id=s.path_program_id LEFT JOIN running_classes rc ON rc.id=s.running_class_id LEFT JOIN learning_spaces ls ON ls.id=s.learning_space_id WHERE s.center_id=? AND s.local_date=? AND s.status<>'CANCELLED' ORDER BY s.scheduled_starts_at,s.id`).bind(centerId,date).all<SessionRow>()).results;
    const rosters=new ExpectedRosterService(this.db),students=new StudentProfileService(this.db),visits=new StudentVisitService(this.db);
    const learners=new Map<string,ArrivalLearner>();
    const sessionProjections=[] as Array<{id:SessionId;pathProgramId:string;learningSpaceId:string|null;runningClassId:string|null;scheduledStartsLocal:string;scheduledEndsLocal:string;pathName:string|null;className:string|null;spaceName:string|null;unresolvedRegistrations:Array<{registrationId:string;sessionId:SessionId}>}>;

    for(const session of sessions){
      const sessionId=parseCanonicalId<"session">(session.id),roster=await rosters.project(sessionId);
      sessionProjections.push({id:sessionId,pathProgramId:session.path_program_id,learningSpaceId:session.learning_space_id,runningClassId:session.running_class_id,scheduledStartsLocal:session.scheduled_starts_local,scheduledEndsLocal:session.scheduled_ends_local,pathName:session.path_name,className:session.class_name,spaceName:session.space_name,unresolvedRegistrations:roster.unresolvedRegistrations});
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

    // PAP-2431/PAP-1378: complete Center-local physical visit evidence, not class attendance.
    // Existing openVisit field remains unchanged for current consumers.
    const center=await this.db.prepare("SELECT time_zone FROM centers WHERE id=?").bind(centerId).first<{time_zone:string}>();
    if(!center)throw new DomainError({code:ErrorCode.NotFound,message:"Center not found",category:"not_found",httpStatus:404});
    const window=dayWindow(date,center.time_zone);
    const rows=(await this.db.prepare(
      "SELECT v.id,v.student_profile_id,s.display_name,v.checked_in_at,v.checked_out_at,v.version FROM student_visits v JOIN student_profile_identity_view s ON s.id=v.student_profile_id WHERE v.center_id=? AND s.status='ACTIVE' AND v.checked_in_at<? AND (v.checked_out_at IS NULL OR v.checked_out_at>=?) ORDER BY v.checked_in_at,v.id LIMIT ?"
    ).bind(centerId,window.endsAt,window.startsAt,MAX_DAY_VISITS+1).all<DayVisitRow>()).results;
    const dayVisitsComplete=rows.length<=MAX_DAY_VISITS;
    const dayVisits=rows.slice(0,MAX_DAY_VISITS).map(row=>({id:row.id,studentProfileId:row.student_profile_id,displayName:row.display_name,checkedInAt:row.checked_in_at,checkedOutAt:row.checked_out_at,version:row.version}));
    return{centerId,localDate:date,timeZone:center.time_zone,window,dayVisitsComplete,dayVisits,sessions:sessionProjections,learners:[...learners.values()].sort((a,b)=>a.displayName.localeCompare(b.displayName,"vi"))};
  }
}
