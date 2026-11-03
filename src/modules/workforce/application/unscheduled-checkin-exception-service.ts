// PAP-1202: canonical Operating Cycle read fence; business semantics unchanged.
import { GLOBAL_WEEK_REGISTRATION_OPEN_SQL } from "../../operating-cycle/application/global-week-registration-contract";
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import type { TermWeekId } from "../../operating-cycle/domain/operating-cycle";
import { validateCenterTimeZone } from "../../center/domain/center";
import { parseShiftCoverageSource, type StaffShiftAssignment } from "../domain/shift-operations";
import type { CenterTimeContextProvider } from "../domain/timekeeping";
import type { UnscheduledCheckInReplay, UnscheduledCheckInRequest, UnscheduledCheckInRequestId, UnscheduledCheckInSelfState } from "../domain/unscheduled-checkin-exception";
import type { ActiveStaffProvider, WorkforceShiftAuthorizer } from "./shift-operations-service";
import type { WorkforceWeekControlService, WorkforceWindowDecision } from "./workforce-week-control-service";
import { prepareCanonicalAssignmentCreate } from "./shift-assignment-write-authority";

interface RequestRow { id:string;staff_member_id:string;center_id:string;work_date:string;reason:string;status:"REQUESTED"|"APPROVED"|"DECLINED"|"CANCELLED";requested_at:string;requested_by_user_id:string;approved_at:string|null;approved_by_user_id:string|null;declined_at:string|null;declined_by_user_id:string|null;decline_reason:string|null;generated_assignment_id:string|null;version:number;last_mutation_id:string;created_at:string;updated_at:string }
interface AssignmentRow { id:string;staff_member_id:string;center_id:string;work_date:string;shift_template_id:string;time_basis:"SHIFT_TEMPLATE"|"TEACHING_SESSIONS";coverage_mode:"FULL_SHIFT"|"CLASSROOM_TIME"|"CUSTOM_RANGE";effective_start_local:string|null;effective_end_local:string|null;coverage_source_json:string|null;coverage_decided_by_user_id:string|null;coverage_decided_at:string|null;term_week_id:string|null;status:"ACTIVE"|"CANCELLED";assigned_by_user_id:string;assigned_at:string;cancelled_by_user_id:string|null;cancelled_at:string|null;cancellation_reason:string|null;replaces_assignment_id:string|null;source_kind:string|null;source_id:string|null;created_at:string;updated_at:string }
interface TemplateRow { id:string;start_local_time:string;end_local_time:string }
interface ReplayRow { request_fingerprint:string;result_json:string }
export interface UnscheduledCheckInQueueItem extends UnscheduledCheckInRequest { staffDisplayLabel:string;centerDisplayName:string }

export class WorkforceUnscheduledCheckInExceptionService {
  constructor(
    private readonly db:D1Database,
    private readonly authorizer:WorkforceShiftAuthorizer,
    private readonly staff:ActiveStaffProvider,
    private readonly centerTime:CenterTimeContextProvider,
    private readonly clock:()=>Date=()=>new Date(),
    private readonly weekControl?:WorkforceWeekControlService,
  ) {}

  async getSelfState(principal:AccessPrincipal,centerId:CenterId):Promise<UnscheduledCheckInSelfState>{
    const staffMemberId=requireStaff(principal);
    await this.requireSelf(principal,staffMemberId,centerId);
    const moment=await this.resolveCenterMoment(centerId,this.clock());
    const assignment=await this.findEligibleAssignment(staffMemberId,centerId,moment.workDate);
    if(assignment)return {kind:"ELIGIBLE_ASSIGNMENT",assignment};
    const row=await this.db.prepare(`SELECT * FROM workforce_unscheduled_checkin_requests WHERE staff_member_id=? AND center_id=? AND work_date=? ORDER BY requested_at DESC,id DESC LIMIT 1`).bind(staffMemberId,centerId,moment.workDate).first<RequestRow>();
    if(!row)return {kind:"NO_ELIGIBLE_ASSIGNMENT",request:null};
    const request=mapRequest(row);
    return {kind:request.status,request};
  }

