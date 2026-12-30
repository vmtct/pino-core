/** PAP-3177, WFM-DUTY. Operational ownership projection; read-only and
 * unmounted until command ACL, persistence and atomic source recheck land.
 * Participation provides actual visits and positive dated class evidence.
 * Delivery resolves recurring occurrences; Workforce resolves their assigned
 * canonical shift. No wall-clock-only classification or Center-wide fallback.
 */
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {OccurrenceResolver} from "../../delivery/application/occurrence-resolver";
import {StationShiftVisitEvidenceReader,type VisitClassEvidence} from "../../participation/application/station-shift-visit-evidence-reader";
import {learnerCheckoutFact,resolveStationVisitAttribution,type StationVisitCandidate,type StationVisitEvidence,type StationLearnerVisit} from "../domain/station-shift-learner";
import type {StationFact,StationShiftScope} from "../domain/station-shift";

type ClassOccurrence=Readonly<{classId:string;workDate:string;startsLocal:string;endsLocal:string}>;
type ShiftCandidateRow=Readonly<{class_id:string;work_date:string;center_id:string;shift_template_id:string;start_local_time:string;end_local_time:string}>;
const keyOf=(classId:string,workDate:string)=>JSON.stringify([classId,workDate]);
export const STATION_SHIFT_CLASS_OWNERS_SQL=`
WITH requested AS (
 SELECT DISTINCT json_extract(j.value,'$.classId') class_id,json_extract(j.value,'$.workDate') work_date
 FROM json_each(?) j
)
SELECT DISTINCT q.class_id,q.work_date,a.center_id,a.shift_template_id,t.start_local_time,t.end_local_time
 FROM requested q
 JOIN workforce_running_class_responsibilities r ON r.running_class_id=q.class_id AND r.status='ACTIVE'
 JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id AND a.work_date=q.work_date AND a.status='ACTIVE'
 JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
 JOIN workforce_staff_members m ON m.id=a.staff_member_id AND m.status='active'
 WHERE a.center_id=? AND (t.scope_type='GLOBAL' OR (t.scope_type='CENTER' AND t.center_id=a.center_id))
 ORDER BY q.class_id,q.work_date,a.shift_template_id`;

