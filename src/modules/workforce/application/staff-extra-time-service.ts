import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { WorkforceDailySalaryResolver } from "./daily-salary-resolver";
import { projectEffectiveWorkWindow, type AssignmentTimingRow, type SessionTimingRow } from "./effective-work-window-service";

type StaffId=CanonicalId<"staff_member">;
type AssignmentId=CanonicalId<"shift_assignment">;
export interface ExtraTimeRequest {
  id:string;centerId:CenterId;staffMemberId:StaffId;assignmentId:AssignmentId;
  workDate:string;startAt:string;endAt:string;reason:string;
  status:"PENDING"|"WITHDRAWN"|"APPROVED"|"REJECTED";createdAt:string;createdByUserId:string;
  review: {type:"APPROVED"|"REJECTED";reason:string;approvedStartAt:string|null;
    approvedEndAt:string|null;reviewedAt:string}|null;
}
interface Row {
  id:string;center_id:string;staff_member_id:string;assignment_id:string;
  work_date:string;requested_start_at:string;requested_end_at:string;
  reason:string;status:"PENDING"|"WITHDRAWN";created_at:string;
  created_by_user_id:string;idempotency_key:string;
  review_type?:"APPROVED"|"REJECTED"|null;review_reason?:string|null;
  approved_start_at?:string|null;approved_end_at?:string|null;reviewed_at?:string|null;
}
export interface ExtraTimeCreateInput {
  centerId:CenterId;assignmentId:AssignmentId;workDate:string;
  startAt:string;endAt:string;reason:string;
}
export class StaffExtraTimeRequestService {
  constructor(
    private readonly db:D1Database,
    private readonly access:Pick<AccessService,"authorize">,
    private readonly clock:()=>Date=()=>new Date(),
  ){}
  async list(principal:AccessPrincipal,centerId:CenterId,workDate?:string,
    limit=50,offset=0):Promise<{data:ExtraTimeRequest[];total:number;nextOffset:number|null}>{
    const staffId=await this.authorize(principal,centerId,false);
    if(workDate!==undefined&&!isDate(workDate))invalid();
    if(!Number.isSafeInteger(limit)||limit<1||limit>100||
      !Number.isSafeInteger(offset)||offset<0||offset>1_000_000)invalid();
    const where="staff_member_id=? AND center_id=?"+(workDate?" AND work_date=?":"");
    const bind=[staffId,centerId,...(workDate?[workDate]:[])];
    const [rows,count]=await Promise.all([
      this.db.prepare("SELECT r.*,d.decision review_type,d.reason review_reason,"+
        "d.approved_start_at,d.approved_end_at,d.reviewed_at "+
        "FROM payroll_extra_time_requests r LEFT JOIN payroll_extra_time_decisions d ON d.request_id=r.id "+
        "WHERE "+where.replaceAll("staff_member_id","r.staff_member_id").replaceAll("center_id","r.center_id").replaceAll("work_date","r.work_date")+
        " ORDER BY r.work_date DESC,r.created_at DESC,r.id DESC LIMIT ? OFFSET ?")
        .bind(...bind,limit,offset).all<Row>(),
      this.db.prepare("SELECT count(*) total FROM payroll_extra_time_requests WHERE "+where)
        .bind(...bind).first<{total:number}>(),
    ]);
    const total=count?.total??0;
    return {data:rows.results.map(project),total,nextOffset:offset+limit<total?offset+limit:null};
  }
  async create(context:RequestContext,principal:AccessPrincipal,input:ExtraTimeCreateInput,key:string):Promise<ExtraTimeRequest>{
    const staffId=await this.authorize(principal,input.centerId,true);
    const reason=typeof input.reason==="string"?input.reason.trim():"";
    if(!isDate(input.workDate)||reason.length<10||reason.length>1000||
      typeof key!=="string"||!/^[a-zA-Z0-9._:-]{8,160}$/.test(key))invalid();
    const start=normalizeInstant(input.startAt,input.workDate);
    const end=normalizeInstant(input.endAt,input.workDate);
    if(end<=start||end-start>12*60*60_000)invalid();
    const previous=await this.findByKey(staffId,key);
    if(previous)return sameRequest(previous,input,staffId,start,end,reason);
    const finalized=await this.db.prepare("SELECT 1 present FROM payroll_staff_settlements"+
      " WHERE center_id=? AND staff_member_id=? AND ? BETWEEN period_start_date AND period_end_date LIMIT 1")
      .bind(input.centerId,staffId,input.workDate).first<{present:number}>();
    if(finalized)conflict("PAYROLL_EXTRA_REQUEST_FINALIZED_LOCK");
    // PAP-3182: strictly validate against effective assigned work envelope and effective corrected closed attendance.
    const assignment=await this.db.prepare(
      "SELECT a.id,a.work_date,a.shift_template_id,a.time_basis,a.coverage_mode,a.effective_start_local,a.effective_end_local,a.coverage_source_json,a.status,t.start_local_time,t.end_local_time "+
      "FROM workforce_shift_assignments a JOIN workforce_shift_templates t ON t.id=a.shift_template_id "+
      "WHERE a.id=? AND a.staff_member_id=? AND a.center_id=? AND a.work_date=?"
    ).bind(input.assignmentId,staffId,input.centerId,input.workDate)
      .first<AssignmentTimingRow & {status:"ACTIVE"|"CANCELLED"}>();
    if(!assignment||assignment.status!=="ACTIVE")conflict("PAYROLL_EXTRA_ASSIGNMENT_INVALID");
    const roleSessions=(await this.db.prepare(
      "SELECT s.id,s.scheduled_starts_local,s.scheduled_ends_local,s.status "+
      "FROM workforce_shift_role_assignments r JOIN sessions s ON s.id=r.target_id "+
      "WHERE r.shift_assignment_id=? AND r.status='ACTIVE' AND r.role_type='TEACHER' "+
      "ORDER BY s.scheduled_starts_local,s.scheduled_ends_local,s.id"
    ).bind(input.assignmentId).all<SessionTimingRow>()).results;
    const effectiveWindow=projectEffectiveWorkWindow(input.assignmentId,assignment,roleSessions);
    if(effectiveWindow.reconciliationRequired||!effectiveWindow.windows.length)
      conflict("PAYROLL_EXTRA_RECONCILIATION_REQUIRED");
    const envIntervals:Array<{start:number;end:number}>=[];
    for(const w of effectiveWindow.windows){
      const ws=toVietnamInstant(w.startsLocal,input.workDate),we=toVietnamInstant(w.endsLocal,input.workDate);
      if(ws===null||we===null||we<=ws)conflict("PAYROLL_EXTRA_RECONCILIATION_REQUIRED");
      envIntervals.push({start:ws,end:we});
    }
    const envelopes=assignment.coverage_mode==="CLASSROOM_TIME"
      ?[{start:Math.min(...envIntervals.map(x=>x.start)),end:Math.max(...envIntervals.map(x=>x.end))}]
      :envIntervals;
    if(overlapsAny(start,end,envelopes))conflict("PAYROLL_EXTRA_OVERLAPS_STANDARD_SHIFT");
    const attendanceRows=(await this.db.prepare(
      "SELECT t.status,t.check_in_at,t.check_out_at,c.corrected_check_in_at,c.corrected_check_out_at "+
      "FROM workforce_timekeeping_sessions t LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=t.id "+
      "AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id) "+
      "WHERE t.staff_member_id=? AND t.center_id=? AND t.work_date=? AND t.assignment_id=?"
    ).bind(staffId,input.centerId,input.workDate,input.assignmentId)
      .all<{status:"OPEN"|"CLOSED";check_in_at:string;check_out_at:string|null;corrected_check_in_at:string|null;corrected_check_out_at:string|null}>()).results;
    if(!attendanceRows.length)conflict("PAYROLL_EXTRA_ATTENDANCE_MISSING");
    if(attendanceRows.some(r=>r.status==="OPEN"||!r.check_out_at))conflict("PAYROLL_EXTRA_ATTENDANCE_OPEN");
    const insideAttendance=attendanceRows.some(r=>{
      const ci=Date.parse(r.corrected_check_in_at??r.check_in_at);
      const co=Date.parse((r.corrected_check_out_at??r.check_out_at)!);
      return Number.isFinite(ci)&&Number.isFinite(co)&&co>ci&&start>=ci&&end<=co;
    });
    if(!insideAttendance)conflict("PAYROLL_EXTRA_OUTSIDE_ATTENDANCE");
    const existing=(await this.db.prepare(
      "SELECT r.status,r.requested_start_at,r.requested_end_at,d.decision,d.approved_start_at,d.approved_end_at "+
      "FROM payroll_extra_time_requests r LEFT JOIN payroll_extra_time_decisions d ON d.request_id=r.id "+
      "WHERE r.staff_member_id=? AND r.center_id=? AND r.assignment_id=? AND r.work_date=? AND r.status='PENDING'"
    ).bind(staffId,input.centerId,input.assignmentId,input.workDate)
      .all<{status:string;requested_start_at:string;requested_end_at:string;decision:string|null;approved_start_at:string|null;approved_end_at:string|null}>()).results;
    const activeExisting=existing
      .filter(r=>r.decision!=="REJECTED")
      .map(r=>({start:Date.parse(r.decision==="APPROVED"?(r.approved_start_at??r.requested_start_at):r.requested_start_at),end:Date.parse(r.decision==="APPROVED"?(r.approved_end_at??r.requested_end_at):r.requested_end_at)}))
      .filter(x=>Number.isFinite(x.start)&&Number.isFinite(x.end)&&x.end>x.start);
    if(overlapsAny(start,end,activeExisting))conflict("PAYROLL_EXTRA_REQUEST_OVERLAP");
    const projection=await new WorkforceDailySalaryResolver(this.db).resolve(staffId,input.centerId,input.workDate);
    if(projection.status==="READY" && overlapsAny(start,end,projection.payableIntervals.map(i=>({start:Date.parse(i.startsAt),end:Date.parse(i.endsAt)}))))
      conflict("PAYROLL_EXTRA_ALREADY_PAID_STANDARD");
    const id=createCanonicalId<"payroll_extra_time_request">(),at=this.clock().toISOString();
    const event=createAuditEvent(context,"PAYROLL_EXTRA_TIME_REQUESTED","payroll_extra_time_request",id,
      {centerId:input.centerId,staffMemberId:staffId,assignmentId:input.assignmentId,workDate:input.workDate},
      {type:"user",id:principal.userId},at);
    try{
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO payroll_extra_time_requests"+
          "(id,center_id,staff_member_id,assignment_id,work_date,requested_start_at,requested_end_at,"+
          "reason,status,created_by_user_id,created_at,idempotency_key)"+
          " VALUES(?,?,?,?,?,?,?,?,'PENDING',?,?,?)")
          .bind(id,input.centerId,staffId,input.assignmentId,input.workDate,
            new Date(start).toISOString(),new Date(end).toISOString(),
            reason,principal.userId,at,key),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    }catch(cause){
      const replay=await this.findByKey(staffId,key);
      if(replay)return sameRequest(replay,input,staffId,start,end,reason);
      writeFailure(cause);
    }
    const row=await this.db.prepare("SELECT * FROM payroll_extra_time_requests WHERE id=?")
      .bind(id).first<Row>();
    if(!row)unavailable();
    return project(row);
  }

  private async authorize(principal:AccessPrincipal,centerId:CenterId,write:boolean):Promise<StaffId>{
    const staffId=principal.staffMemberId;
    if(!staffId)forbidden();
    const scope={centerId,targetStaffMemberId:staffId};
    await this.access.authorize(principal,"payroll.extra_time.view_own",scope);
    if(write)await this.access.authorize(principal,"payroll.extra_time.request",scope);
    return staffId;
  }
  private async findByKey(staffId:StaffId,key:string):Promise<Row|null>{
    return this.db.prepare("SELECT r.*,d.decision review_type,d.reason review_reason,"+
      "d.approved_start_at,d.approved_end_at,d.reviewed_at "+
      "FROM payroll_extra_time_requests r LEFT JOIN payroll_extra_time_decisions d ON d.request_id=r.id "+
      "WHERE r.staff_member_id=? AND r.idempotency_key=?")
      .bind(staffId,key).first<Row>();
  }
}
function project(row:Row):ExtraTimeRequest {
  return {
    id:row.id,centerId:row.center_id as CenterId,staffMemberId:row.staff_member_id as StaffId,
    assignmentId:row.assignment_id as AssignmentId,workDate:row.work_date,
    startAt:row.requested_start_at,endAt:row.requested_end_at,reason:row.reason,
    status:row.review_type??row.status,createdAt:row.created_at,createdByUserId:row.created_by_user_id,
    review:row.review_type?{type:row.review_type,reason:row.review_reason!,
      approvedStartAt:row.approved_start_at??null,approvedEndAt:row.approved_end_at??null,
      reviewedAt:row.reviewed_at!}:null,
  };
}
function sameRequest(row:Row,input:ExtraTimeCreateInput,staffId:StaffId,start:number,end:number,reason:string):ExtraTimeRequest{
  if(row.staff_member_id!==staffId||row.center_id!==input.centerId||row.assignment_id!==input.assignmentId||
    row.work_date!==input.workDate||row.requested_start_at!==new Date(start).toISOString()||
    row.requested_end_at!==new Date(end).toISOString()||row.reason!==reason)
    conflict("PAYROLL_EXTRA_TIME_IDEMPOTENCY_MISMATCH");
  return project(row);
}
function overlapsAny(start:number,end:number,intervals:readonly {start:number;end:number}[]):boolean {
  return intervals.some(interval=>Number.isFinite(interval.start)&&Number.isFinite(interval.end)&&start<interval.end&&end>interval.start);
}
function toVietnamInstant(value:string,workDate:string):number|null{
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)||value.slice(0,10)!==workDate)return null;
  const stamp=value.length===16?value+":00":value;
  const epoch=Date.parse(stamp+"+07:00");
  if(!Number.isFinite(epoch))return null;
  const roundTrip=new Date(epoch+7*60*60_000).toISOString().slice(0,19);
  return roundTrip===stamp?epoch:null;
}
function normalizeInstant(value:string,workDate:string):number {
  if(typeof value!=="string"||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))invalid();
  const stamp=Date.parse(value);
  if(!Number.isFinite(stamp))invalid();
  // Both boundaries must stay within the user's Vietnam local workDate.
  if(new Date(stamp+7*3_600_000).toISOString().slice(0,10)!==workDate)invalid();
  return stamp;
}
function isDate(value:string):boolean {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const y=Number(value.slice(0,4)),m=Number(value.slice(5,7)),d=Number(value.slice(8,10));
  const at=new Date(Date.UTC(y,m-1,d));
  return at.getUTCFullYear()===y&&at.getUTCMonth()===m-1&&at.getUTCDate()===d;
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid own-shift extra-time request",category:"validation",httpStatus:400});
}
function conflict(message:string):never{
  throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
function forbidden():never{
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Authenticated Staff is required",category:"forbidden",httpStatus:403});
}
function unavailable():never{
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Extra-time request store unavailable",category:"infrastructure",httpStatus:503});
}
function writeFailure(cause:unknown):never{
  const s=String(cause);
  if(s.includes("PAYROLL_EXTRA_REQUEST_FINALIZED_LOCK"))conflict("PAYROLL_EXTRA_REQUEST_FINALIZED_LOCK");
  if(s.includes("PAYROLL_EXTRA_REQUEST_OVERLAP"))conflict("PAYROLL_EXTRA_REQUEST_OVERLAP");
  if(s.includes("PAYROLL_EXTRA_SHIFT_MISMATCH")||s.includes("PAYROLL_EXTRA_OUTSIDE_TIMEKEEPING"))
    conflict("PAYROLL_EXTRA_SOURCE_NOT_ELIGIBLE");
  if(s.includes("UNIQUE constraint failed"))conflict("PAYROLL_EXTRA_REQUEST_CONFLICT");
  if(s.includes("CHECK constraint failed"))invalid();
  unavailable();
}
