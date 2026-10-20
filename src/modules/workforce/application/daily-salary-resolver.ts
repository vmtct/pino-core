import type { CenterId } from "../../center/domain/center";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { WorkforceEffectiveWorkWindowService } from "./effective-work-window-service";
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
  constructor(private readonly db:D1Database) {}
  async resolve(staffId:CanonicalId<"staff_member">,centerId:CenterId,workDate:string):Promise<SalaryDay>{
    const center=await this.db.prepare("SELECT time_zone FROM centers WHERE id=?").bind(centerId)
      .first<{time_zone:string}>();
    if(!center)throw new Error("DAILY_SALARY_CENTER_UNAVAILABLE");
    const [assignmentsRaw,presenceRaw,rate]=await Promise.all([
      this.db.prepare(
        "SELECT a.id,a.status,a.coverage_mode,a.coverage_source_json "+
        "FROM workforce_shift_assignments a "+
        "WHERE a.staff_member_id=? AND a.center_id=? AND a.work_date=? "+
        "AND (a.status='ACTIVE' OR EXISTS(SELECT 1 FROM workforce_timekeeping_sessions t "+
        "WHERE t.assignment_id=a.id AND t.staff_member_id=? AND t.center_id=? AND t.work_date=?)) "+
        "ORDER BY a.id",
      ).bind(staffId,centerId,workDate,staffId,centerId,workDate).all<ShiftRow>(),
      this.db.prepare(
        "SELECT t.id,t.assignment_id,t.status,t.check_in_at,t.check_out_at,"+
        "c.id correction_id,c.corrected_check_in_at,c.corrected_check_out_at "+
        "FROM workforce_timekeeping_sessions t "+
        "LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=t.id "+
        "AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id) "+
        "WHERE t.staff_member_id=? AND t.center_id=? AND t.work_date=? ORDER BY t.id",
      ).bind(staffId,centerId,workDate).all<PresenceRow>(),
      this.db.prepare(
        "SELECT id,effective_from,amount_minor,version FROM workforce_staff_compensation_history "+
        "WHERE staff_member_id=? AND effective_from<=? ORDER BY effective_from DESC,id DESC LIMIT 1",
      ).bind(staffId,workDate).first<RateRow>(),
    ]);
    const effective=new WorkforceEffectiveWorkWindowService(this.db);
    const assignments:SalaryAssignment[]=[];
    for(const row of assignmentsRaw.results){
      const coverage=await effective.resolve(row.id as CanonicalId<"shift_assignment">);
      // Frozen classroom source cannot silently pay a cancelled or removed session.
      const sources=sourceSessionIds(row.coverage_source_json);
      let valid=true;
      if(sources.length){
        const records=await this.db.prepare("SELECT id,status FROM sessions WHERE id IN ("+
          sources.map(()=>"?").join(",")+")").bind(...sources).all<SourceSessionRow>();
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