  async requestSelf(context:RequestContext,principal:AccessPrincipal,input:{centerId:CenterId;reason:string;replay:UnscheduledCheckInReplay}):Promise<UnscheduledCheckInRequest>{
    validateReplay(input.replay);
    const staffMemberId=requireStaff(principal);
    await this.requireSelf(principal,staffMemberId,input.centerId);
    const reason=boundedText(input.reason,"reason",500,ErrorCode.WorkforceUnscheduledInvalidReason);
    const prior=await this.replayRequest("workforce.unscheduled_checkin.request",input.replay,{staffMemberId,centerId:input.centerId});
    if(prior)return prior;
    const instant=this.clock(),at=instant.toISOString(),moment=await this.resolveCenterMoment(input.centerId,instant);
    if(await this.findEligibleAssignment(staffMemberId,input.centerId,moment.workDate))eligibleAssignmentExists();
    if(await this.findActiveRequest(staffMemberId,input.centerId,moment.workDate))requestAlreadyActive();

    const id=createCanonicalId<"unscheduled_checkin_request">(instant.valueOf());
    const mutationId=createCanonicalId<"workforce_mutation">();
    const event=createAuditEvent(context,"WORKFORCE_UNSCHEDULED_CHECKIN_REQUESTED","unscheduled_checkin_request",id,{staffMemberId,centerId:input.centerId,workDate:moment.workDate},{type:"user",id:principal.userId},at);
    try{
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO workforce_unscheduled_checkin_requests(id,staff_member_id,center_id,work_date,reason,status,requested_at,requested_by_user_id,approved_at,approved_by_user_id,declined_at,declined_by_user_id,decline_reason,generated_assignment_id,version,last_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'REQUESTED',?,?,NULL,NULL,NULL,NULL,NULL,NULL,1,?,?,?)`).bind(id,staffMemberId,input.centerId,moment.workDate,reason,at,principal.userId,mutationId,at,at),
        new AuditRepository(this.db).prepareAppend(event),
        receipt(this.db,"workforce.unscheduled_checkin.request",input.replay,id,{requestId:id},at),
      ]);
    }catch(cause){
      const raced=await this.replayRequest("workforce.unscheduled_checkin.request",input.replay,{staffMemberId,centerId:input.centerId});
      if(raced)return raced;
      mapWriteError(cause);
    }
    return (await this.findRequest(id))!;
  }

  async listManagerCenters(principal:AccessPrincipal):Promise<Array<{id:CenterId;displayName:string;timeZone:string}>>{
    const rows=await this.db.prepare(`SELECT id,display_name,time_zone FROM centers WHERE status='active' ORDER BY display_name,id`).all<{id:string;display_name:string;time_zone:string}>();
    const visible:Array<{id:CenterId;displayName:string;timeZone:string}>=[];
    for(const row of rows.results){
      const centerId=parseCanonicalId<"center">(row.id);
      try{await this.requireBo(principal,centerId);}
      catch(error){if(isAuthorizationDenial(error))continue;throw error;}
      visible.push({id:centerId,displayName:row.display_name,timeZone:row.time_zone});
    }
    return visible;
  }

  async listForCenter(principal:AccessPrincipal,input:{centerId:CenterId;status?:"REQUESTED"|"APPROVED"|"DECLINED"|"CANCELLED"}):Promise<UnscheduledCheckInQueueItem[]>{
    await this.requireBo(principal,input.centerId);
    const rows=await this.db.prepare(`SELECT r.*,s.display_label staff_display_label,c.display_name center_display_name FROM workforce_unscheduled_checkin_requests r JOIN workforce_staff_members s ON s.id=r.staff_member_id JOIN centers c ON c.id=r.center_id WHERE r.center_id=? AND (? IS NULL OR r.status=?) ORDER BY CASE r.status WHEN 'REQUESTED' THEN 0 ELSE 1 END,r.requested_at DESC,r.id DESC`).bind(input.centerId,input.status??null,input.status??null).all<RequestRow&{staff_display_label:string;center_display_name:string}>();
    return rows.results.map(row=>({...mapRequest(row),staffDisplayLabel:row.staff_display_label,centerDisplayName:row.center_display_name}));
  }

  async getForManager(principal:AccessPrincipal,id:UnscheduledCheckInRequestId):Promise<UnscheduledCheckInQueueItem>{
    const row=await this.db.prepare(`SELECT r.*,s.display_label staff_display_label,c.display_name center_display_name FROM workforce_unscheduled_checkin_requests r JOIN workforce_staff_members s ON s.id=r.staff_member_id JOIN centers c ON c.id=r.center_id WHERE r.id=?`).bind(id).first<RequestRow&{staff_display_label:string;center_display_name:string}>();
    if(!row)notFound();
    await this.requireBo(principal,parseCanonicalId<"center">(row.center_id));
    return {...mapRequest(row),staffDisplayLabel:row.staff_display_label,centerDisplayName:row.center_display_name};
  }

  async approve(context:RequestContext,principal:AccessPrincipal,input:{requestId:UnscheduledCheckInRequestId;expectedVersion:number;replay:UnscheduledCheckInReplay}):Promise<UnscheduledCheckInRequest>{
    validateReplay(input.replay); positiveVersion(input.expectedVersion);
    const current=await this.findRequest(input.requestId); if(!current)notFound();
    await this.requireBo(principal,current.centerId);
    const prior=await this.replayRequest("workforce.unscheduled_checkin.approve",input.replay,{requestId:input.requestId,centerId:current.centerId}); if(prior)return prior;
    if(current.status!=="REQUESTED"||current.version!==input.expectedVersion)stale();
    const proof=await this.staff.getAccessProof(current.staffMemberId); if(!proof.active)inactiveStaff();
    const instant=this.clock(),at=instant.toISOString(),moment=await this.resolveCenterMoment(current.centerId,instant);
    if(moment.workDate!==current.workDate)stale();
    if(await this.findEligibleAssignment(current.staffMemberId,current.centerId,current.workDate))eligibleAssignmentExists();
    const termWeekId=await this.resolvePlanningWeek(current.centerId,current.workDate);
    let planningWindow:WorkforceWindowDecision|null=null;
    if(this.weekControl&&termWeekId){
      planningWindow=await this.weekControl.planning(current.centerId,termWeekId,at);
      if(planningWindow.state!=="OPEN")planningLocked(planningWindow.reason);
    }
    const weekFence=planningWindow&&termWeekId?weekControlGuard(current.centerId,termWeekId,planningWindow):{sql:"1=1",args:[]};
    const template=await this.resolveTemplate(current.centerId,moment.localTime);
    const assignmentId=createCanonicalId<"shift_assignment">(instant.valueOf()+1);
    const mutationId=createCanonicalId<"workforce_mutation">(),nextVersion=current.version+1;
    const approvalEvent=createAuditEvent(context,"WORKFORCE_UNSCHEDULED_CHECKIN_APPROVED","unscheduled_checkin_request",current.id,{staffMemberId:current.staffMemberId,centerId:current.centerId,workDate:current.workDate,generatedAssignmentId:assignmentId},{type:"user",id:principal.userId},at);
    try{
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE workforce_unscheduled_checkin_requests SET status='APPROVED',approved_at=?,approved_by_user_id=?,generated_assignment_id=?,version=?,last_mutation_id=?,updated_at=? WHERE id=? AND status='REQUESTED' AND version=? AND EXISTS(SELECT 1 FROM workforce_staff_members s WHERE s.id=workforce_unscheduled_checkin_requests.staff_member_id AND s.status='active') AND EXISTS(SELECT 1 FROM centers c WHERE c.id=workforce_unscheduled_checkin_requests.center_id AND c.status='active') AND NOT EXISTS(SELECT 1 FROM workforce_shift_assignments a WHERE a.staff_member_id=workforce_unscheduled_checkin_requests.staff_member_id AND a.center_id=workforce_unscheduled_checkin_requests.center_id AND a.work_date=workforce_unscheduled_checkin_requests.work_date AND a.status='ACTIVE') AND ${weekFence.sql}`).bind(at,principal.userId,assignmentId,nextVersion,mutationId,at,current.id,current.version,...weekFence.args),
        ...prepareCanonicalAssignmentCreate(this.db,context,principal,assignmentId,{staffMemberId:current.staffMemberId,centerId:current.centerId,workDate:current.workDate,shiftTemplateId:parseCanonicalId<"shift_template">(template.id),coverageMode:"FULL_SHIFT",effectiveStartLocal:`${current.workDate}T${template.start_local_time}`,effectiveEndLocal:`${current.workDate}T${template.end_local_time}`,coverageSource:{sourceType:"SHIFT_TEMPLATE",shiftTemplateId:template.id},coverageDecidedByUserId:principal.userId,coverageDecidedAt:at,termWeekId,replacesAssignmentId:null,sourceKind:"UNSCHEDULED_CHECKIN_EXCEPTION",sourceId:current.id},at,{sql:`EXISTS(SELECT 1 FROM workforce_unscheduled_checkin_requests WHERE id=? AND status='APPROVED' AND last_mutation_id=?) AND ${weekFence.sql}`,args:[current.id,mutationId,...weekFence.args]}),
        conditionalAudit(this.db,approvalEvent,current.id,mutationId),
        conditionalReceipt(this.db,"workforce.unscheduled_checkin.approve",input.replay,current.id,{requestId:current.id},at,current.id,mutationId),
      ]);
    }catch(cause){
      const raced=await this.replayRequest("workforce.unscheduled_checkin.approve",input.replay,{requestId:input.requestId,centerId:current.centerId}); if(raced)return raced;
      mapWriteError(cause);
    }
    const approvedRow=await this.db.prepare(`SELECT * FROM workforce_unscheduled_checkin_requests WHERE id=?`).bind(current.id).first<RequestRow>();
    if(!approvedRow||approvedRow.status!=="APPROVED"||approvedRow.generated_assignment_id!==assignmentId||approvedRow.last_mutation_id!==mutationId)stale();
    return mapRequest(approvedRow);
  }

  async decline(context:RequestContext,principal:AccessPrincipal,input:{requestId:UnscheduledCheckInRequestId;expectedVersion:number;reason?:string|null;replay:UnscheduledCheckInReplay}):Promise<UnscheduledCheckInRequest>{
    validateReplay(input.replay); positiveVersion(input.expectedVersion);
    const current=await this.findRequest(input.requestId); if(!current)notFound();
    await this.requireBo(principal,current.centerId);
    const prior=await this.replayRequest("workforce.unscheduled_checkin.decline",input.replay,{requestId:input.requestId,centerId:current.centerId}); if(prior)return prior;
    if(current.status!=="REQUESTED"||current.version!==input.expectedVersion)stale();
    const reason=input.reason==null?null:boundedText(input.reason,"declineReason",500,ErrorCode.WorkforceUnscheduledInvalidReason);
    const at=this.clock().toISOString(),mutationId=createCanonicalId<"workforce_mutation">(),nextVersion=current.version+1;
    const event=createAuditEvent(context,"WORKFORCE_UNSCHEDULED_CHECKIN_DECLINED","unscheduled_checkin_request",current.id,{staffMemberId:current.staffMemberId,centerId:current.centerId,workDate:current.workDate,reason:reason??null},{type:"user",id:principal.userId},at);
    try{
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE workforce_unscheduled_checkin_requests SET status='DECLINED',declined_at=?,declined_by_user_id=?,decline_reason=?,version=?,last_mutation_id=?,updated_at=? WHERE id=? AND status='REQUESTED' AND version=?`).bind(at,principal.userId,reason,nextVersion,mutationId,at,current.id,current.version),
        conditionalAudit(this.db,event,current.id,mutationId),
        conditionalReceipt(this.db,"workforce.unscheduled_checkin.decline",input.replay,current.id,{requestId:current.id},at,current.id,mutationId),
      ]);
    }catch(cause){
      const raced=await this.replayRequest("workforce.unscheduled_checkin.decline",input.replay,{requestId:input.requestId,centerId:current.centerId}); if(raced)return raced;
      mapWriteError(cause);
    }
    const declinedRow=await this.db.prepare(`SELECT * FROM workforce_unscheduled_checkin_requests WHERE id=?`).bind(current.id).first<RequestRow>(); if(!declinedRow||declinedRow.status!=="DECLINED"||declinedRow.last_mutation_id!==mutationId)stale(); return mapRequest(declinedRow);
  }

  private async requireSelf(principal:AccessPrincipal,staffMemberId:CanonicalId<"staff_member">,centerId:CenterId){
    const proof=await this.staff.getAccessProof(staffMemberId); if(!proof.active)inactiveStaff();
    const resource:AccessResourceContext={centerId,targetStaffMemberId:staffMemberId};
    await this.authorizer.authorizeSurface(principal,"TOS",resource,proof);
    await this.authorizer.authorize(principal,"staff.timekeeping.record_self",resource);
  }
  private async requireBo(principal:AccessPrincipal,centerId:CenterId){
    const resource={centerId};
    await this.authorizer.authorizeSurface(principal,"BO",resource);
    await this.authorizer.authorize(principal,"workforce.assignment.assign",resource);
  }
  private async resolveCenterMoment(centerId:CenterId,instant:Date){
    const center=await this.centerTime.getCenterTimeContext(centerId); if(!center||!center.active)centerUnavailable();
    const timeZone=validateCenterTimeZone(center.timeZone);
    const parts=new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(instant);
    const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
    if(!values.year||!values.month||!values.day||!values.hour||!values.minute)centerUnavailable();
    return {workDate:`${values.year}-${values.month}-${values.day}`,localTime:`${values.hour}:${values.minute}`};
  }

  private async findEligibleAssignment(staffMemberId:CanonicalId<"staff_member">,centerId:CenterId,workDate:string):Promise<StaffShiftAssignment|null>{
    const row=await this.db.prepare(`SELECT * FROM workforce_shift_assignments WHERE staff_member_id=? AND center_id=? AND work_date=? AND status='ACTIVE' ORDER BY assigned_at,id LIMIT 1`).bind(staffMemberId,centerId,workDate).first<AssignmentRow>();
    return row?mapAssignment(row):null;
  }
  private async findActiveRequest(staffMemberId:CanonicalId<"staff_member">,centerId:CenterId,workDate:string){
    return this.db.prepare(`SELECT * FROM workforce_unscheduled_checkin_requests WHERE staff_member_id=? AND center_id=? AND work_date=? AND status='REQUESTED' LIMIT 1`).bind(staffMemberId,centerId,workDate).first<RequestRow>();
  }
  private async findRequest(id:UnscheduledCheckInRequestId):Promise<UnscheduledCheckInRequest|null>{
    const row=await this.db.prepare(`SELECT * FROM workforce_unscheduled_checkin_requests WHERE id=?`).bind(id).first<RequestRow>();
    return row?mapRequest(row):null;
  }
  private async replayRequest(scope:string,replay:UnscheduledCheckInReplay,expected?:{staffMemberId?:CanonicalId<"staff_member">;centerId?:CenterId;requestId?:UnscheduledCheckInRequestId}):Promise<UnscheduledCheckInRequest|null>{
    const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,replay.idempotencyKeyHash).first<ReplayRow>();
    if(!row)return null;
    if(row.request_fingerprint!==replay.requestFingerprint)idempotencyConflict();
    let parsed:{requestId?:unknown};
    try{parsed=JSON.parse(row.result_json) as {requestId?:unknown};}catch{idempotencyConflict();}
    if(typeof parsed.requestId!=="string")idempotencyConflict();
    const request=await this.findRequest(parseCanonicalId<"unscheduled_checkin_request">(parsed.requestId));
    if(!request)idempotencyConflict();
    if(expected?.requestId&&request.id!==expected.requestId)idempotencyConflict();
    if(expected?.staffMemberId&&request.staffMemberId!==expected.staffMemberId)idempotencyConflict();
    if(expected?.centerId&&request.centerId!==expected.centerId)idempotencyConflict();
    return request;
  }
  private async resolvePlanningWeek(centerId:CenterId,workDate:string):Promise<TermWeekId|null>{
    const rows=await this.db.prepare(`SELECT w.id FROM term_weeks w JOIN terms t ON t.id=w.term_id WHERE (t.scope_type='GLOBAL' OR t.center_id=?) AND ? BETWEEN w.start_date AND w.end_date ORDER BY w.start_date,w.id LIMIT 2`).bind(centerId,workDate).all<{id:string}>();
    if(rows.results.length>1)planningConflict("Work date resolves to more than one TermWeek");
    return rows.results[0]?parseCanonicalId<"term-week">(rows.results[0].id):null;
  }

  private async resolveTemplate(centerId:CenterId,localTime:string):Promise<TemplateRow>{
    const rows=await this.db.prepare(`SELECT id,start_local_time,end_local_time FROM workforce_shift_templates WHERE center_id=? AND status='ACTIVE' AND start_local_time<=? AND end_local_time>? ORDER BY start_local_time,end_local_time,id`).bind(centerId,localTime,localTime).all<TemplateRow>();
    if(rows.results.length!==1)templateUnavailable();
    return rows.results[0]!;
  }
}

function isAuthorizationDenial(error:unknown){
  if(error instanceof DomainError)return error.httpStatus===403;
  if(!error||typeof error!=="object")return false;
  const code=(error as {code?:unknown}).code;
  return code==="ACCESS_PERMISSION_DENIED"||code==="ACCESS_SURFACE_DENIED";
}
function mapRequest(row:RequestRow):UnscheduledCheckInRequest{
  return {id:parseCanonicalId<"unscheduled_checkin_request">(row.id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),centerId:parseCanonicalId<"center">(row.center_id),workDate:row.work_date,reason:row.reason,status:row.status,requestedAt:row.requested_at,requestedByUserId:parseCanonicalId<"access_user">(row.requested_by_user_id),approvedAt:row.approved_at,approvedByUserId:row.approved_by_user_id?parseCanonicalId<"access_user">(row.approved_by_user_id):null,declinedAt:row.declined_at,declinedByUserId:row.declined_by_user_id?parseCanonicalId<"access_user">(row.declined_by_user_id):null,declineReason:row.decline_reason,generatedAssignmentId:row.generated_assignment_id?parseCanonicalId<"shift_assignment">(row.generated_assignment_id):null,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at};
}
function mapAssignment(row:AssignmentRow):StaffShiftAssignment{
  return {id:parseCanonicalId<"shift_assignment">(row.id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),centerId:parseCanonicalId<"center">(row.center_id),workDate:row.work_date,shiftTemplateId:parseCanonicalId<"shift_template">(row.shift_template_id),timeBasis:row.time_basis??"SHIFT_TEMPLATE",coverageMode:row.coverage_mode??(row.time_basis==="TEACHING_SESSIONS"?"CLASSROOM_TIME":"FULL_SHIFT"),effectiveStartLocal:row.effective_start_local??null,effectiveEndLocal:row.effective_end_local??null,coverageSource:parseShiftCoverageSource(row.coverage_source_json),coverageDecidedByUserId:row.coverage_decided_by_user_id?parseCanonicalId<"access_user">(row.coverage_decided_by_user_id):null,coverageDecidedAt:row.coverage_decided_at??null,termWeekId:row.term_week_id?parseCanonicalId<"term-week">(row.term_week_id):null,status:row.status,assignedByUserId:parseCanonicalId<"access_user">(row.assigned_by_user_id),assignedAt:row.assigned_at,cancelledByUserId:row.cancelled_by_user_id?parseCanonicalId<"access_user">(row.cancelled_by_user_id):null,cancelledAt:row.cancelled_at,cancellationReason:row.cancellation_reason,replacesAssignmentId:row.replaces_assignment_id?parseCanonicalId<"shift_assignment">(row.replaces_assignment_id):null,sourceKind:row.source_kind==="UNSCHEDULED_CHECKIN_EXCEPTION"?"UNSCHEDULED_CHECKIN_EXCEPTION":null,sourceId:row.source_id,createdAt:row.created_at,updatedAt:row.updated_at};
}

function weekControlGuard(centerId:CenterId,termWeekId:TermWeekId,decision:WorkforceWindowDecision):{sql:string;args:unknown[]}{
  const version=decision.controlVersion;
  return {sql:`${GLOBAL_WEEK_REGISTRATION_OPEN_SQL} AND ((?=0 AND NOT EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=?)) OR EXISTS(SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=? AND version=?))`,args:[termWeekId,version,centerId,termWeekId,centerId,termWeekId,version]};
}
function planningLocked(reason?:string):never{
  throw new DomainError({code:ErrorCode.WorkforceShiftConflict,message:"Workforce planning is locked for this TermWeek",category:"conflict",httpStatus:409,...(reason?{details:{reason}}:{})});
}
function planningConflict(message:string):never{
  throw new DomainError({code:ErrorCode.WorkforceShiftConflict,message,category:"conflict",httpStatus:409});
}

function requireStaff(principal:AccessPrincipal):CanonicalId<"staff_member">{
  if(!principal.staffMemberId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"An active linked StaffMember is required",category:"forbidden",httpStatus:403});
  return principal.staffMemberId;
}
function validateReplay(input:UnscheduledCheckInReplay){
  if(!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(input.requestFingerprint))idempotencyConflict();
}
function positiveVersion(value:number){if(!Number.isSafeInteger(value)||value<1)stale();}
function boundedText(value:string,field:string,max:number,code:(typeof ErrorCode)[keyof typeof ErrorCode]){
  const result=typeof value==="string"?value.trim():"";
  if(!result||result.length>max)throw new DomainError({code,message:`${field} must contain 1-${max} characters`,category:"validation",httpStatus:400});
  return result;
}
function receipt(db:D1Database,scope:string,replay:UnscheduledCheckInReplay,subjectId:CanonicalId,result:unknown,at:string){
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,subjectId,JSON.stringify(result),at);
}
function conditionalReceipt(db:D1Database,scope:string,replay:UnscheduledCheckInReplay,subjectId:CanonicalId,result:unknown,at:string,requestId:UnscheduledCheckInRequestId,mutationId:CanonicalId<"workforce_mutation">){
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_unscheduled_checkin_requests WHERE id=? AND last_mutation_id=?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,subjectId,JSON.stringify(result),at,requestId,mutationId);
}
function conditionalAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,requestId:UnscheduledCheckInRequestId,mutationId:CanonicalId<"workforce_mutation">){
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_unscheduled_checkin_requests WHERE id=? AND last_mutation_id=?)`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,requestId,mutationId);
}
function mapWriteError(cause:unknown):never{
  const message=String(cause);
  if(message.includes("WORKFORCE_UNSCHEDULED_ELIGIBLE_ASSIGNMENT_EXISTS"))eligibleAssignmentExists();
  if(message.includes("idx_workforce_unscheduled_checkin_requested")||message.includes("UNIQUE constraint failed: workforce_unscheduled_checkin_requests"))requestAlreadyActive();
  if(message.includes("WORKFORCE_UNSCHEDULED_REQUEST_STALE")||message.includes("WORKFORCE_UNSCHEDULED_REQUEST_INVALID_TRANSITION")||message.includes("idx_workforce_shift_assignments_exception_source"))stale();
  if(message.includes("WORKFORCE_SHIFT_TEMPLATE_CENTER_MISMATCH"))templateUnavailable();
  throw cause;
}
function eligibleAssignmentExists():never{throw new DomainError({code:ErrorCode.WorkforceUnscheduledEligibleAssignmentExists,message:"An eligible ACTIVE assignment already exists; use normal check-in",category:"conflict",httpStatus:409});}
function requestAlreadyActive():never{throw new DomainError({code:ErrorCode.WorkforceUnscheduledRequestAlreadyActive,message:"An unscheduled check-in request is already active for this Center and work date",category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.WorkforceUnscheduledRequestStale,message:"Unscheduled check-in request is stale",category:"conflict",httpStatus:409});}
function notFound():never{throw new DomainError({code:ErrorCode.WorkforceUnscheduledRequestNotFound,message:"Unscheduled check-in request was not found",category:"not_found",httpStatus:404});}
function inactiveStaff():never{throw new DomainError({code:ErrorCode.WorkforceStaffMemberInactive,message:"StaffMember is inactive",category:"forbidden",httpStatus:403});}
function centerUnavailable():never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingCenterTimeUnavailable,message:"Center is unavailable for unscheduled check-in",category:"infrastructure",httpStatus:503});}
function templateUnavailable():never{throw new DomainError({code:ErrorCode.WorkforceUnscheduledTemplateUnavailable,message:"No unique active ShiftTemplate covers the current Center-local time",category:"conflict",httpStatus:409});}
function idempotencyConflict():never{throw new DomainError({code:ErrorCode.WorkforceUnscheduledIdempotencyConflict,message:"Idempotency key conflicts with another unscheduled check-in command",category:"conflict",httpStatus:409});}