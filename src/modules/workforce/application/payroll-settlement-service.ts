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
import { observedAll, observedFirst, PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";
import { DailyPayrollService, type DailyPayrollRow } from "./daily-payroll-service";
import { PayrollPeriodService } from "./payroll-period-service";
import { readBoAdjustmentLedger, type PayrollAdjustment } from "./payroll-adjustment-ledger";
import { isCalendarDate } from "../domain/payroll-period";

type StaffId = CanonicalId<"staff_member">;
type PeriodId = CanonicalId<"payroll_period">;
type SettlementId = CanonicalId<"payroll_staff_settlement">;
type AccessGuard = Pick<AccessService,"authorizeSurface"|"authorize"|"hasFounderCenterAuthority">;
interface SettlementRow {
  id:string; period_id:string; center_id:string; staff_member_id:string;
  period_version:number; period_start_date:string; period_end_date:string;
  snapshot_json:string; amount_minor:number; source_fingerprint:string;
  acknowledged_warnings_json:string; finalize_idempotency_key:string;
  finalized_by_user_id:string; finalized_at:string;
  payment_event_id:string|null; payment_date:string|null;
  payment_reference:string|null; paid_at:string|null;
}
interface PaidRow {
  id:string;settlement_id:string;payment_date:string;payment_reference:string;
  idempotency_key:string;paid_by_user_id:string;paid_at:string;
}
export interface SettlementDay {
  workDate:string; status:string; paidMinutes:number|null; amountMinor:number|null;
  sourceFingerprint:string; overrideVersion:number; overrideStale:boolean;
  // Canonical Timekeeping, assignment, and rate reference facts are snapshot-only,
  // never copied into generic Staff listings or public audit payloads.
  source:DailyPayrollRow["source"];base:DailyPayrollRow["base"];override:DailyPayrollRow["override"];
}
export interface ApprovedExtraTimeSnapshot {
  id:string;requestId:string;workDate:string;decision:"APPROVED"|"REJECTED";
  approvedStartAt:string|null;approvedEndAt:string|null;approvedMinutes:number|null;
  hourlyRateMinor:number|null;rateEntryId:string|null;rateVersion:number|null;
  amountMinor:number|null;sourceFingerprint:string|null;reviewedAt:string;
}
export interface SettlementPreview {
  centerId:CenterId;periodId:PeriodId;periodVersion:number;
  periodStartDate:string;periodEndDate:string;staffMemberId:StaffId;
  days:SettlementDay[];adjustments:PayrollAdjustment[];adjustmentsMinor:number;
  extraTimeDecisions:ApprovedExtraTimeSnapshot[];extraTimeMinor:number;
  amountMinor:number;warnings:string[];sourceFingerprint:string;
}
export interface Settlement {
  id:SettlementId;periodId:PeriodId;centerId:CenterId;staffMemberId:StaffId;
  amountMinor:number;status:"FINALIZED"|"PAID";periodVersion:number;
  periodStartDate:string;periodEndDate:string;sourceFingerprint:string;
  acknowledgedWarnings:string[];snapshot:SettlementPreview;
  finalizedAt:string;finalizedByUserId:string;
  payment:null|{id:string;date:string;reference:string;paidAt:string};
}
export interface SettlementPeriodAggregate {
  periodId:PeriodId;centerId:CenterId;eligibleStaffCount:number;
  finalizedStaffCount:number;paidStaffCount:number;stage:"NONE"|"SOME_FINALIZED"|"ALL_FINALIZED"|"ALL_PAID";
  settlements:Settlement[];
}
const keyPattern=/^[a-zA-Z0-9._:-]{8,160}$/;
const hashPattern=/^[0-9a-f]{64}$/;
const MAX_AMOUNT=1_000_000_000_000;

export class PayrollSettlementService {
  constructor(private readonly db:D1Database,
    private readonly access:AccessGuard,private readonly clock:()=>Date=()=>new Date()){}

  async preview(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    periodId:PeriodId,staffId:StaffId,readSet?:PayrollSourceReadSet):Promise<SettlementPreview>{
    return this.projectPreview(context,principal,centerId,periodId,staffId,readSet);
  }
  async validateAdjustmentProjection(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    periodId:PeriodId,staffId:StaffId,delta:number,readSet:PayrollSourceReadSet,expectedFingerprint?:string):Promise<void>{
    await this.authorize(principal,centerId,"finalize");
    if(!Number.isSafeInteger(delta)||delta===0||Math.abs(delta)>MAX_AMOUNT)invalid();
    const preview=await this.projectPreview(context,principal,centerId,periodId,staffId,readSet,delta);
    if(expectedFingerprint!==undefined&&(!hashPattern.test(expectedFingerprint)||preview.sourceFingerprint!==expectedFingerprint))
      conflict("PAYROLL_ADJUSTMENT_SOURCE_CHANGED");
  }
  private async projectPreview(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    periodId:PeriodId,staffId:StaffId,readSet?:PayrollSourceReadSet,adjustmentDelta?:number):Promise<SettlementPreview>{
    await this.authorize(principal,centerId,"read");
    const period=await new PayrollPeriodService(this.db,this.access,this.clock,readSet).get(principal,centerId,periodId);
    if(period.status!=="ACTIVE") conflict("PAYROLL_SETTLEMENT_PERIOD_INACTIVE");
    const span=Math.floor((Date.parse(period.endDate+"T00:00:00Z")-Date.parse(period.startDate+"T00:00:00Z"))/86400000)+1;
    if(span<1||span>366) conflict("PAYROLL_SETTLEMENT_PERIOD_TOO_LARGE");
    const result=await observedFirst<{staff_member_id:string}>(this.db,readSet,{sql:"SELECT id staff_member_id FROM workforce_staff_members WHERE id=?",columns:["staff_member_id"]},[staffId]);
    if(!result)notFound();
    const sources=await observedAll<{work_date:string}>(this.db,readSet,{sql:
      "SELECT work_date FROM ("+
      "SELECT work_date FROM workforce_shift_assignments WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
      " UNION SELECT work_date FROM workforce_timekeeping_sessions WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
      " UNION SELECT work_date FROM payroll_daily_override_events WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
      ") ORDER BY work_date ASC",columns:["work_date"]},[centerId,staffId,period.startDate,period.endDate,
      centerId,staffId,period.startDate,period.endDate,
      centerId,staffId,period.startDate,period.endDate]);
    const adjustmentLedger=await readBoAdjustmentLedger(this.db,this.access,principal,centerId,periodId,staffId,readSet);
    // PAP-803 decisions are immutable and distinct from base daily payroll.
    // Include rejected decisions in the fingerprint, but not payable totals.
    const decisions=await observedAll<{
      id:string;request_id:string;work_date:string;decision:"APPROVED"|"REJECTED";
      approved_start_at:string|null;approved_end_at:string|null;approved_minutes:number|null;
      hourly_rate_minor:number|null;rate_entry_id:string|null;rate_version:number|null;
      amount_minor:number|null;source_fingerprint:string|null;reviewed_at:string;
    }>(this.db,readSet,{sql:
      "SELECT id,request_id,work_date,decision,approved_start_at,approved_end_at,"+
      "approved_minutes,hourly_rate_minor,rate_entry_id,rate_version,amount_minor,"+
      "source_fingerprint,reviewed_at FROM payroll_extra_time_decisions"+
      " WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
      " ORDER BY work_date,id",columns:["id","request_id","work_date","decision","approved_start_at","approved_end_at","approved_minutes","hourly_rate_minor","rate_entry_id","rate_version","amount_minor","source_fingerprint","reviewed_at"]},[centerId,staffId,period.startDate,period.endDate]);
    const extraTimeDecisions:ApprovedExtraTimeSnapshot[]=decisions.results.map(d=>({
      id:d.id,requestId:d.request_id,workDate:d.work_date,decision:d.decision,
      approvedStartAt:d.approved_start_at,approvedEndAt:d.approved_end_at,
      approvedMinutes:d.approved_minutes,hourlyRateMinor:d.hourly_rate_minor,
      rateEntryId:d.rate_entry_id,rateVersion:d.rate_version,amountMinor:d.amount_minor,
      sourceFingerprint:d.source_fingerprint,reviewedAt:d.reviewed_at,
    }));
    let extraTimeMinor=0;
    for(const decision of extraTimeDecisions) if(decision.decision==="APPROVED"){
      if(decision.amountMinor===null||!Number.isSafeInteger(decision.amountMinor)||
        decision.amountMinor<0)conflict("PAYROLL_EXTRA_DECISION_INVALID_AMOUNT");
      extraTimeMinor+=decision.amountMinor;
      if(!Number.isSafeInteger(extraTimeMinor)||extraTimeMinor>MAX_AMOUNT)
        conflict("PAYROLL_SETTLEMENT_AMOUNT_OVERFLOW");
    }
    if(adjustmentDelta===undefined&&!sources.results.length&&!adjustmentLedger.adjustments.length&&!extraTimeDecisions.length)
      conflict("PAYROLL_SETTLEMENT_NO_SOURCE");
    const daily=new DailyPayrollService(this.db,this.access,this.clock,readSet);
    const days:SettlementDay[]=[],warnings:string[]=[];
    let total=0;
    // Candidate observed preview only; legacy/default transport remains unchanged.
    const rangeRows=readSet&&sources.results.length?await daily.getSettlementRange(context,principal,centerId,staffId,period.startDate,period.endDate,sources.results.map(x=>x.work_date)):null;
    for(const [index,item] of sources.results.entries()){
      const entry=rangeRows?rangeRows[index]!:await daily.get(context,principal,centerId,staffId,item.work_date);
      const amount=entry.effective.amountMinor;
      if(entry.effective.status!=="READY"||amount===null||!Number.isSafeInteger(amount)||amount<0){
        warnings.push("DAY_UNRESOLVED:"+item.work_date+":"+entry.effective.status);
      } else {
        total+=amount;
        if(!Number.isSafeInteger(total)||total>MAX_AMOUNT)conflict("PAYROLL_SETTLEMENT_AMOUNT_OVERFLOW");
      }
      if(entry.overrideStale)warnings.push("DAY_OVERRIDE_STALE:"+item.work_date);
      days.push({workDate:item.work_date,status:entry.effective.status,
        paidMinutes:entry.effective.paidMinutes,amountMinor:amount,
        sourceFingerprint:entry.sourceFingerprint,overrideVersion:entry.overrideVersion,
        overrideStale:entry.overrideStale,source:entry.source,base:entry.base,override:entry.override});
    }
    // Only undecided PAP-802 requests remain pending after PAP-803 approval/rejection.
    // Fingerprint unresolved requests for preview; they cannot be acknowledged into a settlement. Decided
    // intervals are already captured in the immutable decision ledger above.
    const pending=await observedAll<{work_date:string;pending_count:number}>(this.db,readSet,{sql:
      "SELECT work_date,count(*) pending_count FROM payroll_extra_time_requests"+
      " WHERE center_id=? AND staff_member_id=? AND status='PENDING'"+
      " AND work_date BETWEEN ? AND ? AND NOT EXISTS ("+
      " SELECT 1 FROM payroll_extra_time_decisions d WHERE d.request_id=payroll_extra_time_requests.id)"+
      " GROUP BY work_date ORDER BY work_date",columns:["work_date","pending_count"]},[centerId,staffId,period.startDate,period.endDate]);
    for(const request of pending.results)
      warnings.push("EXTRA_TIME_PENDING:"+request.work_date+":"+request.pending_count);
    const amountMinor=total+adjustmentLedger.totalMinor+extraTimeMinor;
    const projected=amountMinor+(adjustmentDelta??0);
    if(!Number.isSafeInteger(amountMinor)||!Number.isSafeInteger(projected)||projected<0||projected>MAX_AMOUNT)
      conflict(adjustmentDelta===undefined?"PAYROLL_SETTLEMENT_AMOUNT_OVERFLOW":"PAYROLL_ADJUSTMENT_PROJECTED_TOTAL_INVALID");
    const core={centerId,periodId,periodVersion:period.version,periodStartDate:period.startDate,
      periodEndDate:period.endDate,staffMemberId:staffId,days,
      adjustments:adjustmentLedger.adjustments,adjustmentsMinor:adjustmentLedger.totalMinor,
      extraTimeDecisions,extraTimeMinor,amountMinor,
      warnings:[...new Set(warnings)].sort()};
    const sourceFingerprint=await sha256(JSON.stringify(core));
    return {...core,sourceFingerprint};
  }

  async finalize(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    periodId:PeriodId,staffId:StaffId,expectedFingerprint:string,
    acknowledgedWarnings:string[],idempotencyKey:string):Promise<Settlement>{
    await this.authorize(principal,centerId,"finalize");
    if(!keyPattern.test(idempotencyKey)||!hashPattern.test(expectedFingerprint)||
       !Array.isArray(acknowledgedWarnings)||acknowledgedWarnings.some(x=>typeof x!=="string"))invalid();
    const agreed=[...new Set(acknowledgedWarnings)].sort();
    if(agreed.length!==acknowledgedWarnings.length||agreed.length>366*2)invalid();
    const replay=await this.findByKey(centerId,idempotencyKey);
    if(replay){
      if(replay.period_id!==periodId||replay.staff_member_id!==staffId||
        replay.source_fingerprint!==expectedFingerprint||
        replay.acknowledged_warnings_json!==JSON.stringify(agreed))
        conflict("PAYROLL_SETTLEMENT_IDEMPOTENCY_MISMATCH");
      return project(replay);
    }
    const current=await this.findByStaff(centerId,periodId,staffId);
    if(current)conflict("PAYROLL_SETTLEMENT_ALREADY_FINALIZED");
    // Capture the exact source rows used to compute the confirmed snapshot.
    const readSet=new PayrollSourceReadSet();
    const preview=await this.preview(context,principal,centerId,periodId,staffId,readSet);
    if(preview.warnings.some(w=>w.startsWith("EXTRA_TIME_PENDING:")))
      conflict("PAYROLL_SETTLEMENT_EXTRA_TIME_PENDING");
    if(preview.sourceFingerprint!==expectedFingerprint)conflict("PAYROLL_SETTLEMENT_SOURCE_CHANGED");
    if(JSON.stringify(preview.warnings)!==JSON.stringify(agreed))
      conflict("PAYROLL_SETTLEMENT_WARNINGS_UNACKNOWLEDGED");
    const id=createCanonicalId<"payroll_staff_settlement">(),now=this.clock().toISOString();
    const event=createAuditEvent(context,"PAYROLL_STAFF_FINALIZED","payroll_staff_settlement",id,
      {centerId,periodId,staffMemberId:staffId,periodVersion:preview.periodVersion,
        dayCount:preview.days.length,warningCount:preview.warnings.length},
      {type:"user",id:principal.userId},now);
    try {
      await new D1AtomicWriter(this.db).commit([
        // Revalidate every captured source in the same atomic batch, before any settlement write.
        ...readSet.assertions(this.db),
        this.db.prepare("INSERT INTO payroll_staff_settlements("+
          "id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,"+
          "snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,"+
          "finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(id,periodId,centerId,staffId,preview.periodVersion,preview.periodStartDate,
            preview.periodEndDate,JSON.stringify(preview),preview.amountMinor,preview.sourceFingerprint,
            JSON.stringify(agreed),idempotencyKey,principal.userId,now),
        this.db.prepare("INSERT INTO payroll_period_date_locks("+
          "period_id,first_settlement_id,locked_by_user_id,locked_at)"+
          " SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM payroll_period_date_locks WHERE period_id=?)")
          .bind(periodId,id,principal.userId,now,periodId),
        this.db.prepare("WITH RECURSIVE dates(day) AS ("+
          "SELECT ? UNION ALL SELECT date(day,'+1 day') FROM dates WHERE day<?)"+
          " INSERT INTO payroll_daily_edit_locks("+
          "center_id,staff_member_id,work_date,settlement_id,locked_at)"+
          " SELECT ?,?,day,?,? FROM dates")
          .bind(preview.periodStartDate,preview.periodEndDate,centerId,staffId,id,now),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    }catch(cause){
      const after=await this.findByKey(centerId,idempotencyKey);
      if(after&&after.period_id===periodId&&after.staff_member_id===staffId&&
         after.source_fingerprint===expectedFingerprint&&
         after.acknowledged_warnings_json===JSON.stringify(agreed))return project(after);
      // The source assertions deliberately fail closed on a mismatched multiset.
      // Malformed source JSON is also a conflict, never permission to retry a stale snapshot.
      if(/malformed JSON/i.test(String(cause)))conflict("PAYROLL_SETTLEMENT_SOURCE_CHANGED");
      writeFailure(cause);
    }
    return this.get(principal,centerId,id);
  }

  async markPaid(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    settlementId:SettlementId,paymentDate:string,paymentReference:string,
    idempotencyKey:string):Promise<Settlement>{
    await this.authorize(principal,centerId,"pay");
    if(!isCalendarDate(paymentDate)||typeof paymentReference!=="string"||
      paymentReference.trim().length<3||paymentReference.trim().length>160||
      !keyPattern.test(idempotencyKey))invalid();
    const reference=paymentReference.trim();
    const existing=await this.db.prepare(
      "SELECT * FROM payroll_staff_payment_events WHERE idempotency_key=?")
      .bind(idempotencyKey).first<PaidRow>();
    if(existing){
      if(existing.settlement_id!==settlementId||existing.payment_date!==paymentDate||
        existing.payment_reference!==reference)conflict("PAYROLL_PAYMENT_IDEMPOTENCY_MISMATCH");
      return this.get(principal,centerId,settlementId);
    }
    const target=await this.get(principal,centerId,settlementId);
    if(target.status==="PAID")conflict("PAYROLL_STAFF_ALREADY_PAID");
    const id=createCanonicalId<"payroll_payment_event">(),now=this.clock().toISOString();
    const event=createAuditEvent(context,"PAYROLL_STAFF_MARKED_PAID","payroll_staff_payment_event",id,
      {centerId,periodId:target.periodId,staffMemberId:target.staffMemberId,settlementId},
      {type:"user",id:principal.userId},now);
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO payroll_staff_payment_events("+
          "id,settlement_id,payment_date,payment_reference,paid_by_user_id,paid_at,idempotency_key)"+
          " VALUES(?,?,?,?,?,?,?)")
          .bind(id,settlementId,paymentDate,reference,principal.userId,now,idempotencyKey),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    }catch(cause){
      const after=await this.db.prepare("SELECT * FROM payroll_staff_payment_events WHERE idempotency_key=?")
        .bind(idempotencyKey).first<PaidRow>();
      if(after&&after.settlement_id===settlementId&&
         after.payment_date===paymentDate&&after.payment_reference===reference)
        return this.get(principal,centerId,settlementId);
      writeFailure(cause);
    }
    return this.get(principal,centerId,settlementId);
  }

  async get(principal:AccessPrincipal,centerId:CenterId,id:SettlementId):Promise<Settlement>{
    await this.authorize(principal,centerId,"read");
    const row=await this.db.prepare(SELECT_SETTLEMENT+" WHERE s.center_id=? AND s.id=?")
      .bind(centerId,id).first<SettlementRow>();
    if(!row)notFound();
    return project(row);
  }

  async periodAggregate(principal:AccessPrincipal,centerId:CenterId,
    periodId:PeriodId):Promise<SettlementPeriodAggregate>{
    await this.authorize(principal,centerId,"read");
    const period=await new PayrollPeriodService(this.db,this.access,this.clock).get(principal,centerId,periodId);
    const rows=await this.db.prepare(SELECT_SETTLEMENT+" WHERE s.center_id=? AND s.period_id=? ORDER BY s.staff_member_id ASC")
      .bind(centerId,periodId).all<SettlementRow>();
    const eligible=await this.db.prepare("SELECT count(*) n FROM ("+
      "SELECT staff_member_id FROM workforce_shift_assignments WHERE center_id=? AND work_date BETWEEN ? AND ?"+
      " UNION SELECT staff_member_id FROM workforce_timekeeping_sessions WHERE center_id=? AND work_date BETWEEN ? AND ?"+
      " UNION SELECT staff_member_id FROM payroll_daily_override_events WHERE center_id=? AND work_date BETWEEN ? AND ?"+
      " UNION SELECT staff_member_id FROM payroll_period_staff_adjustments WHERE center_id=? AND period_id=?"+
      ")").bind(centerId,period.startDate,period.endDate,
        centerId,period.startDate,period.endDate,centerId,period.startDate,period.endDate,
        centerId,periodId)
      .first<{n:number}>();
    const settlements=rows.results.map(project);
    const count=settlements.length,paid=settlements.filter(x=>x.status==="PAID").length,eligibleCount=eligible?.n??0;
    return {periodId,centerId,eligibleStaffCount:eligibleCount,
      finalizedStaffCount:count,paidStaffCount:paid,
      stage:eligibleCount===0||count===0?"NONE":count<eligibleCount?"SOME_FINALIZED":
        paid===count?"ALL_PAID":"ALL_FINALIZED",settlements};
  }

  private async authorize(principal:AccessPrincipal,centerId:CenterId,
    level:"read"|"finalize"|"pay"):Promise<void>{
    const scope={centerId};
    await this.access.authorizeSurface(principal,"BO",scope);
    await this.access.authorize(principal,"payroll.settlement.view",scope);
    if(level==="finalize"){
      await this.access.authorize(principal,"payroll.settlement.manage",scope);
      if(!(await this.access.hasFounderCenterAuthority(principal,centerId)))
        throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Payroll financial writes require an active Founder and Center",category:"forbidden",httpStatus:403});
    }
    if(level==="pay")await this.access.authorize(principal,"payroll.settlement.mark_paid",scope);
    if(level!=="pay"){
      await this.access.authorize(principal,"payroll.daily.view",scope);
      await this.access.authorize(principal,"payroll.period.view",scope);
    }
  }

  private findByKey(centerId:CenterId,key:string):Promise<SettlementRow|null>{
    return this.db.prepare(SELECT_SETTLEMENT+
      " WHERE s.center_id=? AND s.finalize_idempotency_key=?")
      .bind(centerId,key).first<SettlementRow>();
  }
  private findByStaff(centerId:CenterId,periodId:PeriodId,staffId:StaffId):Promise<SettlementRow|null>{
    return this.db.prepare(SELECT_SETTLEMENT+
      " WHERE s.center_id=? AND s.period_id=? AND s.staff_member_id=?")
      .bind(centerId,periodId,staffId).first<SettlementRow>();
  }
}

const SELECT_SETTLEMENT="SELECT s.*, p.id payment_event_id,p.payment_date,p.payment_reference,p.paid_at"+
  " FROM payroll_staff_settlements s LEFT JOIN payroll_staff_payment_events p ON p.settlement_id=s.id";

function project(row:SettlementRow):Settlement{
  return {id:row.id as SettlementId,periodId:row.period_id as PeriodId,centerId:row.center_id as CenterId,
    staffMemberId:row.staff_member_id as StaffId,amountMinor:row.amount_minor,
    status:row.payment_event_id?"PAID":"FINALIZED",periodVersion:row.period_version,
    periodStartDate:row.period_start_date,periodEndDate:row.period_end_date,
    sourceFingerprint:row.source_fingerprint,acknowledgedWarnings:JSON.parse(row.acknowledged_warnings_json) as string[],
    snapshot:JSON.parse(row.snapshot_json) as SettlementPreview,
    finalizedAt:row.finalized_at,finalizedByUserId:row.finalized_by_user_id,
    payment:row.payment_event_id?{id:row.payment_event_id,date:row.payment_date??"",
      reference:row.payment_reference??"",paidAt:row.paid_at??""}:null};
}
async function sha256(value:string):Promise<string>{
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid payroll settlement request",category:"validation",httpStatus:400});
}
function notFound():never{
  throw new DomainError({code:ErrorCode.NotFound,message:"Payroll settlement not found",category:"not_found",httpStatus:404});
}
function conflict(message:string):never{
  throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
function writeFailure(cause:unknown):never{
  const text=String(cause);
  if(text.includes("PAYROLL_SETTLEMENT_EXTRA_TIME_PENDING"))conflict("PAYROLL_SETTLEMENT_EXTRA_TIME_PENDING");
  if(text.includes("PAYROLL_")||text.includes("UNIQUE constraint failed")||
    text.includes("FOREIGN KEY constraint failed"))conflict("PAYROLL_SETTLEMENT_CONFLICT");
  if(text.includes("CHECK constraint failed"))invalid();
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,
    message:"Payroll settlement storage unavailable",category:"infrastructure",httpStatus:503});
}
