/** PAP-3177 operational fact ownership; all data is supplied by Core readers. */
import type {StationFact,StationShiftPhase} from "./station-shift";
export type OperationalWindow=Readonly<{id:string;startsLocal:string;endsLocal:string}>;
export type OperationalClass=Readonly<{classId:string;startsLocal:string;endsLocal:string;startsAt:string;ownerShiftIds:readonly string[];opened:boolean;closed:boolean}>;
export type OperationalStaff=Readonly<{staffId:string;activeAssignment:boolean;openSession:boolean;closedSession:boolean}>;

/** A class belongs to one canonical eligible shift. A unique explicit
 * responsibility disambiguates overlapping templates. Unassigned eligible
 * classes stay in the roster when their shift is unambiguous.
 */
export function classStationFact(input:{shiftId:string;phase:StationShiftPhase;now:string;windows:readonly OperationalWindow[];classes:readonly OperationalClass[];complete:boolean}):StationFact{
 const key=input.phase==="OPEN"?"ALL_DUE_CLASSES_OPEN":"ALL_CLASSES_CLOSED";
 if(!input.complete)return {key,status:"UNAVAILABLE"};
 const own=input.windows.find(x=>x.id===input.shiftId);
 if(!own)return {key,status:"UNAVAILABLE"};
 let total=0,satisfied=0;const ids=new Set<string>();
 for(const c of input.classes){
   if(ids.has(c.classId)||c.startsLocal>=c.endsLocal||!Number.isFinite(Date.parse(c.startsAt)))return {key,status:"UNAVAILABLE"};
   ids.add(c.classId);
   if(input.phase==="OPEN"&&c.startsAt>input.now)continue;
   const overlaps=c.startsLocal<own.endsLocal&&c.endsLocal>own.startsLocal;
   if(!overlaps){if(c.ownerShiftIds.includes(input.shiftId))return {key,status:"AMBIGUOUS"};continue;}
   const covered=input.windows.filter(w=>w.startsLocal<=c.startsLocal&&w.endsLocal>=c.endsLocal);
   const explicit=[...new Set(c.ownerShiftIds)];
   if(explicit.some(id=>!covered.some(w=>w.id===id)))return {key,status:"AMBIGUOUS"};
   const candidates=explicit.length?covered.filter(w=>explicit.includes(w.id)):covered;
   if(candidates.length!==1)return {key,status:"AMBIGUOUS"};
   if(candidates[0]?.id!==input.shiftId)continue;
   total+=1;if(input.phase==="OPEN"?c.opened:c.closed)satisfied+=1;
 }
 return {key,status:"AVAILABLE",total,satisfied};
}

/** Assigned staff must really have their timekeeping evidence. Cancelled shift
 * assignments with dangling open sessions stay blockers; the current assembly
 * leader alone is excluded at closing (they check out after station close).
 */
export function staffStationFact(input:{phase:StationShiftPhase;leaderStaffId:string;staff:readonly OperationalStaff[];unscopedOpen:boolean;complete:boolean}):StationFact{
 const key=input.phase==="OPEN"?"ALL_ASSIGNED_STAFF_CHECKED_IN":"OTHER_STAFF_CHECKED_OUT";
 if(!input.complete)return {key,status:"UNAVAILABLE"};
 if(input.phase==="CLOSE"&&input.unscopedOpen)return {key,status:"AMBIGUOUS"};
 let total=0,satisfied=0;const ids=new Set<string>();
 for(const s of input.staff){
   if(ids.has(s.staffId))return {key,status:"UNAVAILABLE"};ids.add(s.staffId);
   if(input.phase==="OPEN"&&!s.activeAssignment)continue;
   if(input.phase==="CLOSE"&&(s.staffId===input.leaderStaffId||(!s.activeAssignment&&!s.openSession)))continue;
   total+=1;if(input.phase==="OPEN"?s.openSession:!s.openSession&&s.closedSession)satisfied+=1;
 }
 return {key,status:"AVAILABLE",total,satisfied};
}
