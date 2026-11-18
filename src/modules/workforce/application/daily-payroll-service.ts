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
import { observedAll, observedFirst, type PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";
import { WorkforceDailySalaryResolver } from "./daily-salary-resolver";
import type { SalaryDay, DailySalaryStatus } from "../domain/daily-salary";
import { resolvePayrollVerifiedNames } from "./payroll-verified-name";

type StaffId=CanonicalId<"staff_member">;
interface OverrideRow {
  id:string;center_id:string;staff_member_id:string;work_date:string;version:number;
  paid_minutes:number;amount_minor:number;reason:string;
  base_calculation_version:string;base_fingerprint:string;idempotency_key:string;
  created_by_user_id:string;created_at:string;
}
interface DayKey {staff_member_id:string;work_date:string}
export interface DayOverride {
  id:string;version:number;paidMinutes:number;amountMinor:number;reason:string;
  baseFingerprint:string;createdByUserId:string;createdAt:string;
}
export interface DailyPayrollRow {
  source: {
    attendance:Array<{sessionId:string;status:string;recordedCheckInAt:string;recordedCheckOutAt:string|null;
      effectiveCheckInAt:string;effectiveCheckOutAt:string|null;correctionId:string|null}>;
    coverage:Array<{assignmentId:string;coverageMode:string;startLocal:string|null;endLocal:string|null}>;
  };
  base:SalaryDay;
  effective:{status:DailySalaryStatus;paidMinutes:number|null;amountMinor:number|null};
  override:DayOverride|null;overrideStale:boolean;overrideVersion:number;
  sourceFingerprint:string;
}
export type BoDailyPayrollReadRow=DailyPayrollRow & {staffLegalFullName:string|null};
export interface DailyPayrollPage {data:BoDailyPayrollReadRow[];total:number;nextOffset:number|null}
export interface DailyPayrollRange {
  centerId:CenterId;startDate:string;endDate:string;
  staffMemberId?:StaffId;limit?:number;offset?:number;
}
export interface DailyOverrideInput {
  paidMinutes:number;amountMinor:number;reason:string;expectedVersion:number;
  expectedBaseFingerprint:string;
}
const MAX_OVERRIDE_AMOUNT=1_000_000_000_000;
export class DailyPayrollService {
  private readonly resolver:WorkforceDailySalaryResolver;
  constructor(
    private readonly db:D1Database,
    private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,
    private readonly clock:()=>Date=()=>new Date(),
    private readonly readSet?:PayrollSourceReadSet,
  ){this.resolver=new WorkforceDailySalaryResolver(db,readSet);}

  async list(context:RequestContext,principal:AccessPrincipal,range:DailyPayrollRange):Promise<DailyPayrollPage>{
    await this.authorize(principal,range.centerId,false);
    validateRange(range.startDate,range.endDate);
    const limit=range.limit??50,offset=range.offset??0;
    if(!Number.isSafeInteger(limit)||limit<1||limit>100||
       !Number.isSafeInteger(offset)||offset<0||offset>1_000_000)invalid();
    const where="center_id=? AND work_date BETWEEN ? AND ?"+
      (range.staffMemberId?" AND staff_member_id=?":"");
    const values=[range.centerId,range.startDate,range.endDate,...(range.staffMemberId?[range.staffMemberId]:[])];
    const set="SELECT staff_member_id,work_date FROM workforce_shift_assignments WHERE "+where+
      " UNION SELECT staff_member_id,work_date FROM workforce_timekeeping_sessions WHERE "+where+
      " UNION SELECT staff_member_id,work_date FROM payroll_daily_override_events WHERE "+where;
    const bound=[...values,...values,...values];
    const [rows,count]=await Promise.all([
      this.db.prepare("SELECT staff_member_id,work_date FROM ("+set+") ORDER BY work_date DESC,staff_member_id ASC LIMIT ? OFFSET ?")
        .bind(...bound,limit,offset).all<DayKey>(),
      this.db.prepare("SELECT count(*) total FROM ("+set+")").bind(...bound).first<{total:number}>(),
    ]);
    const data:DailyPayrollRow[]=[];
    for(const key of rows.results)
      data.push(await this.project(range.centerId,key.staff_member_id as StaffId,key.work_date));
    await this.auditRead(context,principal,range.centerId,range.startDate,range.endDate,data.length);
    const total=count?.total??0;
    return {data:await this.enrichBoRead(data),total,nextOffset:offset+limit<total?offset+limit:null};
  }

  async get(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    staffId:StaffId,workDate:string):Promise<BoDailyPayrollReadRow>{
    await this.authorize(principal,centerId,false);
    if(!isDate(workDate))invalid();
    await this.requireSource(centerId,staffId,workDate);
    const row=await this.project(centerId,staffId,workDate);
    await this.auditRead(context,principal,centerId,workDate,workDate,1);
    return (await this.enrichBoRead([row]))[0]!;
  }

  /** Internal candidate only, same BO daily read authorization and existing range-audit contract. */
  async getSettlementRange(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    staffId:StaffId,startDate:string,endDate:string,workDates:readonly string[]):Promise<DailyPayrollRow[]>{
    await this.authorize(principal,centerId,false);
    const span=(Date.parse(endDate+"T00:00:00Z")-Date.parse(startDate+"T00:00:00Z"))/86400000+1;
    if(!isDate(startDate)||!isDate(endDate)||!Number.isInteger(span)||span<1||span>366||
      new Set(workDates).size!==workDates.length||workDates.some(d=>!isDate(d)||d<startDate||d>endDate))invalid();
    const scope=[centerId,staffId,startDate,endDate];
    const [bases,attendance,coverage,events,locks]=await Promise.all([
      this.resolver.resolveRange(staffId,centerId,startDate,endDate,workDates),
      observedAll<DailyPayrollRow["source"]["attendance"][number]&{work_date:string}>(this.db,this.readSet,{sql:
        "SELECT t.work_date,t.id sessionId,t.status,t.check_in_at recordedCheckInAt,t.check_out_at recordedCheckOutAt,"+
        "coalesce(c.corrected_check_in_at,t.check_in_at) effectiveCheckInAt,"+
        "coalesce(c.corrected_check_out_at,t.check_out_at) effectiveCheckOutAt,c.id correctionId "+
        "FROM workforce_timekeeping_sessions t LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=t.id "+
        "AND NOT EXISTS (SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id) "+
        "WHERE t.center_id=? AND t.staff_member_id=? AND t.work_date BETWEEN ? AND ? ORDER BY t.work_date,t.id",
        columns:["work_date","sessionId","status","recordedCheckInAt","recordedCheckOutAt","effectiveCheckInAt","effectiveCheckOutAt","correctionId"]},scope),
      observedAll<DailyPayrollRow["source"]["coverage"][number]&{work_date:string}>(this.db,this.readSet,{sql:
        "SELECT work_date,id assignmentId,coverage_mode coverageMode,effective_start_local startLocal,effective_end_local endLocal "+
        "FROM workforce_shift_assignments WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date,id",
        columns:["work_date","assignmentId","coverageMode","startLocal","endLocal"]},scope),
      observedAll<OverrideRow>(this.db,this.readSet,{sql:
        "SELECT e.* FROM payroll_daily_override_events e WHERE e.center_id=? AND e.staff_member_id=? AND e.work_date BETWEEN ? AND ? "+
        "AND NOT EXISTS(SELECT 1 FROM payroll_daily_override_events n WHERE n.center_id=e.center_id AND n.staff_member_id=e.staff_member_id AND n.work_date=e.work_date AND n.version>e.version) ORDER BY e.work_date",
        columns:["id","center_id","staff_member_id","work_date","version","paid_minutes","amount_minor","reason","base_calculation_version","base_fingerprint","idempotency_key","created_by_user_id","created_at"]},scope),
      observedAll<{work_date:string}>(this.db,this.readSet,{sql:
        "SELECT work_date FROM payroll_daily_edit_locks WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date",
        columns:["work_date"]},scope),
    ]);
    const rows:DailyPayrollRow[]=[];
    for(const base of bases){
      const workDate=base.workDate;
      const source={
        attendance:attendance.results.filter(r=>r.work_date===workDate).map(r=>({sessionId:r.sessionId,status:r.status,recordedCheckInAt:r.recordedCheckInAt,recordedCheckOutAt:r.recordedCheckOutAt,effectiveCheckInAt:r.effectiveCheckInAt,effectiveCheckOutAt:r.effectiveCheckOutAt,correctionId:r.correctionId})),
        coverage:coverage.results.filter(r=>r.work_date===workDate).map(r=>({assignmentId:r.assignmentId,coverageMode:r.coverageMode,startLocal:r.startLocal,endLocal:r.endLocal})),
      };
      const event=events.results.find(e=>e.work_date===workDate)??null;
      if(!source.attendance.length&&!source.coverage.length&&!event)notFound();
      rows.push(await this.projectFacts(base,source,event,locks.results.some(l=>l.work_date===workDate)));
    }
    await this.auditRead(context,principal,centerId,startDate,endDate,rows.length);
    return rows;
  }

  private async enrichBoRead(rows:readonly DailyPayrollRow[]):Promise<BoDailyPayrollReadRow[]>{
    const names=await resolvePayrollVerifiedNames(this.db,rows.map(row=>row.base.staffMemberId),[]);
    return rows.map(row=>({...row,staffLegalFullName:names.staff.get(row.base.staffMemberId)??null}));
  }

  /** PAP-809: narrow canonical daily projection for the linked StaffMember only. */
  async getForOwnIncome(principal:AccessPrincipal,centerId:CenterId,
    workDate:string):Promise<DailyPayrollRow>{
    const staffId=principal.staffMemberId;
    if(!staffId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,
      message:"Linked StaffMember required",category:"forbidden",httpStatus:403});
    await this.access.authorize(principal,"payroll.income.view_own",
      {centerId,targetStaffMemberId:staffId});
    if(!isDate(workDate))invalid();
    await this.requireSource(centerId,staffId,workDate);
    return this.project(centerId,staffId,workDate);
  }

  async override(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    staffId:StaffId,workDate:string,raw:DailyOverrideInput,idempotencyKey:string):Promise<DailyPayrollRow>{
    await this.authorize(principal,centerId,true);
    if(!isDate(workDate)||!raw||!Number.isSafeInteger(raw.paidMinutes)||raw.paidMinutes<0||raw.paidMinutes>1440||
       !Number.isSafeInteger(raw.amountMinor)||raw.amountMinor<0||raw.amountMinor>MAX_OVERRIDE_AMOUNT||
       !Number.isSafeInteger(raw.expectedVersion)||raw.expectedVersion<0||
       typeof raw.reason!=="string"||raw.reason.trim().length<10||raw.reason.trim().length>1000||
       typeof raw.expectedBaseFingerprint!=="string"||
       !/^[a-f0-9]{64}$/.test(raw.expectedBaseFingerprint)||
       typeof idempotencyKey!=="string"||!/^[a-zA-Z0-9._:-]{8,160}$/.test(idempotencyKey))invalid();
    await this.requireSource(centerId,staffId,workDate);
    const input={...raw,reason:raw.reason.trim()};
    const replay=await this.db.prepare("SELECT * FROM payroll_daily_override_events WHERE center_id=? AND idempotency_key=?")
      .bind(centerId,idempotencyKey).first<OverrideRow>();
    if(replay){
      if(replay.staff_member_id!==staffId||replay.work_date!==workDate||
         replay.paid_minutes!==input.paidMinutes||replay.amount_minor!==input.amountMinor||
         replay.reason!==input.reason||replay.version!==input.expectedVersion+1||
         replay.base_fingerprint!==input.expectedBaseFingerprint)conflict("PAYROLL_DAILY_IDEMPOTENCY_MISMATCH");
      return this.project(centerId,staffId,workDate);
    }
    const before=await this.project(centerId,staffId,workDate);
    if(before.base.status!=="READY"||before.sourceFingerprint!==input.expectedBaseFingerprint)
      conflict("PAYROLL_DAILY_SOURCE_CHANGED_OR_PENDING");
    if(before.overrideVersion!==input.expectedVersion)conflict("PAYROLL_DAILY_STALE_VERSION");
    const id=createCanonicalId<"payroll_daily_override">(),now=this.clock().toISOString();
    const event=createAuditEvent(context,"PAYROLL_DAILY_OVERRIDE_ADDED","payroll_daily_override",id,{
      centerId,staffMemberId:staffId,workDate,version:input.expectedVersion+1,
      baseCalculationVersion:before.base.calculationVersion,
      // Deliberately do not put salary amount, reason or sensitive narrative in audit payload.
    },{type:"user",id:principal.userId},now);
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO payroll_daily_override_events("+
          "id,center_id,staff_member_id,work_date,version,paid_minutes,amount_minor,reason,"+
          "base_calculation_version,base_fingerprint,idempotency_key,created_by_user_id,created_at)"+
          " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(id,centerId,staffId,workDate,input.expectedVersion+1,input.paidMinutes,input.amountMinor,
            input.reason,before.base.calculationVersion,input.expectedBaseFingerprint,idempotencyKey,principal.userId,now),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    }catch(cause){
      const row=await this.db.prepare("SELECT * FROM payroll_daily_override_events WHERE center_id=? AND idempotency_key=?")
        .bind(centerId,idempotencyKey).first<OverrideRow>();
      if(row&&row.staff_member_id===staffId&&row.work_date===workDate&&
         row.paid_minutes===input.paidMinutes&&row.amount_minor===input.amountMinor&&
         row.reason===input.reason&&row.version===input.expectedVersion+1&&
         row.base_fingerprint===input.expectedBaseFingerprint)
        return this.project(centerId,staffId,workDate);
      writeFailure(cause);
    }
    return this.project(centerId,staffId,workDate);
  }

  private async project(centerId:CenterId,staffId:StaffId,workDate:string):Promise<DailyPayrollRow>{
    const [base,source]=await Promise.all([
      this.resolver.resolve(staffId,centerId,workDate),this.sourceFacts(centerId,staffId,workDate),
    ]);
    const event=await observedFirst<OverrideRow>(this.db,this.readSet,{sql:"SELECT * FROM payroll_daily_override_events WHERE center_id=?"+
      " AND staff_member_id=? AND work_date=? ORDER BY version DESC LIMIT 1",columns:["id","center_id","staff_member_id","work_date","version","paid_minutes","amount_minor","reason","base_calculation_version","base_fingerprint","idempotency_key","created_by_user_id","created_at"]},[centerId,staffId,workDate]);
    const locked=await observedFirst<{locked:number}>(this.db,this.readSet,{sql:"SELECT 1 locked FROM payroll_daily_edit_locks"+
      " WHERE center_id=? AND staff_member_id=? AND work_date=?",columns:["locked"]},[centerId,staffId,workDate]);
    return this.projectFacts(base,source,event,!!locked);
  }
  private async projectFacts(base:SalaryDay,source:DailyPayrollRow["source"],event:OverrideRow|null,locked:boolean):Promise<DailyPayrollRow>{
    const fingerprint=await fingerprintSource(base);
    // Never silently reuse an override if rate, Timekeeping or coverage inputs have changed.
    const stale=!!event&&(event.base_fingerprint!==fingerprint||base.status!=="READY");
    const override:DayOverride|null=event?{
      id:event.id,version:event.version,paidMinutes:event.paid_minutes,amountMinor:event.amount_minor,
      reason:event.reason,baseFingerprint:event.base_fingerprint,
      createdByUserId:event.created_by_user_id,createdAt:event.created_at,
    }:null;
    // A finalized Staff×day is externally immutable; PAP-807 writes lock in settlement transaction.
    if(locked && !event && base.status!=="READY")
      return {base,source,effective:{status:"RECONCILIATION_REQUIRED",paidMinutes:null,amountMinor:null},
        override,overrideStale:true,overrideVersion:0,sourceFingerprint:fingerprint};
    return {
      base,source,effective:stale
        ?{status:"RECONCILIATION_REQUIRED",paidMinutes:null,amountMinor:null}
        :event
          ?{status:"READY",paidMinutes:event.paid_minutes,amountMinor:event.amount_minor}
          :{status:base.status,paidMinutes:base.paidMinutes,amountMinor:base.amountMinor},
      override,overrideStale:stale,overrideVersion:event?.version??0,sourceFingerprint:fingerprint,
    };
  }
  private async sourceFacts(centerId:CenterId,staffId:StaffId,workDate:string):Promise<DailyPayrollRow["source"]>{
    const [attendance,coverage]=await Promise.all([
      observedAll<DailyPayrollRow["source"]["attendance"][number]>(this.db,this.readSet,{sql:
        "SELECT t.id sessionId,t.status,t.check_in_at recordedCheckInAt,t.check_out_at recordedCheckOutAt,"+
        "coalesce(c.corrected_check_in_at,t.check_in_at) effectiveCheckInAt,"+
        "coalesce(c.corrected_check_out_at,t.check_out_at) effectiveCheckOutAt,c.id correctionId "+
        "FROM workforce_timekeeping_sessions t "+
        "LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=t.id "+
        "AND NOT EXISTS (SELECT 1 FROM workforce_timekeeping_corrections n "+
        "WHERE n.supersedes_correction_id=c.id) "+
        "WHERE t.center_id=? AND t.staff_member_id=? AND t.work_date=? ORDER BY t.id",columns:["sessionId","status","recordedCheckInAt","recordedCheckOutAt","effectiveCheckInAt","effectiveCheckOutAt","correctionId"]},[centerId,staffId,workDate]),
      observedAll<DailyPayrollRow["source"]["coverage"][number]>(this.db,this.readSet,{sql:
        "SELECT id assignmentId,coverage_mode coverageMode,effective_start_local startLocal,"+
        "effective_end_local endLocal FROM workforce_shift_assignments "+
        "WHERE center_id=? AND staff_member_id=? AND work_date=? ORDER BY id",columns:["assignmentId","coverageMode","startLocal","endLocal"]},[centerId,staffId,workDate]),
    ]);
    return {attendance:attendance.results,coverage:coverage.results};
  }
  private async requireSource(centerId:CenterId,staffId:StaffId,workDate:string):Promise<void>{
    const found=await observedFirst<{ok:number}>(this.db,this.readSet,{sql:
      "SELECT 1 ok FROM workforce_shift_assignments WHERE center_id=? AND staff_member_id=? AND work_date=?"+
      " UNION SELECT 1 ok FROM workforce_timekeeping_sessions WHERE center_id=? AND staff_member_id=? AND work_date=?"+
      " UNION SELECT 1 ok FROM payroll_daily_override_events WHERE center_id=? AND staff_member_id=? AND work_date=? LIMIT 1",columns:["ok"]},[centerId,staffId,workDate,centerId,staffId,workDate,centerId,staffId,workDate]);
    if(!found)notFound();
  }
  private async authorize(principal:AccessPrincipal,centerId:CenterId,write:boolean):Promise<void>{
    await this.access.authorizeSurface(principal,"BO",{centerId});
    await this.access.authorize(principal,"payroll.daily.view",{centerId});
    if(write)await this.access.authorize(principal,"payroll.daily.manage",{centerId});
  }
  private async auditRead(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,
    startDate:string,endDate:string,records:number):Promise<void>{
    const event=createAuditEvent(context,"PAYROLL_DAILY_VIEWED","payroll_daily",null,
      {centerId,startDate,endDate,records},{type:"user",id:principal.userId},this.clock().toISOString());
    await new AuditRepository(this.db).prepareAppend(event).run();
  }
}
async function fingerprintSource(base:SalaryDay):Promise<string>{
  const json=JSON.stringify(base);
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(json));
  return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join("");
}
function isDate(value:string):boolean {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const y=Number(value.slice(0,4)),m=Number(value.slice(5,7)),d=Number(value.slice(8,10));
  const date=new Date(Date.UTC(y,m-1,d));
  return date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d;
}
function validateRange(start:string,end:string):void {
  if(!isDate(start)||!isDate(end)||start>end||
    (Date.parse(end+"T00:00:00Z")-Date.parse(start+"T00:00:00Z"))/86400000>30)invalid();
}
function invalid():never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid payroll daily request",category:"validation",httpStatus:400});
}
function notFound():never {
  throw new DomainError({code:ErrorCode.NotFound,message:"Daily payroll source not found in authorized Center",category:"not_found",httpStatus:404});
}
function conflict(message:string):never {
  throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
function writeFailure(cause:unknown):never {
  const s=String(cause);
  if(s.includes("PAYROLL_DAILY_FINALIZED_LOCK"))conflict("PAYROLL_DAILY_FINALIZED_LOCK");
  if(s.includes("PAYROLL_DAILY_STALE_VERSION"))conflict("PAYROLL_DAILY_STALE_VERSION");
  if(s.includes("UNIQUE constraint failed"))conflict("PAYROLL_DAILY_CONFLICT");
  if(s.includes("CHECK constraint failed"))invalid();
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Daily payroll storage unavailable",category:"infrastructure",httpStatus:503});
}
