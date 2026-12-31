import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { WorkforceEffectiveWorkWindowService } from "./effective-work-window-service";
import { observedAll, observedFirst, type PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";

type Source = { staffId:string; centerId:string; assignmentId:string; workDate:string };
type Assignment = { status:string; coverage_mode:string; coverage_source_json:string|null;
  effective_start_local:string|null; effective_end_local:string|null };
type Presence = { id:string; status:string; check_in_at:string; check_out_at:string|null;
  correction_id:string|null; corrected_check_in_at:string|null; corrected_check_out_at:string|null };

function conflict(message:string):never {
  throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
function ineligible():never { return conflict("PAYROLL_EXTRA_SOURCE_NOT_ELIGIBLE"); }
function localInstant(value:string,day:string):number {
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(value) || value.slice(0,10)!==day)
    ineligible();
  return Date.parse(value+"+07:00");
}

/** PAP-3182: exact corrected presence minus the effective assignment envelope.
 * Class gaps and rounded-out standard payable minutes are not extra time.
 * Every source used here is rechecked in the same atomic write batch.
 */
export async function assertExtraTimeSource(
  db:D1Database,readSet:PayrollSourceReadSet,source:Source,start:number,end:number,
):Promise<void> {
  const {staffId,centerId,assignmentId,workDate}=source;
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||
    [start,end].some(t=>new Date(t+7*3_600_000).toISOString().slice(0,10)!==workDate))ineligible();
  const assignment=await observedFirst<Assignment>(db,readSet,{
    sql:"SELECT status,coverage_mode,coverage_source_json,effective_start_local,effective_end_local "+
      "FROM workforce_shift_assignments WHERE id=? AND staff_member_id=? AND center_id=? AND work_date=?",
    columns:["status","coverage_mode","coverage_source_json","effective_start_local","effective_end_local"],
  },[assignmentId,staffId,centerId,workDate]);
  if(!assignment||assignment.status!=="ACTIVE"||
    !["FULL_SHIFT","CUSTOM_RANGE","CLASSROOM_TIME"].includes(assignment.coverage_mode)||
    Boolean(assignment.effective_start_local)!==Boolean(assignment.effective_end_local)||
    (assignment.coverage_mode==="CUSTOM_RANGE"&&!assignment.effective_start_local))ineligible();
  const presence=(await observedAll<Presence>(db,readSet,{
    sql:"SELECT t.id,t.status,t.check_in_at,t.check_out_at,c.id correction_id,"+
      "c.corrected_check_in_at,c.corrected_check_out_at FROM workforce_timekeeping_sessions t "+
      "LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=t.id "+
      "AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id) "+
      "WHERE t.staff_member_id=? AND t.center_id=? AND t.work_date=? AND t.assignment_id=? ORDER BY t.id",
    columns:["id","status","check_in_at","check_out_at","correction_id","corrected_check_in_at","corrected_check_out_at"],
  },[staffId,centerId,workDate,assignmentId])).results;
  const p=presence[0];
  if(presence.length!==1||!p||p.status!=="CLOSED")ineligible();
  const actualStart=Date.parse(p.corrected_check_in_at??p.check_in_at);
  const actualEnd=Date.parse(p.corrected_check_out_at??p.check_out_at??"");
  if(!Number.isFinite(actualStart)||!Number.isFinite(actualEnd)||actualEnd<=actualStart||
    start<actualStart||end>actualEnd)ineligible();
  const projection=await new WorkforceEffectiveWorkWindowService(db,readSet).resolve(
    assignmentId as CanonicalId<"shift_assignment">);
  if(projection.reconciliationRequired||!projection.windows.length||
    (!assignment.effective_start_local&&
      (assignment.coverage_mode==="CLASSROOM_TIME")!==(projection.timeBasis==="TEACHING_SESSIONS")))ineligible();
  if(assignment.coverage_mode==="CLASSROOM_TIME"&&assignment.effective_start_local){
    let ids:unknown;
    try {
      const parsed:unknown=JSON.parse(assignment.coverage_source_json??"null");
      ids=parsed!==null&&typeof parsed==="object"&&!Array.isArray(parsed)
        ?(parsed as Record<string,unknown>).sessionIds:undefined;
    } catch { ineligible(); }
    if(!Array.isArray(ids)||!ids.length||!ids.every(id=>typeof id==="string"&&id.length>0))ineligible();
    const unique=[...new Set(ids as string[])];
    const rows=(await observedAll<{id:string;status:string}>(db,readSet,{
      sql:"SELECT id,status FROM sessions WHERE id IN ("+unique.map(()=>"?").join(",")+")",
      columns:["id","status"],
    },unique)).results;
    if(rows.length!==unique.length||rows.some(row=>!["SCHEDULED","DELIVERED"].includes(row.status)))ineligible();
  }
  assertOutsideAssignmentEnvelope(projection.windows,workDate,start,end);
}

/** Treat a disjoint set of teaching windows as one eligibility envelope, not separate payable windows. */
export function assertOutsideAssignmentEnvelope(
  effectiveWindows:readonly {startsLocal:string;endsLocal:string}[],workDate:string,start:number,end:number,
):void {
  if(!effectiveWindows.length)ineligible();
  const windows=effectiveWindows.map(w=>({start:localInstant(w.startsLocal,workDate),end:localInstant(w.endsLocal,workDate)}));
  if(windows.some(w=>!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.end<=w.start))ineligible();
  const envelopeStart=Math.min(...windows.map(w=>w.start)),envelopeEnd=Math.max(...windows.map(w=>w.end));
  if(start<envelopeEnd&&end>envelopeStart)conflict("PAYROLL_EXTRA_ALREADY_PAID_STANDARD");
}
