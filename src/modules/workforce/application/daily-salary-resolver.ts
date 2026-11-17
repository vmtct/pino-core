import type { CenterId } from "../../center/domain/center";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { observedAll, observedFirst, type PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";
import { WorkforceEffectiveWorkWindowService,projectEffectiveWorkWindow,type AssignmentTimingRow,type SessionTimingRow } from "./effective-work-window-service";
import {
  calculateDailySalary, type SalaryAssignment, type SalaryDay, type SalaryPresence, type SalaryRate,
} from "../domain/daily-salary";

interface ShiftRow {id:string;status:"ACTIVE"|"CANCELLED";coverage_mode:SalaryAssignment["coverageMode"];coverage_source_json:string|null}
interface PresenceRow {
  id:string;assignment_id:string|null;status:"OPEN"|"CLOSED";
  check_in_at:string;check_out_at:string|null;
  correction_id:string|null;corrected_check_in_at:string|null;corrected_check_out_at:string|null;
}
interface RateRow {id:string;effective_from:string;amount_minor:number;version:number}
interface SourceSessionRow {id:string;status:string}

/**
 * Read-only Staff × Center × work_date projection from existing truth tables.
 * PAP-801 owns private API, materialized ledger, audit and overrides.
 */
export class WorkforceDailySalaryResolver {
  constructor(private readonly db:D1Database,private readonly readSet?:PayrollSourceReadSet) {}
  async resolve(staffId:CanonicalId<"staff_member">,centerId:CenterId,workDate:string):Promise<SalaryDay>{
    const center=await observedFirst<{time_zone:string}>(this.db,this.readSet,{sql:"SELECT time_zone FROM centers WHERE id=?",columns:["time_zone"]},[centerId]);
    if(!center)throw new Error("DAILY_SALARY_CENTER_UNAVAILABLE");
    const [assignmentsRaw,presenceRaw,rate]=await Promise.all([
      observedAll<ShiftRow>(this.db,this.readSet,{sql:
        "SELECT a.id,a.status,a.coverage_mode,a.coverage_source_json "+
        "FROM workforce_shift_assignments a "+
        "WHERE a.staff_member_id=? AND a.center_id=? AND a.work_date=? "+
        "AND (a.status='ACTIVE' OR EXISTS(SELECT 1 FROM workforce_timekeeping_sessions t "+
        "WHERE t.assignment_id=a.id AND t.staff_member_id=? AND t.center_id=? AND t.work_date=?)) "+
        "ORDER BY a.id",columns:["id","status","coverage_mode","coverage_source_json"]},[staffId,centerId,workDate,staffId,centerId,workDate]),
      observedAll<PresenceRow>(this.db,this.readSet,{sql:
        "SELECT t.id,t.assignment_id,t.status,t.check_in_at,t.check_out_at,"+
        "c.id correction_id,c.corrected_check_in_at,c.corrected_check_out_at "+
        "FROM workforce_timekeeping_sessions t "+
        "LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=t.id "+
        "AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id) "+
        "WHERE t.staff_member_id=? AND t.center_id=? AND t.work_date=? ORDER BY t.id",columns:["id","assignment_id","status","check_in_at","check_out_at","correction_id","corrected_check_in_at","corrected_check_out_at"]},[staffId,centerId,workDate]),
      observedFirst<RateRow>(this.db,this.readSet,{sql:
        "SELECT id,effective_from,amount_minor,version FROM workforce_staff_compensation_history "+
        "WHERE staff_member_id=? AND effective_from<=? ORDER BY effective_from DESC,id DESC LIMIT 1",columns:["id","effective_from","amount_minor","version"]},[staffId,workDate]),
    ]);
    const effective=new WorkforceEffectiveWorkWindowService(this.db,this.readSet);
    const assignments:SalaryAssignment[]=[];
    for(const row of assignmentsRaw.results){
      const coverage=await effective.resolve(row.id as CanonicalId<"shift_assignment">);
      // Frozen classroom source cannot silently pay a cancelled or removed session.
      const sources=sourceSessionIds(row.coverage_source_json);
      let valid=true;
      if(sources.length){
        const records=await observedAll<SourceSessionRow>(this.db,this.readSet,{sql:"SELECT id,status FROM sessions WHERE id IN ("+
          sources.map(()=>"?").join(",")+")",columns:["id","status"]},sources);
        const found=new Map(records.results.map(x=>[x.id,x.status]));
        valid=sources.every(id=>found.get(id)==="SCHEDULED"||found.get(id)==="DELIVERED");
      }
      assignments.push({
        id:row.id,status:row.status,coverageMode:row.coverage_mode,
        reconciliationRequired:coverage.reconciliationRequired||!valid,
        windows:coverage.windows.map(x=>({
          startsLocal:x.startsLocal,endsLocal:x.endsLocal,sourceIds:x.sourceIds,
        })),
      });
    }
    const sessions:SalaryPresence[]=presenceRaw.results.map(row=>({
      id:row.id,assignmentId:row.assignment_id,status:row.status,
      checkInAt:row.corrected_check_in_at??row.check_in_at,
      checkOutAt:row.corrected_check_out_at??row.check_out_at,correctionId:row.correction_id,
    }));
    const hourlyRate:SalaryRate|null=rate?{
      id:rate.id,effectiveFrom:rate.effective_from,version:rate.version,amountMinor:rate.amount_minor,
    }:null;
    return calculateDailySalary({
      staffMemberId:staffId,centerId,workDate,timeZone:center.time_zone,
      assignments,sessions,hourlyRate,
    });
  }
  /** Candidate range projection: read scoped sources once; use the same canonical calculator. */
  async resolveRange(staffId:CanonicalId<"staff_member">,centerId:CenterId,startDate:string,endDate:string,workDates:readonly string[]):Promise<SalaryDay[]>{
    const span=(Date.parse(endDate+"T00:00:00Z")-Date.parse(startDate+"T00:00:00Z"))/86400000+1;
    if(!Number.isInteger(span)||span<1||span>366||new Set(workDates).size!==workDates.length||workDates.some(d=>!/^\d{4}-\d{2}-\d{2}$/.test(d)||d<startDate||d>endDate))throw Error("DAILY_SALARY_RANGE_INVALID");
    const scope=[staffId,centerId,startDate,endDate];
    const selected="a.staff_member_id=? AND a.center_id=? AND a.work_date BETWEEN ? AND ?";
    const active=" AND (a.status='ACTIVE' OR EXISTS(SELECT 1 FROM workforce_timekeeping_sessions t WHERE t.assignment_id=a.id AND t.staff_member_id=a.staff_member_id AND t.center_id=a.center_id AND t.work_date=a.work_date))";
    const [center,assignments,presence,rates,roles,frozen]=await Promise.all([
      observedFirst<{time_zone:string}>(this.db,this.readSet,{sql:"SELECT time_zone FROM centers WHERE id=?",columns:["time_zone"]},[centerId]),
      observedAll<ShiftRow&AssignmentTimingRow>(this.db,this.readSet,{sql:"SELECT a.id,a.status,a.work_date,a.shift_template_id,a.time_basis,a.coverage_mode,a.effective_start_local,a.effective_end_local,a.coverage_source_json,t.start_local_time,t.end_local_time FROM workforce_shift_assignments a JOIN workforce_shift_templates t ON t.id=a.shift_template_id WHERE "+selected+active+" ORDER BY a.work_date,a.id",
        columns:["id","status","work_date","shift_template_id","time_basis","coverage_mode","effective_start_local","effective_end_local","coverage_source_json","start_local_time","end_local_time"]},scope),
      observedAll<PresenceRow&{work_date:string}>(this.db,this.readSet,{sql:"SELECT t.work_date,t.id,t.assignment_id,t.status,t.check_in_at,t.check_out_at,c.id correction_id,c.corrected_check_in_at,c.corrected_check_out_at FROM workforce_timekeeping_sessions t LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=t.id AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id) WHERE t.staff_member_id=? AND t.center_id=? AND t.work_date BETWEEN ? AND ? ORDER BY t.work_date,t.id",
        columns:["work_date","id","assignment_id","status","check_in_at","check_out_at","correction_id","corrected_check_in_at","corrected_check_out_at"]},scope),
      observedAll<RateRow>(this.db,this.readSet,{sql:"SELECT id,effective_from,amount_minor,version FROM workforce_staff_compensation_history WHERE staff_member_id=? AND effective_from<=? AND (effective_from>=? OR id=(SELECT id FROM workforce_staff_compensation_history WHERE staff_member_id=? AND effective_from<? ORDER BY effective_from DESC,id DESC LIMIT 1)) ORDER BY effective_from DESC,id DESC",
        columns:["id","effective_from","amount_minor","version"]},[staffId,endDate,startDate,staffId,startDate]),
      observedAll<SessionTimingRow&{assignment_id:string}>(this.db,this.readSet,{sql:"SELECT a.id assignment_id,s.id,s.scheduled_starts_local,s.scheduled_ends_local,s.status FROM workforce_shift_assignments a JOIN workforce_shift_role_assignments r ON r.shift_assignment_id=a.id JOIN sessions s ON s.id=r.target_id WHERE "+selected+active+" AND r.status='ACTIVE' AND r.role_type='TEACHER' ORDER BY a.id,s.scheduled_starts_local,s.scheduled_ends_local,s.id",
        columns:["assignment_id","id","scheduled_starts_local","scheduled_ends_local","status"]},scope),
      observedAll<SourceSessionRow>(this.db,this.readSet,{sql:"SELECT DISTINCT s.id,s.status FROM workforce_shift_assignments a JOIN json_each(CASE WHEN json_valid(a.coverage_source_json) THEN a.coverage_source_json ELSE '{}' END,'$.sessionIds') j JOIN sessions s ON s.id=j.value WHERE "+selected+active+" AND j.type='text' ORDER BY s.id",
        columns:["id","status"]},scope),
    ]);
    if(!center)throw Error("DAILY_SALARY_CENTER_UNAVAILABLE");
    const frozenStatus=new Map(frozen.results.map(x=>[x.id,x.status]));
    return workDates.map(workDate=>{
      const dayAssignments:SalaryAssignment[]=assignments.results.filter(a=>a.work_date===workDate).map(a=>{
        const coverage=projectEffectiveWorkWindow(a.id as CanonicalId<"shift_assignment">,a,roles.results.filter(r=>r.assignment_id===a.id));
        const valid=sourceSessionIds(a.coverage_source_json).every(id=>frozenStatus.get(id)==="SCHEDULED"||frozenStatus.get(id)==="DELIVERED");
        return {id:a.id,status:a.status,coverageMode:a.coverage_mode,reconciliationRequired:coverage.reconciliationRequired||!valid,
          windows:coverage.windows.map(x=>({startsLocal:x.startsLocal,endsLocal:x.endsLocal,sourceIds:x.sourceIds}))};
      });
      const sessions:SalaryPresence[]=presence.results.filter(p=>p.work_date===workDate).map(p=>({
        id:p.id,assignmentId:p.assignment_id,status:p.status,checkInAt:p.corrected_check_in_at??p.check_in_at,checkOutAt:p.corrected_check_out_at??p.check_out_at,correctionId:p.correction_id}));
      const rate=rates.results.find(r=>r.effective_from<=workDate);
      const hourlyRate:SalaryRate|null=rate?{id:rate.id,effectiveFrom:rate.effective_from,version:rate.version,amountMinor:rate.amount_minor}:null;
      return calculateDailySalary({staffMemberId:staffId,centerId,workDate,timeZone:center.time_zone,assignments:dayAssignments,sessions,hourlyRate});
    });
  }
}
function sourceSessionIds(value:string|null):string[]{
  if(!value)return [];
  let parsed:unknown;
  try{parsed=JSON.parse(value);}catch{return [];}
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return [];
  const data=parsed as Record<string,unknown>;
  if(!Array.isArray(data.sessionIds))return [];
  return [...new Set(data.sessionIds.filter((id):id is string=>typeof id==="string"))].sort();
}
