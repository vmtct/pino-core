import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant,type OccurrenceResolutionStatus} from "../domain/occurrence";
import type {SessionId,SessionStatus} from "../domain/session";
import type {RunningClassId} from "../domain/topology";
import {deliveryNotFound} from "./delivery-support";
import {OccurrenceResolver} from "./occurrence-resolver";
import {SessionService} from "./session-service";
import {RunningClassRevisionReader} from "./running-class-revision-reader";

export interface ProjectedCompletionSchedule{runningClassId:RunningClassId;centerId:CanonicalId<"center">;weekdayIso:number;timeZone:string}
export type ProjectedCompletionDatedOccurrence={source:"MATERIALIZED_SESSION";status:SessionStatus;runningClassId:RunningClassId;centerId:CanonicalId<"center">;localDate:string;startsAtUtc:string;occurrenceKey:string;sessionId:SessionId}|{source:"OCCURRENCE_RESOLVER";status:OccurrenceResolutionStatus;runningClassId:RunningClassId;centerId:CanonicalId<"center">;localDate:string;startsAtUtc:string|null;occurrenceKey:string;sessionId:null};

export class ProjectedCompletionScheduleReader{
  private readonly sessions:SessionService;private readonly resolver:OccurrenceResolver;
  constructor(private readonly db:D1Database){this.sessions=new SessionService(db);this.resolver=new OccurrenceResolver(db);}
  async getSchedule(runningClassId:RunningClassId,effectiveInstant:string):Promise<ProjectedCompletionSchedule>{
    const {snapshot}=await new RunningClassRevisionReader(this.db).select(runningClassId,effectiveInstant);
    const center=await this.db.prepare("SELECT time_zone FROM centers WHERE id=?").bind(snapshot.centerId).first<{time_zone:string}>();if(!center)deliveryNotFound("Center");
    return{runningClassId,centerId:snapshot.centerId,weekdayIso:snapshot.weekdayIso,timeZone:center.time_zone};
  }
  async nextScheduledSessionDate(runningClassId:RunningClassId,from:string,until:string|null,effectiveInstant:string):Promise<string|null>{
    const row=await this.db.prepare("SELECT local_date FROM sessions WHERE running_class_id=? AND status='SCHEDULED' AND local_date>=? AND (? IS NULL OR local_date<?) AND scheduled_starts_at>=? ORDER BY local_date LIMIT 1").bind(runningClassId,from,until,until,effectiveInstant).first<{local_date:string}>();
    return row?.local_date??null;
  }
  localDateAtInstant(schedule:ProjectedCompletionSchedule,effectiveInstant:string):string{const at=canonicalInstant(effectiveInstant,"effectiveInstant"),parts=new Intl.DateTimeFormat("en-CA",{timeZone:schedule.timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(at)),part=(type:Intl.DateTimeFormatPartTypes)=>parts.find(item=>item.type===type)?.value;if(!part("year")||!part("month")||!part("day"))throw new Error("Center local date could not be resolved");return`${part("year")}-${part("month")}-${part("day")}`;}
  async resolveDated(runningClassId:RunningClassId,localDate:string,effectiveInstant:string):Promise<ProjectedCompletionDatedOccurrence>{canonicalInstant(effectiveInstant,"effectiveInstant");const session=await this.sessions.findRecurring(runningClassId,localDate);if(session)return{source:"MATERIALIZED_SESSION",status:session.status,runningClassId,centerId:session.centerId,localDate:session.localDate,startsAtUtc:session.scheduledStartsAt,occurrenceKey:`${runningClassId}:${session.localDate}`,sessionId:session.id};const occurrence=await this.resolver.resolve({runningClassId,localDate,asOfEffectiveInstant:effectiveInstant});return{source:"OCCURRENCE_RESOLVER",status:occurrence.status,runningClassId,centerId:occurrence.centerId,localDate:occurrence.localDate,startsAtUtc:occurrence.utcInterval?.startsAt??null,occurrenceKey:occurrence.occurrenceKey,sessionId:null};}
}
