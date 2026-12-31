import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { WorkforceDailySalaryResolver } from "./daily-salary-resolver";
import { PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";
import { assertExtraTimeSource } from "./extra-time-source-eligibility";
import { resolvePayrollVerifiedNames } from "./payroll-verified-name";

export type ExtraTimeDecisionType = "APPROVED" | "REJECTED";
export interface ExtraTimeReviewInput {
  centerId: CenterId; requestId: string; decision: ExtraTimeDecisionType;
  approvedStartAt?: string; approvedEndAt?: string; reason: string;
}
interface RequestRow {
  id:string;center_id:string;staff_member_id:string;assignment_id:string;work_date:string;
  requested_start_at:string;requested_end_at:string;reason:string;status:"PENDING"|"WITHDRAWN";
  created_at:string;created_by_user_id:string;
}
interface DecisionRow {
  id:string;request_id:string;center_id:string;staff_member_id:string;work_date:string;
  decision:ExtraTimeDecisionType;approved_start_at:string|null;approved_end_at:string|null;
  approved_minutes:number|null;hourly_rate_minor:number|null;rate_entry_id:string|null;
  rate_version:number|null;amount_minor:number|null;source_fingerprint:string|null;
  reason:string;idempotency_key:string;reviewed_by_user_id:string;reviewed_at:string;
}
export interface ExtraTimeReviewRow {
  id:string;centerId:string;staffMemberId:string;assignmentId:string;workDate:string;
  requestedStartAt:string;requestedEndAt:string;requestReason:string;
  status:"PENDING"|"WITHDRAWN"|"APPROVED"|"REJECTED";
  decision:ExtraTimeDecision|null;
}
export interface ExtraTimeDecision {
  id:string;type:ExtraTimeDecisionType;startAt:string|null;endAt:string|null;
  minutes:number|null;hourlyRateMinor:number|null;rateEntryId:string|null;
  rateVersion:number|null;amountMinor:number|null;sourceFingerprint:string|null;
  reason:string;reviewerId:string;reviewedAt:string;
}
export type BoExtraTimeReadRow=Omit<ExtraTimeReviewRow,"decision"> & {
  staffLegalFullName:string|null;createdAt:string;createdBy:string|null;submittedBy:string|null;
  updatedAt:null;updatedBy:null;decision:(ExtraTimeDecision & {reviewerLegalFullName:string|null})|null;
};
export interface ExtraTimeReviewPage {data:BoExtraTimeReadRow[];total:number;nextOffset:number|null}
const MAX_AMOUNT=1_000_000_000_000;
export class BoExtraTimeReviewService {
  constructor(private readonly db:D1Database,
    private readonly access:Pick<AccessService,"authorize"|"authorizeSurface"|"hasFounderCenterAuthority">,
    private readonly clock:()=>Date=()=>new Date()) {}

  async list(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    startDate:string,endDate:string,status?:ExtraTimeReviewRow["status"],
    limit=50,offset=0):Promise<ExtraTimeReviewPage> {
    await this.authorize(principal,centerId,false);
    if(!isDate(startDate)||!isDate(endDate)||endDate<startDate||
      (Date.parse(endDate+"T00:00:00Z")-Date.parse(startDate+"T00:00:00Z"))/86400000>90||
      !Number.isSafeInteger(limit)||limit<1||limit>100||
      !Number.isSafeInteger(offset)||offset<0||offset>1_000_000||
      (status!==undefined&&!["PENDING","WITHDRAWN","APPROVED","REJECTED"].includes(status)))invalid();
    const where="r.center_id=? AND r.work_date BETWEEN ? AND ?"+
      (status?" AND coalesce(d.decision,r.status)=?":"");
    const params=[centerId,startDate,endDate,...(status?[status]:[])];
    const base=" FROM payroll_extra_time_requests r "+
      "LEFT JOIN payroll_extra_time_decisions d ON d.request_id=r.id WHERE "+where;
    const [rows,count]=await Promise.all([
      this.db.prepare("SELECT r.*,d.id decision_id,d.decision,d.approved_start_at,d.approved_end_at,"+
        "d.approved_minutes,d.hourly_rate_minor,d.rate_entry_id,d.rate_version,d.amount_minor,"+
        "d.source_fingerprint,d.reason decision_reason,d.reviewed_by_user_id,d.reviewed_at"+
        base+" ORDER BY r.work_date DESC,r.created_at DESC,r.id DESC LIMIT ? OFFSET ?")
        .bind(...params,limit,offset).all<RequestRow & DecisionJoined>(),
      this.db.prepare("SELECT count(*) total"+base).bind(...params).first<{total:number}>(),
    ]);
    const data=await this.enrichBoRead(rows.results);
    await this.auditRead(context,principal,centerId,data.length);
    const total=count?.total??0;
    return {data,total,nextOffset:offset+limit<total?offset+limit:null};
  }

  /** PAP-1955: advisory read eligibility only. No new permission or command authority. */
  async get(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,requestId:string)
  :Promise<BoExtraTimeReadRow & {reviewEligibility:{centerId:CenterId;requestId:string;canReview:boolean}}>{
    await this.authorize(principal,centerId,false);
    const row=await this.rawRow(centerId,requestId);
    if(!row)notFound();
    await this.auditRead(context,principal,centerId,1);
    let canReview=false;
    if(row.status==="PENDING"&&!row.decision){
      try{
        await this.authorize(principal,centerId,true);
        canReview=!await this.isDayLocked(centerId,row.staff_member_id,row.work_date);
      }catch(error){
        if(!(error instanceof DomainError)||error.httpStatus!==403)throw error;
      }
    }
    return {...(await this.enrichBoRead([row]))[0]!,
      reviewEligibility:{centerId,requestId:row.id,canReview}};
  }

  private async enrichBoRead(rows:readonly (RequestRow&DecisionJoined)[]):Promise<BoExtraTimeReadRow[]>{
    const names=await resolvePayrollVerifiedNames(this.db,rows.map(row=>row.staff_member_id),
      rows.flatMap(row=>[row.created_by_user_id,...(row.reviewed_by_user_id?[row.reviewed_by_user_id]:[])]));
    return rows.map(row=>{
      const plain=projectJoined(row),createdBy=names.actors.get(row.created_by_user_id)??null;
      return {...plain,staffLegalFullName:names.staff.get(row.staff_member_id)??null,
        createdAt:row.created_at,createdBy,submittedBy:createdBy,updatedAt:null,updatedBy:null,
        decision:plain.decision?{...plain.decision,reviewerLegalFullName:names.actors.get(plain.decision.reviewerId)??null}:null};
    });
  }

  async decide(context:RequestContext,principal:AccessPrincipal,
    input:ExtraTimeReviewInput,key:string):Promise<ExtraTimeReviewRow> {
    await this.authorize(principal,input.centerId,true);
    const reason=typeof input.reason==="string"?input.reason.trim():"";
    if(!["APPROVED","REJECTED"].includes(input.decision)||
      typeof input.requestId!=="string"||!input.requestId.trim()||
      reason.length<10||reason.length>1000||
      typeof key!=="string"||!/^[A-Za-z0-9._:-]{8,160}$/.test(key)||
      (input.decision==="REJECTED"&&(input.approvedStartAt!==undefined||input.approvedEndAt!==undefined)))invalid();
    const start=input.decision==="APPROVED"?parseInstant(input.approvedStartAt):null;
    const end=input.decision==="APPROVED"?parseInstant(input.approvedEndAt):null;
    if(input.decision==="APPROVED"&&(start===null||end===null||end<=start||
      (end-start)%60_000!==0||end-start>12*3_600_000))invalid();
    const existing=await this.db.prepare(
      "SELECT * FROM payroll_extra_time_decisions WHERE center_id=? AND idempotency_key=?")
      .bind(input.centerId,key).first<DecisionRow>();
    if(existing){
      if(!sameDecision(existing,input,reason,start,end))conflict("PAYROLL_EXTRA_REVIEW_IDEMPOTENCY_MISMATCH");
      const replay=await this.row(input.centerId,existing.request_id);
      if(!replay)notFound();
      return replay;
    }
    const request=await this.db.prepare("SELECT * FROM payroll_extra_time_requests WHERE id=? AND center_id=?")
      .bind(input.requestId,input.centerId).first<RequestRow>();
    if(!request)notFound();
    if(request.status!=="PENDING")conflict("PAYROLL_EXTRA_REQUEST_WITHDRAWN");
    const previous=await this.db.prepare("SELECT 1 exists_flag FROM payroll_extra_time_decisions WHERE request_id=?")
      .bind(request.id).first();
    if(previous)conflict("PAYROLL_EXTRA_REQUEST_ALREADY_REVIEWED");
    const locked=await this.isDayLocked(input.centerId,request.staff_member_id,request.work_date);
    if(locked)conflict("PAYROLL_EXTRA_FINALIZED_LOCK");

    let approvedMinutes:number|null=null,amountMinor:number|null=null;
    let rateMinor:number|null=null,rateEntryId:string|null=null,rateVersion:number|null=null;
    let fingerprint:string|null=null;
    const readSet=new PayrollSourceReadSet();
    if(input.decision==="APPROVED"){
      if(start!<Date.parse(request.requested_start_at)||end!>Date.parse(request.requested_end_at))
        conflict("PAYROLL_EXTRA_APPROVAL_OUTSIDE_REQUEST");
      await assertExtraTimeSource(this.db,readSet,{staffId:request.staff_member_id,centerId:input.centerId,
        assignmentId:request.assignment_id,workDate:request.work_date},start!,end!);
      const projection=await new WorkforceDailySalaryResolver(this.db,readSet).resolve(
        request.staff_member_id as Parameters<WorkforceDailySalaryResolver["resolve"]>[0],
        input.centerId,request.work_date,
      );
      if(projection.status!=="READY"||projection.hourlyRateMinor===null||
        !projection.rateEntryId||projection.rateVersion===null)
        conflict("PAYROLL_EXTRA_SOURCE_NOT_READY");
      if(projection.payableIntervals.some(w=>
        Date.parse(w.startsAt)<end! && Date.parse(w.endsAt)>start!))
        conflict("PAYROLL_EXTRA_OVERLAPS_STANDARD_PAID");
      approvedMinutes=(end!-start!)/60_000;
      rateMinor=projection.hourlyRateMinor;
      rateEntryId=projection.rateEntryId;rateVersion=projection.rateVersion;
      const big=(BigInt(approvedMinutes)*BigInt(rateMinor)+30n)/60n;
      if(big>BigInt(MAX_AMOUNT))conflict("PAYROLL_EXTRA_APPROVAL_AMOUNT_OVERFLOW");
      amountMinor=Number(big);
      fingerprint=await sha256(JSON.stringify(projection));
    }
    const id=createCanonicalId<"payroll_extra_time_decision">();
    const reviewedAt=this.clock().toISOString();
    const audit=createAuditEvent(context,"PAYROLL_EXTRA_TIME_REVIEWED",
      "payroll_extra_time_decision",id,{
        centerId:input.centerId,requestId:request.id,
        staffMemberId:request.staff_member_id,workDate:request.work_date,
        decision:input.decision,
        // No financial amount or free-text reason in the generic audit record.
      },{type:"user",id:principal.userId},reviewedAt);
    try {
      await new D1AtomicWriter(this.db).commit([
        ...readSet.assertions(this.db),
        this.db.prepare("INSERT INTO payroll_extra_time_decisions("+
          "id,request_id,center_id,staff_member_id,work_date,decision,approved_start_at,"+
          "approved_end_at,approved_minutes,hourly_rate_minor,rate_entry_id,rate_version,"+
          "amount_minor,source_fingerprint,reason,idempotency_key,reviewed_by_user_id,reviewed_at)"+
          " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(id,request.id,input.centerId,request.staff_member_id,request.work_date,input.decision,
            start===null?null:new Date(start).toISOString(),end===null?null:new Date(end).toISOString(),
            approvedMinutes,rateMinor,rateEntryId,rateVersion,amountMinor,fingerprint,reason,key,
            principal.userId,reviewedAt),
        new AuditRepository(this.db).prepareAppend(audit),
      ]);
    }catch(cause){
      const replay=await this.db.prepare(
        "SELECT * FROM payroll_extra_time_decisions WHERE center_id=? AND idempotency_key=?")
        .bind(input.centerId,key).first<DecisionRow>();
      if(replay && sameDecision(replay,input,reason,start,end)){
        const row=await this.row(input.centerId,replay.request_id);
        if(row)return row;
      }
      writeFailure(cause);
    }
    const updated=await this.row(input.centerId,request.id);
    if(!updated)unavailable();
    return updated;
  }
  private async row(centerId:CenterId,requestId:string):Promise<ExtraTimeReviewRow|null>{
    const row=await this.rawRow(centerId,requestId);
    return row?projectJoined(row):null;
  }
  private async rawRow(centerId:CenterId,requestId:string):Promise<(RequestRow&DecisionJoined)|null>{
    return this.db.prepare(
      "SELECT r.*,d.id decision_id,d.decision,d.approved_start_at,d.approved_end_at,"+
      "d.approved_minutes,d.hourly_rate_minor,d.rate_entry_id,d.rate_version,d.amount_minor,"+
      "d.source_fingerprint,d.reason decision_reason,d.reviewed_by_user_id,d.reviewed_at "+
      "FROM payroll_extra_time_requests r LEFT JOIN payroll_extra_time_decisions d ON d.request_id=r.id "+
      "WHERE r.id=? AND r.center_id=?").bind(requestId,centerId).first<RequestRow & DecisionJoined>();
  }
  private async isDayLocked(centerId:CenterId,staffId:string,workDate:string):Promise<boolean>{
    return Boolean(await this.db.prepare("SELECT 1 locked FROM payroll_daily_edit_locks "+
      "WHERE center_id=? AND staff_member_id=? AND work_date=?").bind(centerId,staffId,workDate).first());
  }
  private async authorize(principal:AccessPrincipal,centerId:CenterId,write:boolean){
    await this.access.authorizeSurface(principal,"BO",{centerId});
    await this.access.authorize(principal,"payroll.extra_time.review.view",{centerId});
    if(write){
      await this.access.authorize(principal,"payroll.extra_time.review.manage",{centerId});
      if(!(await this.access.hasFounderCenterAuthority(principal,centerId)))
        throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Payroll financial writes require an active Founder and Center",category:"forbidden",httpStatus:403});
    }
  }
  private async auditRead(context:RequestContext,principal:AccessPrincipal,
    centerId:CenterId,count:number){
    const event=createAuditEvent(context,"PAYROLL_EXTRA_TIME_REVIEW_VIEWED",
      "payroll_extra_time_review",null,{centerId,records:count},
      {type:"user",id:principal.userId},this.clock().toISOString());
    await new AuditRepository(this.db).prepareAppend(event).run();
  }
}
interface DecisionJoined {
  decision_id:string|null;decision:ExtraTimeDecisionType|null;
  approved_start_at:string|null;approved_end_at:string|null;approved_minutes:number|null;
  hourly_rate_minor:number|null;rate_entry_id:string|null;rate_version:number|null;
  amount_minor:number|null;source_fingerprint:string|null;decision_reason:string|null;
  reviewed_by_user_id:string|null;reviewed_at:string|null;
}
function projectJoined(row:RequestRow&DecisionJoined):ExtraTimeReviewRow{
  return {
    id:row.id,centerId:row.center_id,staffMemberId:row.staff_member_id,
    assignmentId:row.assignment_id,workDate:row.work_date,
    requestedStartAt:row.requested_start_at,requestedEndAt:row.requested_end_at,
    requestReason:row.reason,status:row.decision??row.status,
    decision:row.decision?{
      id:row.decision_id!,type:row.decision,startAt:row.approved_start_at,
      endAt:row.approved_end_at,minutes:row.approved_minutes,
      hourlyRateMinor:row.hourly_rate_minor,rateEntryId:row.rate_entry_id,
      rateVersion:row.rate_version,amountMinor:row.amount_minor,
      sourceFingerprint:row.source_fingerprint,reason:row.decision_reason!,
      reviewerId:row.reviewed_by_user_id!,reviewedAt:row.reviewed_at!,
    }:null,
  };
}
function sameDecision(row:DecisionRow,input:ExtraTimeReviewInput,reason:string,
  start:number|null,end:number|null):boolean{
  return row.request_id===input.requestId&&row.center_id===input.centerId&&
    row.decision===input.decision&&row.reason===reason&&
    row.approved_start_at===(start===null?null:new Date(start).toISOString())&&
    row.approved_end_at===(end===null?null:new Date(end).toISOString());
}
function parseInstant(value:unknown):number|null {
  if(typeof value!=="string"||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))
    return null;
  const at=Date.parse(value);
  return Number.isFinite(at)&&at%60_000===0?at:null;
}
function isDate(value:string):boolean {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const y=Number(value.slice(0,4)),m=Number(value.slice(5,7)),d=Number(value.slice(8,10));
  const date=new Date(Date.UTC(y,m-1,d));
  return date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d;
}
async function sha256(value:string){
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid extra-time review input",
    category:"validation",httpStatus:400});
}
function conflict(message:string):never{
  throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
function notFound():never{
  throw new DomainError({code:ErrorCode.NotFound,message:"Extra-time request not found in Center",
    category:"not_found",httpStatus:404});
}
function unavailable():never{
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Extra-time decision unavailable",
    category:"infrastructure",httpStatus:503});
}
function writeFailure(cause:unknown):never{
  const message=String(cause);
  if(/malformed JSON/i.test(message))conflict('PAYROLL_EXTRA_SOURCE_CHANGED');
  if(message.includes("PAYROLL_EXTRA_")||message.includes("UNIQUE constraint failed"))
    conflict("PAYROLL_EXTRA_REVIEW_CONFLICT");
  if(message.includes("CHECK constraint failed"))invalid();
  unavailable();
}
