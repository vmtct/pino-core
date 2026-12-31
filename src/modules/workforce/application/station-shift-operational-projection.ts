/** PAP-3177: read-only station opening/closing observations using canonical
 * Delivery occurrences, class evidence and Workforce assignment/timekeeping.
 * Unmounted; command must recheck source consistency and actor/ACL on commit.
 */
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {stationClassCandidates} from "../../delivery/application/station-shift-class-candidates";
import {OccurrenceResolver} from "../../delivery/application/occurrence-resolver";
import {readClassDayStatus} from "../../delivery/application/class-day-status";
import {classStationFact,staffStationFact,type OperationalClass,type OperationalStaff,type OperationalWindow} from "../domain/station-shift-operational-facts";
import type {StationFact,StationShiftPhase,StationShiftScope} from "../domain/station-shift";
import {StationShiftLearnerProjection} from "./station-shift-learner-projection";
type WindowRow={id:string;start_local_time:string;end_local_time:string};
type OwnerRow={class_id:string;shift_template_id:string};
type StaffRow={staff_id:string;active_assignment:number;open_session:number;closed_session:number};
export class StationShiftOperationalProjection{
 constructor(private readonly db:D1Database,private readonly occurrences:Pick<OccurrenceResolver,"resolve">=new OccurrenceResolver(db),
  private readonly learners:Pick<StationShiftLearnerProjection,"fact">=new StationShiftLearnerProjection(db)){}
 async observe(scope:StationShiftScope,phase:StationShiftPhase,leaderStaffId:string,now:string):Promise<readonly StationFact[]>{
  const classKey=phase==="OPEN"?"ALL_DUE_CLASSES_OPEN":"ALL_CLASSES_CLOSED",staffKey=phase==="OPEN"?"ALL_ASSIGNED_STAFF_CHECKED_IN":"OTHER_STAFF_CHECKED_OUT";
  const failure:StationFact[]=[{key:classKey,status:"UNAVAILABLE"},{key:staffKey,status:"UNAVAILABLE"}];
  if(phase==="CLOSE")failure.push({key:"ALL_LEARNERS_CHECKED_OUT",status:"UNAVAILABLE"});
  try{
   const q=[scope.centerId,scope.workDate];
   const rows=await this.db.batch([
    this.db.prepare(`SELECT DISTINCT t.id,t.start_local_time,t.end_local_time
      FROM workforce_shift_assignments a JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
      WHERE a.center_id=? AND a.work_date=? AND a.status='ACTIVE'
       AND (t.scope_type='GLOBAL' OR (t.scope_type='CENTER' AND t.center_id=a.center_id))`).bind(...q),
    stationClassCandidates(this.db,scope.centerId,scope.workDate,now),
    this.db.prepare(`SELECT DISTINCT r.running_class_id class_id,a.shift_template_id FROM workforce_running_class_responsibilities r
     JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id AND a.status='ACTIVE'
     WHERE a.center_id=? AND a.work_date=? AND r.status='ACTIVE'`).bind(...q),
    this.db.prepare(`SELECT a.staff_member_id staff_id,
     MAX(CASE WHEN a.status='ACTIVE' THEN 1 ELSE 0 END) active_assignment,
     MAX(CASE WHEN s.status='OPEN' THEN 1 ELSE 0 END) open_session,
     MAX(CASE WHEN s.status='CLOSED' THEN 1 ELSE 0 END) closed_session
     FROM workforce_shift_assignments a LEFT JOIN workforce_timekeeping_sessions s ON s.assignment_id=a.id
       AND s.center_id=a.center_id AND s.staff_member_id=a.staff_member_id AND s.work_date=a.work_date
     WHERE a.center_id=? AND a.work_date=? AND a.shift_template_id=?
     GROUP BY a.staff_member_id`).bind(...q,scope.shiftTemplateId),
    this.db.prepare(`SELECT s.id FROM workforce_timekeeping_sessions s WHERE s.center_id=? AND s.status='OPEN' AND s.assignment_id IS NULL LIMIT 1`).bind(scope.centerId)
   ]);
   if(rows.length!==5||rows.some(r=>!r.success))return failure;
   const windowRows=rows[0]?.results as WindowRow[]|undefined,classRows=rows[1]?.results as {id:string}[]|undefined;
   const ownerRows=rows[2]?.results as OwnerRow[]|undefined,staffRows=rows[3]?.results as StaffRow[]|undefined;
   if(!windowRows||!classRows||!ownerRows||!staffRows||classRows.length>250)return failure;
   const windows:OperationalWindow[]=windowRows.map(r=>({id:r.id,startsLocal:r.start_local_time,endsLocal:r.end_local_time}));
   const byClass=new Map<string,string[]>();
   for(const row of ownerRows){const list=byClass.get(row.class_id)??[];list.push(row.shift_template_id);byClass.set(row.class_id,list);}
   const classes:OperationalClass[]=[];
   // Bounded once per class, never one resolver request per learner.
   for(const row of classRows){
    const o=await this.occurrences.resolve({runningClassId:parseCanonicalId<"running_class">(row.id),localDate:scope.workDate,asOfEffectiveInstant:now});
    if(o.centerId!==scope.centerId)return failure;
    if(o.status!=="PROJECTED")continue;
    if(!o.localInterval||!o.utcInterval)return failure;
    classes.push({classId:row.id,startsLocal:o.localInterval.startsAt.slice(11,16),endsLocal:o.localInterval.endsAt.slice(11,16),
     startsAt:o.utcInterval.startsAt,ownerShiftIds:byClass.get(row.id)??[],opened:false,closed:false});
   }
   const statuses=await readClassDayStatus(this.db,scope.centerId,scope.workDate,classes.map(c=>c.classId));
   const actual=classes.map(c=>{const status=statuses.get(c.classId);return {...c,opened:!!status&&status.openedAt<=now,closed:!!status?.closedAt&&status.closedAt<=now};});
   const staff:OperationalStaff[]=staffRows.map(r=>({staffId:r.staff_id,activeAssignment:r.active_assignment===1,openSession:r.open_session===1,closedSession:r.closed_session===1}));
   const facts:StationFact[]=[classStationFact({shiftId:scope.shiftTemplateId,phase,now,windows,classes:actual,complete:true}),
    staffStationFact({phase,leaderStaffId,staff,unscopedOpen:(rows[4]?.results.length??0)>0,complete:true})];
   if(phase==="CLOSE")facts.push(await this.learners.fact(scope,now));
   return facts;
  }catch{return failure;}
 }
}
