import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {CenterId} from "../../modules/center/domain/center";
import {DailyPayrollService} from "../../modules/workforce/application/daily-payroll-service";
import {isCalendarDate} from "../../modules/workforce/domain/payroll-period";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";

type Guard=Pick<AccessService,"authorize"|"authorizeSurface">;
type FrozenRow={period_start_date:string;period_end_date:string;snapshot_json:string;paid_at:string|null};
type FrozenDay={workDate:string;status:string;paidMinutes:number|null;amountMinor:number|null};
type ExtraDecision={workDate:string;decision:string;amountMinor:number|null};
type FrozenProjection={row:FrozenRow;days:FrozenDay[]|null;extra:ExtraDecision[]|null};
export interface OwnDailyIncomeRow {
 workDate:string;status:"DRAFT"|"FINALIZED"|"PAID"|"UNAVAILABLE";
 calculationStatus:string;paidMinutes:number|null;standardMinor:number|null;
 extraTimeMinor:number|null;extraTimePending:boolean;amountMinor:number|null;
}
const amount=(value:unknown):number|null=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0&&value<=1_000_000_000_000?value:null;
function sum(values:readonly unknown[]):number|null{
 let total=0;
 for(const value of values){const n=amount(value);if(n===null)return null;total+=n;}
 return amount(total);
}
function unavailable(workDate:string,calculationStatus:string):OwnDailyIncomeRow{
 return {workDate,status:"UNAVAILABLE",calculationStatus,paidMinutes:null,standardMinor:null,
  extraTimeMinor:null,extraTimePending:false,amountMinor:null};
}
function decode(row:FrozenRow):FrozenProjection{
 try{
  const snapshot=JSON.parse(row.snapshot_json) as {days?:FrozenDay[];extraTimeDecisions?:ExtraDecision[]}|null;
  return {row,days:Array.isArray(snapshot?.days)?snapshot.days:null,
   extra:Array.isArray(snapshot?.extraTimeDecisions)?snapshot.extraTimeDecisions:null};
 }catch{return {row,days:null,extra:null};}
}
/** PAP-2429: frozen Staff-self daily projection; never recalculate settled historical money. */
function frozenDay(workDate:string,source:FrozenProjection):OwnDailyIncomeRow{
 if(!source.days||!source.extra)return unavailable(workDate,"SNAPSHOT_UNAVAILABLE");
 const days=source.days.filter(day=>day?.workDate===workDate);
 const decisions=source.extra.filter(day=>day?.workDate===workDate&&day.decision==="APPROVED");
 if(days.length!==1)return unavailable(workDate,"SNAPSHOT_DAY_UNAVAILABLE");
 const day=days[0]!;
 const standardMinor=amount(day.amountMinor),extraTimeMinor=sum(decisions.map(d=>d.amountMinor));
 return {workDate,status:source.row.paid_at?"PAID":"FINALIZED",calculationStatus:day.status,
  paidMinutes:amount(day.paidMinutes),standardMinor,extraTimeMinor,extraTimePending:false,
  amountMinor:standardMinor===null||extraTimeMinor===null?null:sum([standardMinor,extraTimeMinor])};
}
/** Bounded TOS consumer projection. No BO aggregate, rate/actor IDs, period adjustment allocation or writes. */
export async function listOwnDailyIncome(db:D1Database,access:Guard,principal:AccessPrincipal,
 centerId:CenterId,startDate:string,endDate:string):Promise<{data:OwnDailyIncomeRow[]}>{
 const staff=principal.staffMemberId;
 if(!staff)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Linked StaffMember required",category:"forbidden",httpStatus:403});
 await access.authorize(principal,"payroll.income.view_own",{centerId,targetStaffMemberId:staff});
 const span=(Date.parse(endDate+"T00:00:00Z")-Date.parse(startDate+"T00:00:00Z"))/86400000+1;
 if(!isCalendarDate(startDate)||!isCalendarDate(endDate)||!Number.isInteger(span)||span<1||span>31)
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid own daily income range",category:"validation",httpStatus:400});
 const scope=[centerId,staff,startDate,endDate];
 const dates=await db.prepare("SELECT work_date FROM ("+
  "SELECT work_date FROM workforce_shift_assignments WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
  " UNION SELECT work_date FROM workforce_timekeeping_sessions WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
  " UNION SELECT work_date FROM payroll_daily_override_events WHERE center_id=? AND staff_member_id=? AND work_date BETWEEN ? AND ?"+
  ") ORDER BY work_date").bind(...scope,...scope,...scope).all<{work_date:string}>();
 const loadFrozen=async()=> (await db.prepare(
  "SELECT s.period_start_date,s.period_end_date,s.snapshot_json,p.paid_at FROM payroll_staff_settlements s"+
  " LEFT JOIN payroll_staff_payment_events p ON p.settlement_id=s.id"+
  " WHERE s.center_id=? AND s.staff_member_id=? AND s.period_end_date>=? AND s.period_start_date<=?")
  .bind(...scope).all<FrozenRow>()).results.map(decode);
 // Only a proven cancellation releases an archived range under MIG-0182.
 // Historical archived periods without a Staff settlement cannot become live estimates.
 const loadArchived=async()=> (await db.prepare(
  "SELECT p.start_date,p.end_date FROM payroll_periods p WHERE p.center_id=?"+
  " AND p.status='ARCHIVED' AND p.end_date>=? AND p.start_date<=?"+
  " AND NOT EXISTS (SELECT 1 FROM payroll_period_cancellations c WHERE c.period_id=p.id"+
  " AND c.center_id=p.center_id AND p.version=c.previous_version+1)")
  .bind(centerId,startDate,endDate).all<{start_date:string;end_date:string}>()).results;
 const [frozen,archived]=await Promise.all([loadFrozen(),loadArchived()]);
 const workDates=new Set(dates.results.map(d=>d.work_date));
 for(const source of frozen)for(const day of source.days??[])
  if(day?.workDate>=startDate&&day.workDate<=endDate&&isCalendarDate(day.workDate))workDates.add(day.workDate);
 const [decisions,pending]=await Promise.all([
  db.prepare("SELECT work_date,amount_minor FROM payroll_extra_time_decisions WHERE center_id=? AND staff_member_id=?"+
   " AND work_date BETWEEN ? AND ? AND decision='APPROVED'").bind(...scope).all<{work_date:string;amount_minor:number|null}>(),
  db.prepare("SELECT DISTINCT r.work_date FROM payroll_extra_time_requests r WHERE r.center_id=? AND r.staff_member_id=?"+
   " AND r.work_date BETWEEN ? AND ? AND r.status='PENDING' AND NOT EXISTS"+
   " (SELECT 1 FROM payroll_extra_time_decisions d WHERE d.request_id=r.id)").bind(...scope).all<{work_date:string}>(),
 ]);
 const daily=new DailyPayrollService(db,access);
 const result:OwnDailyIncomeRow[]=[];
 for(const workDate of [...workDates].sort().reverse()){
  const matched=frozen.filter(s=>s.row.period_start_date<=workDate&&s.row.period_end_date>=workDate);
  if(matched.length){result.push(matched.length===1?frozenDay(workDate,matched[0]!):unavailable(workDate,"AMBIGUOUS_SETTLEMENT"));continue;}
  if(archived.some(p=>p.start_date<=workDate&&p.end_date>=workDate)){
   result.push(unavailable(workDate,"ARCHIVED_UNAVAILABLE"));continue;
  }
  const item=await daily.getForOwnIncome(principal,centerId,workDate);
  const standardMinor=item.effective.status==="READY"?amount(item.effective.amountMinor):null;
  const extraTimeMinor=sum(decisions.results.filter(d=>d.work_date===workDate).map(d=>d.amount_minor));
  const extraTimePending=pending.results.some(d=>d.work_date===workDate);
  result.push({workDate,status:"DRAFT",calculationStatus:item.effective.status,
   paidMinutes:item.effective.status==="READY"?amount(item.effective.paidMinutes):null,
   standardMinor,extraTimeMinor,extraTimePending,
   amountMinor:standardMinor===null||extraTimeMinor===null||extraTimePending?null:sum([standardMinor,extraTimeMinor])});
 }
 // Re-read immutable settlements after live calculations so a newly finalized day is never returned as a live estimate.
 const [finalFrozen,finalArchived]=await Promise.all([loadFrozen(),loadArchived()]);
 for(const source of finalFrozen)for(const day of source.days??[])
  if(day?.workDate>=startDate&&day.workDate<=endDate&&isCalendarDate(day.workDate)&&!workDates.has(day.workDate)){
   workDates.add(day.workDate);result.push(unavailable(day.workDate,"SNAPSHOT_UNAVAILABLE"));
  }
 return {data:result.map(row=>{
  const matched=finalFrozen.filter(s=>s.row.period_start_date<=row.workDate&&s.row.period_end_date>=row.workDate);
  return matched.length===1?frozenDay(row.workDate,matched[0]!):
   matched.length?unavailable(row.workDate,"AMBIGUOUS_SETTLEMENT"):
   finalArchived.some(p=>p.start_date<=row.workDate&&p.end_date>=row.workDate)?
    unavailable(row.workDate,"ARCHIVED_UNAVAILABLE"):row;
 }).sort((a,b)=>b.workDate.localeCompare(a.workDate))};
}