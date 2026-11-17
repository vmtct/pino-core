import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {CenterId} from "../../center/domain/center";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {DailyPayrollService} from "./daily-payroll-service";
import {PayrollAdjustmentService} from "./payroll-adjustment-service";
import type {CanonicalId} from "../../../platform/ids/canonical-id";

type Guard=Pick<AccessService,"authorize"|"authorizeSurface"|"hasFounderCenterAuthority">;
type PeriodRow={id:string;name:string;start_date:string;end_date:string;status:"ACTIVE"|"ARCHIVED"};
type SettlementRow={id:string;amount_minor:number;snapshot_json:string;finalized_at:string;
 payment_date:string|null;paid_at:string|null};
export interface OwnIncomePeriod {
 periodId:string;name:string;startDate:string;endDate:string;
 status:"DRAFT"|"FINALIZED"|"PAID"|"ARCHIVED_UNAVAILABLE";
 amountMinor:number|null;standardMinor:number|null;extraTimeMinor:number|null;
 adjustmentsMinor:number|null;paidMinutes:number|null;
 warnings:string[];finalizedAt:string|null;paidAt:string|null;paymentDate:string|null;
 estimateAvailable:boolean;
}
export interface OwnIncomePage {data:OwnIncomePeriod[];total:number;nextOffset:number|null}
/** PAP-809: no caller-supplied staff identity, no BO aggregate, no financial mutations. */
export class StaffIncomeService {
 constructor(private readonly db:D1Database,private readonly access:Guard){}
 private async draft(principal:AccessPrincipal,centerId:CenterId,period:PeriodRow){
  const staff=principal.staffMemberId!;
  const span=(Date.parse(period.end_date+"T00:00:00Z")-
   Date.parse(period.start_date+"T00:00:00Z"))/86400000+1;
  if(!Number.isInteger(span)||span<1||span>366)return null;
  const dates=await this.db.prepare("SELECT work_date FROM ("+
   "SELECT work_date FROM workforce_shift_assignments WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
   " UNION SELECT work_date FROM workforce_timekeeping_sessions WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
   " UNION SELECT work_date FROM payroll_daily_override_events WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
   ") ORDER BY work_date").bind(centerId,staff,period.start_date,period.end_date,
   centerId,staff,period.start_date,period.end_date,
   centerId,staff,period.start_date,period.end_date).all<{work_date:string}>();
  const ledger=await new PayrollAdjustmentService(this.db,this.access)
   .listForOwnIncome(principal,centerId,period.id as CanonicalId<"payroll_period">);
  const decisions=await this.db.prepare("SELECT decision,amount_minor FROM payroll_extra_time_decisions"+
   " WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?")
   .bind(centerId,staff,period.start_date,period.end_date)
   .all<{decision:string;amount_minor:number|null}>();
  const pending=await this.db.prepare("SELECT count(*) n FROM payroll_extra_time_requests r"+
   " WHERE r.center_id=? AND r.staff_member_id=? AND r.status='PENDING'"+
   " AND r.work_date BETWEEN ? AND ? AND NOT EXISTS"+
   " (SELECT 1 FROM payroll_extra_time_decisions d WHERE d.request_id=r.id)")
   .bind(centerId,staff,period.start_date,period.end_date).first<{n:number}>();
  if(pending?.n)return null;
  let standardMinor=0,paidMinutes=0,extraTimeMinor=0;
  const daily=new DailyPayrollService(this.db,this.access);
  for(const row of dates.results){
   const item=await daily.getForOwnIncome(principal,centerId,row.work_date);
   if(item.effective.status!=="READY"||item.effective.amountMinor===null||
    item.effective.paidMinutes===null)return null;
   standardMinor+=item.effective.amountMinor;
   paidMinutes+=item.effective.paidMinutes;
  }
  for(const decision of decisions.results)if(decision.decision==="APPROVED"){
   if(decision.amount_minor===null||decision.amount_minor<0||
    !Number.isSafeInteger(decision.amount_minor))return null;
   extraTimeMinor+=decision.amount_minor;
  }
  if(!dates.results.length&&!ledger.adjustments.length&&!decisions.results.length)return null;
  const amountMinor=standardMinor+extraTimeMinor+ledger.totalMinor;
  if(![standardMinor,extraTimeMinor,amountMinor,paidMinutes].every(Number.isSafeInteger)||
   amountMinor<0||amountMinor>1_000_000_000_000)return null;
  return {amountMinor,standardMinor,extraTimeMinor,adjustmentsMinor:ledger.totalMinor,paidMinutes};
 }
 async list(principal:AccessPrincipal,centerId:CenterId,limit=20,offset=0):Promise<OwnIncomePage>{
  const staff=principal.staffMemberId;
  if(!staff)throw new DomainError({code:ErrorCode.AccessPermissionDenied,
   message:"Linked StaffMember required",category:"forbidden",httpStatus:403});
  await this.access.authorize(principal,"payroll.income.view_own",
   {centerId,targetStaffMemberId:staff});
  if(!Number.isSafeInteger(limit)||limit<1||limit>50||
   !Number.isSafeInteger(offset)||offset<0||offset>10000)
   throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid income pagination",
    category:"validation",httpStatus:400});
  const [periods,count]=await Promise.all([
   this.db.prepare("SELECT id,name,start_date,end_date,status FROM payroll_periods"+
    " WHERE center_id=? ORDER BY start_date DESC,id DESC LIMIT ? OFFSET ?")
    .bind(centerId,limit,offset).all<PeriodRow>(),
   this.db.prepare("SELECT count(*) total FROM payroll_periods WHERE center_id=?")
    .bind(centerId).first<{total:number}>(),
  ]);
  const data:OwnIncomePeriod[]=[];
  for(const period of periods.results){
   const settlement=await this.db.prepare(
    "SELECT s.id,s.amount_minor,s.snapshot_json,s.finalized_at,"+
    "p.payment_date,p.paid_at FROM payroll_staff_settlements s"+
    " LEFT JOIN payroll_staff_payment_events p ON p.settlement_id=s.id"+
    " WHERE s.center_id=? AND s.period_id=? AND s.staff_member_id=?")
    .bind(centerId,period.id,staff).first<SettlementRow>();
   if(!settlement){
    const estimate=period.status==="ACTIVE"?await this.draft(principal,centerId,period):null;
    data.push({periodId:period.id,name:period.name,startDate:period.start_date,
     endDate:period.end_date,status:period.status==="ARCHIVED"?"ARCHIVED_UNAVAILABLE":"DRAFT",
     amountMinor:estimate?.amountMinor??null,standardMinor:estimate?.standardMinor??null,
     extraTimeMinor:estimate?.extraTimeMinor??null,adjustmentsMinor:estimate?.adjustmentsMinor??null,
     paidMinutes:estimate?.paidMinutes??null,warnings:[],finalizedAt:null,paidAt:null,paymentDate:null,
     estimateAvailable:estimate!==null});
    continue;
   }
   // Immutable snapshot is the sole source for FINALIZED/PAID; never recompute historical money.
   const snapshot=JSON.parse(settlement.snapshot_json) as {
    days?:{amountMinor:number|null;paidMinutes:number|null}[];
    adjustmentsMinor?:number;extraTimeMinor?:number;warnings?:string[];
   };
   const days=snapshot.days??[];
   const standardMinor=days.reduce((n,row)=>n+(row.amountMinor??0),0);
   const paidMinutes=days.reduce((n,row)=>n+(row.paidMinutes??0),0);
   data.push({periodId:period.id,name:period.name,startDate:period.start_date,
    endDate:period.end_date,status:settlement.paid_at?"PAID":"FINALIZED",
    amountMinor:settlement.amount_minor,standardMinor,extraTimeMinor:snapshot.extraTimeMinor??0,
    adjustmentsMinor:snapshot.adjustmentsMinor??0,paidMinutes,
    warnings:snapshot.warnings??[],finalizedAt:settlement.finalized_at,
    paidAt:settlement.paid_at,paymentDate:settlement.payment_date,estimateAvailable:false});
  }
  const total=count?.total??0;
  return {data,total,nextOffset:offset+limit<total?offset+limit:null};
 }
}
