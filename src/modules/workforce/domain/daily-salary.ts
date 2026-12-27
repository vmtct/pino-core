/** PAP-800: private, pure daily payroll calculator. Never changes attendance or pay truth. */
export const DAILY_SALARY_VERSION = "PAP-800-v1" as const;
const QUARTER = 15 * 60_000;
const MAX_HOURLY_VND = 1_000_000_000_000;
export type DailySalaryStatus =
  | "READY" | "NO_ATTENDANCE" | "NO_ASSIGNMENT"
  | "PENDING_CHECKOUT" | "RATE_MISSING" | "RECONCILIATION_REQUIRED";
export interface SalaryWindow { startsLocal:string; endsLocal:string; sourceIds:readonly string[] }
export interface SalaryAssignment {
  id:string; status:"ACTIVE"|"CANCELLED";
  coverageMode:"FULL_SHIFT"|"CLASSROOM_TIME"|"CUSTOM_RANGE";
  reconciliationRequired:boolean; windows:readonly SalaryWindow[];
}
export interface SalaryPresence {
  id:string; assignmentId:string|null; status:"OPEN"|"CLOSED";
  checkInAt:string; checkOutAt:string|null; correctionId:string|null;
}
export interface SalaryRate { id:string; effectiveFrom:string; version:number; amountMinor:number }
export interface SalaryDayInput {
  staffMemberId:string; centerId:string; workDate:string; timeZone:string;
  assignments:readonly SalaryAssignment[]; sessions:readonly SalaryPresence[];
  hourlyRate:SalaryRate|null;
}
export interface SalaryDay {
  calculationVersion:typeof DAILY_SALARY_VERSION;
  staffMemberId:string; centerId:string; workDate:string; status:DailySalaryStatus;
  eligibleMinutes?:number|null; paidMinutes:number|null; amountMinor:number|null;
  hourlyRateMinor:number|null; rateEntryId:string|null; rateVersion:number|null;
  assignmentIds:string[]; sessionIds:string[]; correctionIds:string[];
  coverageSourceIds:string[];
  payableIntervals:Array<{startsAt:string;endsAt:string}>;
}
interface Interval {start:number;end:number}
export function calculateDailySalary(input:SalaryDayInput):SalaryDay {
  if(!isDate(input.workDate))throw new Error("DAILY_SALARY_INVALID_WORK_DATE");
  const assignments=[...input.assignments].sort((a,b)=>a.id.localeCompare(b.id));
  const sessions=[...input.sessions].sort((a,b)=>a.id.localeCompare(b.id));
  const rate=input.hourlyRate;
  const base={
    calculationVersion:DAILY_SALARY_VERSION,
    staffMemberId:input.staffMemberId,centerId:input.centerId,workDate:input.workDate,
    hourlyRateMinor:rate?.amountMinor??null,rateEntryId:rate?.id??null,rateVersion:rate?.version??null,
    assignmentIds:assignments.map(x=>x.id),sessionIds:sessions.map(x=>x.id),
    correctionIds:[...new Set(sessions.map(x=>x.correctionId).filter((x):x is string=>!!x))].sort(),
    coverageSourceIds:[...new Set(assignments.flatMap(x=>x.windows.flatMap(w=>w.sourceIds)))].sort(),
  };
  const unresolved=(status:DailySalaryStatus):SalaryDay=>({
    ...base,status,eligibleMinutes:null,paidMinutes:null,amountMinor:null,payableIntervals:[],
  });
  // Vietnam has no current daylight-saving transition; any other zone requires an explicit adapter.
  if(!["Asia/Ho_Chi_Minh","Asia/Saigon"].includes(input.timeZone))
    return unresolved("RECONCILIATION_REQUIRED");
  if(sessions.some(s=>s.status==="OPEN"||!s.checkOutAt))return unresolved("PENDING_CHECKOUT");
  if(!assignments.length)return unresolved("NO_ASSIGNMENT");
  const byId=new Map(assignments.map(a=>[a.id,a]));
  if(sessions.some(s=>!s.assignmentId||!byId.has(s.assignmentId)))
    return unresolved("RECONCILIATION_REQUIRED");
  const windows=new Map<string,Interval[]>();
  for(const a of assignments){
    if(a.status==="CANCELLED"||a.reconciliationRequired||!a.windows.length)
      return unresolved("RECONCILIATION_REQUIRED");
    const refs:Interval[]=[];
    for(const w of a.windows){
      const start=toVietnamInstant(w.startsLocal,input.workDate);
      const end=toVietnamInstant(w.endsLocal,input.workDate);
      if(start===null||end===null||end<=start)return unresolved("RECONCILIATION_REQUIRED");
      refs.push({start,end});
    }
    // CLASSROOM_TIME pays the span from earliest lesson through latest lesson, including gaps.
    windows.set(a.id,a.coverageMode==="CLASSROOM_TIME"
      ?[{start:Math.min(...refs.map(x=>x.start)),end:Math.max(...refs.map(x=>x.end))}]
      :merge(refs));
  }
  if(!sessions.length)return unresolved("NO_ATTENDANCE");
  const payable:Interval[]=[];
  for(const session of sessions){
    const checkIn=toInstant(session.checkInAt),checkOut=toInstant(session.checkOutAt!);
    if(checkIn===null||checkOut===null||checkOut<=checkIn)
      return unresolved("RECONCILIATION_REQUIRED");
    for(const ref of windows.get(session.assignmentId!)??[]){
      const actualIn=Math.max(checkIn,ref.start),actualOut=Math.min(checkOut,ref.end);
      if(actualOut<=actualIn)continue;
      // Late start rounds up; early departure rounds down, in steps relative to the shift boundaries.
      const start=ref.start+Math.ceil((actualIn-ref.start)/QUARTER)*QUARTER;
      const end=ref.end-Math.ceil((ref.end-actualOut)/QUARTER)*QUARTER;
      if(end>start)payable.push({start,end});
    }
  }
  const union=merge(payable);
  const eligibleMinutes=union.reduce((n,x)=>n+(x.end-x.start)/60_000,0);
  if(!Number.isSafeInteger(eligibleMinutes)||eligibleMinutes<0)return unresolved("RECONCILIATION_REQUIRED");
  if(!rate)return {...unresolved("RATE_MISSING"),eligibleMinutes};
  if(!isDate(rate.effectiveFrom)||rate.effectiveFrom>input.workDate||
    !Number.isSafeInteger(rate.version)||rate.version<1||
    !Number.isSafeInteger(rate.amountMinor)||rate.amountMinor<=0||rate.amountMinor>MAX_HOURLY_VND)
    return unresolved("RECONCILIATION_REQUIRED");
  const paidMinutes=eligibleMinutes;
  // VND minor = 1 VND. Combine all day minutes then round half-up once (never per shift).
  const amount=(BigInt(paidMinutes)*BigInt(rate.amountMinor)+30n)/60n;
  if(amount>BigInt(Number.MAX_SAFE_INTEGER))return unresolved("RECONCILIATION_REQUIRED");
  return {...base,status:"READY",eligibleMinutes,paidMinutes,amountMinor:Number(amount),
    payableIntervals:union.map(x=>({startsAt:new Date(x.start).toISOString(),endsAt:new Date(x.end).toISOString()}))};
}
function merge(rows:readonly Interval[]):Interval[]{
  const sorted=[...rows].sort((a,b)=>a.start-b.start||a.end-b.end),out:Interval[]=[];
  for(const item of sorted){
    const previous=out.at(-1);
    if(previous&&item.start<=previous.end)previous.end=Math.max(previous.end,item.end);
    else out.push({...item});
  }
  return out;
}
function isDate(value:string):boolean {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const y=Number(value.slice(0,4)),m=Number(value.slice(5,7)),d=Number(value.slice(8,10));
  const at=new Date(Date.UTC(y,m-1,d));
  return at.getUTCFullYear()===y&&at.getUTCMonth()===m-1&&at.getUTCDate()===d;
}
function toVietnamInstant(value:string,workDate:string):number|null{
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)||
    value.slice(0,10)!==workDate)return null;
  const stamp=value.length===16?value+":00":value;
  const epoch=Date.parse(stamp+"+07:00");
  if(!Number.isFinite(epoch))return null;
  const roundTrip=new Date(epoch+7*60*60_000).toISOString().slice(0,19);
  return roundTrip===stamp?epoch:null;
}
function toInstant(value:string):number|null{
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return null;
  const t=Date.parse(value);
  return Number.isFinite(t)?t:null;
}
