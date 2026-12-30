/** Participation-owned bounded evidence read for PAP-3177. No writes or actor
 * authorization here. Caller must authorize the exact Center before invoking.
 * The WorkDate is the local date in the actual Center timezone, not UTC date.
 */
import {localWindowToUtc,canonicalInstant} from "../../delivery/domain/occurrence";
import {addLocalDays} from "../../../platform/time/pino-calendar";

export type VisitEvidenceRow=Readonly<{id:string;student_profile_id:string;center_id:string;checked_in_at:string;checked_out_at:string|null;source_registration_id:string|null;version:number}>;
export type VisitArrival=Readonly<{id:string;localDate:string;localTime:string}>;
export type VisitClassEvidence=Readonly<{
  visit_id:string;source:"REGISTRATION"|"RECURRING_PLACEMENT";class_id:string|null;
  work_date:string;session_starts_local:string|null;session_ends_local:string|null;
}>;

export function stationVisitArrival(row:VisitEvidenceRow,timeZone:string):VisitArrival {
  canonicalInstant(row.checked_in_at);
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(row.checked_in_at));
  const part=(kind:Intl.DateTimeFormatPartTypes)=>parts.find(p=>p.type===kind)?.value??"";
  return {id:row.id,localDate:part("year")+"-"+part("month")+"-"+part("day"),localTime:part("hour")+":"+part("minute")};
}

/** Includes every currently-open visit (even earlier work dates), plus visits
 * opened during the target local date. Limit is a fail-closed bound, not paging
 * that could accidentally omit a live learner. Source guards will be rechecked
 * atomically by the command service before allowing any station transition.
 */
export class StationShiftVisitEvidenceReader{
  constructor(private readonly db:D1Database){}
  async read(centerId:string,workDate:string,now:string):Promise<{
    complete:boolean;timeZone:string;visits:readonly VisitEvidenceRow[];arrivals:readonly VisitArrival[];classes:readonly VisitClassEvidence[];
  }>{
    canonicalInstant(now);
    const center=await this.db.prepare("SELECT time_zone FROM centers WHERE id=? AND status='active'").bind(centerId).first<{time_zone:string}>();
    if(!center)return {complete:false,timeZone:"",visits:[],arrivals:[],classes:[]};
    const timeZone=center.time_zone;
    const start=localWindowToUtc(workDate,"00:00","00:01",timeZone).utcInterval.startsAt;
    const end=localWindowToUtc(addLocalDays(workDate,1),"00:00","00:01",timeZone).utcInterval.startsAt;
    const rows=(await this.db.prepare("SELECT id,student_profile_id,center_id,checked_in_at,checked_out_at,source_registration_id,version FROM student_visits WHERE center_id=? AND (checked_in_at<=? OR checked_out_at IS NULL) AND (checked_out_at IS NULL OR checked_out_at>? OR (checked_in_at>=? AND checked_in_at<?)) ORDER BY id LIMIT 2001").bind(centerId,now,now,start,end).all<VisitEvidenceRow>()).results;
    if(rows.length>2000||rows.some(row=>row.checked_in_at>now))return {complete:false,timeZone,visits:[],arrivals:[],classes:[]};
    const arrivals=rows.map(row=>stationVisitArrival(row,timeZone));
    // Source registration is stronger than planned placement; no fallback when
    // a registration exists but cannot be matched to the exact learner/session.
    // Recurring placement is a positive dated roster candidate, not attendance.
    const classes=(await this.db.prepare(STATION_VISIT_CLASS_EVIDENCE_SQL).bind(JSON.stringify(arrivals),centerId,now).all<VisitClassEvidence>()).results;
    if(classes.length>10000)return {complete:false,timeZone,visits:[],arrivals:[],classes:[]};
    return {complete:true,timeZone,visits:rows,arrivals,classes};
  }
}
export const STATION_VISIT_CLASS_EVIDENCE_SQL=`
WITH requested AS (
 SELECT json_extract(j.value,'$.id') visit_id,json_extract(j.value,'$.localDate') work_date
 FROM json_each(?) j
), scoped AS (
 SELECT v.*,q.work_date FROM requested q JOIN student_visits v ON v.id=q.visit_id WHERE v.center_id=? AND v.checked_in_at<=?
)
SELECT v.id visit_id,'REGISTRATION' source,s.running_class_id class_id,v.work_date,
       s.scheduled_starts_local session_starts_local,s.scheduled_ends_local session_ends_local
 FROM scoped v
 LEFT JOIN registrations r ON r.id=v.source_registration_id AND r.resolved_student_profile_id=v.student_profile_id
   AND r.status='CONFIRMED'
 LEFT JOIN sessions s ON s.id=r.session_id AND s.center_id=v.center_id AND s.local_date=v.work_date AND s.status<>'CANCELLED'
 WHERE v.source_registration_id IS NOT NULL
UNION ALL
SELECT v.id,'RECURRING_PLACEMENT',rc.id,v.work_date,NULL,NULL
 FROM scoped v JOIN subscriptions sub ON sub.student_profile_id=v.student_profile_id
   AND sub.center_id=v.center_id AND sub.lifecycle='ACTIVE' AND sub.service_starts_on<=v.work_date
 JOIN enrollments e ON e.subscription_id=sub.id AND e.effective_from_local_date<=v.work_date
   AND (e.effective_until_exclusive_local_date IS NULL OR v.work_date<e.effective_until_exclusive_local_date)
 JOIN running_classes rc ON rc.id=e.running_class_id AND rc.center_id=v.center_id AND rc.path_program_id=sub.path_program_id
 WHERE v.source_registration_id IS NULL
 ORDER BY 1,2,3 LIMIT 10001`;
