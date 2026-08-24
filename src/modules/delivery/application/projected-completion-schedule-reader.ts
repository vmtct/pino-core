import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant,type OccurrenceResolutionStatus} from "../domain/occurrence";
import type {SessionId,SessionStatus} from "../domain/session";
import type {RunningClassId} from "../domain/topology";
import {deliveryNotFound} from "./delivery-support";
import {OccurrenceResolver} from "./occurrence-resolver";
import {SessionService} from "./session-service";

interface ScheduleRow{running_class_id:string;center_id:string;weekday_iso:number;time_zone:string}
export interface ProjectedCompletionSchedule{runningClassId:RunningClassId;centerId:CanonicalId<"center">;weekdayIso:number;timeZone:string}
export type ProjectedCompletionDatedOccurrence={source:"MATERIALIZED_SESSION";status:SessionStatus;runningClassId:RunningClassId;centerId:CanonicalId<"center">;localDate:string;startsAtUtc:string;occurrenceKey:string;sessionId:SessionId}|{source:"OCCURRENCE_RESOLVER";status:OccurrenceResolutionStatus;runningClassId:RunningClassId;centerId:CanonicalId<"center">;localDate:string;startsAtUtc:string|null;occurrenceKey:string;sessionId:null};

export class ProjectedCompletionScheduleReader{
  private readonly sessions:SessionService;private readonly resolver:OccurrenceResolver;
  constructor(private readonly db:D1Database){this.sessions=new SessionService(db);this.resolver=new OccurrenceResolver(db);}
  async getSchedule(runningClassId:RunningClassId):Promise<ProjectedCompletionSchedule>{const row=await this.db.prepare(`SELECT rc.id running_class_id,rc.center_id,rc.weekday_iso,c.time_zone FROM running_classes rc JOIN centers c ON c.id=rc.center_id WHERE rc.id=?`).bind(runningClassId).first<ScheduleRow>();if(!row)deliveryNotFound("Running Class");return{runningClassId:parseCanonicalId<"running_class">(row.running_class_id),centerId:parseCanonicalId<"center">(row.center_id),weekdayIso:row.weekday_iso,timeZone:row.time_zone};}
  localDateAtInstant(schedule:ProjectedCompletionSchedule,effectiveInstant:string):string{const at=canonicalInstant(effectiveInstant,"effectiveInstant"),parts=new Intl.DateTimeFormat("en-CA",{timeZone:schedule.timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(at)),part=(type:Intl.DateTimeFormatPartTypes)=>parts.find(item=>item.type===type)?.value;if(!part("year")||!part("month")||!part("day"))throw new Error("Center local date could not be resolved");return`${part("year")}-${part("month")}-${part("day")}`;}
  async resolveDated(runningClassId:RunningClassId,localDate:string,effectiveInstant:string):Promise<ProjectedCompletionDatedOccurrence>{canonicalInstant(effectiveInstant,"effectiveInstant");const session=await this.sessions.findRecurring(runningClassId,localDate);if(session)return{source:"MATERIALIZED_SESSION",status:session.status,runningClassId,centerId:session.centerId,localDate:session.localDate,startsAtUtc:session.scheduledStartsAt,occurrenceKey:`${runningClassId}:${session.localDate}`,sessionId:session.id};const occurrence=await this.resolver.resolve({runningClassId,localDate,asOfEffectiveInstant:effectiveInstant});return{source:"OCCURRENCE_RESOLVER",status:occurrence.status,runningClassId,centerId:occurrence.centerId,localDate:occurrence.localDate,startsAtUtc:occurrence.utcInterval?.startsAt??null,occurrenceKey:occurrence.occurrenceKey,sessionId:null};}
}