export class StationShiftLearnerProjection {
  constructor(private readonly db:D1Database,
    private readonly reader:Pick<StationShiftVisitEvidenceReader,"read">=new StationShiftVisitEvidenceReader(db),
    private readonly occurrences:Pick<OccurrenceResolver,"resolve">=new OccurrenceResolver(db)){}
  async observe(scope:StationShiftScope,now:string):Promise<StationVisitEvidence>{
    const unavailable={scope,observedAt:now,complete:false,visits:[]} as const;
    try{
      const active=await this.db.prepare(`SELECT t.id FROM workforce_shift_templates t JOIN centers c ON c.id=? AND c.status='active'
       WHERE t.id=? AND t.status='ACTIVE' AND (t.scope_type='GLOBAL' OR (t.scope_type='CENTER' AND t.center_id=c.id))`).bind(scope.centerId,scope.shiftTemplateId).first<{id:string}>();
      if(!active)return unavailable;
      const evidence=await this.reader.read(scope.centerId,scope.workDate,now);
      if(!evidence.complete||evidence.classes.length>10000)return unavailable;
      const classesByVisit=new Map<string,VisitClassEvidence[]>();
      const projections=new Map<string,ClassOccurrence|null>();
      const recurring=new Map<string,VisitClassEvidence>();
      for(const row of evidence.classes){
        const list=classesByVisit.get(row.visit_id)??[];list.push(row);classesByVisit.set(row.visit_id,list);
        if(row.class_id&&row.source==="RECURRING_PLACEMENT")recurring.set(keyOf(row.class_id,row.work_date),row);
      }
      // Cap source workload; no silent truncated roster and no per-learner fanout.
      if(recurring.size>250)return unavailable;
      for(const [key,row] of recurring){
        if(!row.class_id)return unavailable;
        const resolved=await this.occurrences.resolve({runningClassId:parseCanonicalId<"running_class">(row.class_id),localDate:row.work_date,asOfEffectiveInstant:now});
        if(resolved.centerId!==scope.centerId)return unavailable;
        if(resolved.status!=="PROJECTED"){projections.set(key,null);continue;}
        if(!resolved.localInterval)return unavailable;
        projections.set(key,{classId:row.class_id,workDate:row.work_date,startsLocal:resolved.localInterval.startsAt.slice(11,16),endsLocal:resolved.localInterval.endsAt.slice(11,16)});
      }
      const ownerRequest=new Map<string,{classId:string;workDate:string}>();
      for(const row of evidence.classes)if(row.class_id)ownerRequest.set(keyOf(row.class_id,row.work_date),{classId:row.class_id,workDate:row.work_date});
      if(ownerRequest.size>500)return unavailable;
      const owners=(await this.db.prepare(STATION_SHIFT_CLASS_OWNERS_SQL).bind(JSON.stringify([...ownerRequest.values()]),scope.centerId).all<ShiftCandidateRow>()).results;
      const ownerByClass=new Map<string,ShiftCandidateRow[]>();
      for(const row of owners){const key=keyOf(row.class_id,row.work_date),list=ownerByClass.get(key)??[];list.push(row);ownerByClass.set(key,list);}
      const arrivalById=new Map(evidence.arrivals.map(row=>[row.id,row]));
      const receipts=(await this.db.prepare(`SELECT b.visit_id,b.visit_version,b.work_date,b.shift_template_id FROM workforce_station_visit_receipts b
        JOIN student_visits v ON v.id=b.visit_id WHERE b.center_id=? AND (v.checked_out_at IS NULL OR b.work_date=?) ORDER BY b.visit_id LIMIT 2001`)
        .bind(scope.centerId,scope.workDate).all<{visit_id:string;visit_version:number;work_date:string;shift_template_id:string}>());
      if(!receipts.success||receipts.results.length>2000)return unavailable;
      const recorded=new Map(receipts.results.map(r=>[r.visit_id,r]));

      const visits:StationLearnerVisit[]=evidence.visits.map(visit=>{
        const arrival=arrivalById.get(visit.id);const candidates:(StationVisitCandidate|null)[]=[];
        for(const row of classesByVisit.get(visit.id)??[]){
          if(!row.class_id){candidates.push(null);continue;}
          const key=keyOf(row.class_id,row.work_date);
          const occurrence=row.source==="REGISTRATION"
            ? row.session_starts_local&&row.session_ends_local
              ? {classId:row.class_id,workDate:row.work_date,startsLocal:row.session_starts_local.slice(11,16),endsLocal:row.session_ends_local.slice(11,16)}
              : undefined
            : projections.get(key);
          // EXCLUDED/NO_OCCURRENCE recurring placement is not a scheduled class;
          // unavailable projection (undefined) is not an empty positive source.
          if(occurrence===null)continue;
          if(!occurrence){candidates.push(null);continue;}
          const ownerRows=(ownerByClass.get(key)??[]).filter(owner=>owner.start_local_time<=occurrence.startsLocal&&owner.end_local_time>=occurrence.endsLocal);
          if(!ownerRows.length){candidates.push(null);continue;}
          for(const owner of ownerRows)candidates.push({scope:{centerId:owner.center_id,shiftTemplateId:owner.shift_template_id,workDate:owner.work_date},source:row.source,classId:row.class_id,startsLocal:owner.start_local_time,endsLocal:owner.end_local_time});
        }
        const attribution=arrival?resolveStationVisitAttribution({centerId:visit.center_id,arrivalDate:arrival.localDate,arrivalLocalTime:arrival.localTime,candidates}):{status:"UNRESOLVED" as const};
        const receipt=recorded.get(visit.id);
        if(receipt){
          const recordedScope={centerId:scope.centerId,shiftTemplateId:receipt.shift_template_id,workDate:receipt.work_date};
          const valid=(visit.version===receipt.visit_version||(visit.checked_out_at!==null&&visit.version===receipt.visit_version+1))&&arrival?.localDate===receipt.work_date&&!visit.source_registration_id&&
            (!candidates.length||(attribution.status==="EXACT"&&attribution.scope.shiftTemplateId===receipt.shift_template_id));
          return {id:visit.id,centerId:visit.center_id,checkedInAt:visit.checked_in_at,checkedOutAt:visit.checked_out_at,
            attribution:valid?{status:"EXACT",scope:recordedScope,source:"RECORDED"}:{status:"AMBIGUOUS"}};
        }
        const offRoster=arrival&&!candidates.length&&!visit.source_registration_id&&!visit.checked_out_at
          ? {version:visit.version,date:arrival.localDate,time:arrival.localTime}:undefined;

        return {id:visit.id,centerId:visit.center_id,checkedInAt:visit.checked_in_at,checkedOutAt:visit.checked_out_at,...(offRoster?{offRoster}:{}),attribution};
      });
      return {scope,observedAt:now,complete:true,visits};
    }catch{return unavailable;}
  }
  async fact(scope:StationShiftScope,now:string):Promise<StationFact>{return learnerCheckoutFact(scope,now,await this.observe(scope,now));}
}
