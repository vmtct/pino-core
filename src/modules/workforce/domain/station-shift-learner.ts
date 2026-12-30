/** PAP-3177: compare visit attribution against the canonical operational shift.
 * This is a read-only projection. Positive ownership evidence is supplied by
 * Core, never by checkbox input. No temporal guessing, no center-wide exclusion.
 */
import type {StationFact,StationShiftScope} from "./station-shift";

export type StationLearnerVisit=Readonly<{
  id:string;centerId:string;checkedInAt:string;checkedOutAt:string|null;
  offRoster?:Readonly<{version:number;date:string;time:string}>;
  attribution:
    | Readonly<{status:"EXACT";scope:StationShiftScope;source:"REGISTRATION"|"RECURRING_PLACEMENT"|"RECORDED"}>
    | Readonly<{status:"UNRESOLVED"|"AMBIGUOUS"}>
}>;
export type StationVisitEvidence=Readonly<{
  scope:StationShiftScope;
  observedAt:string;
  complete:boolean;
  visits:readonly StationLearnerVisit[];
}>;
const same=(a:StationShiftScope,b:StationShiftScope)=>a.centerId===b.centerId&&a.shiftTemplateId===b.shiftTemplateId&&a.workDate===b.workDate;
const instant=(value:string)=>Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

/** A clean empty set requires an explicitly complete read. Unresolved open visits
 * are blockers; a checked-out unresolved visit cannot falsely create a blocker.
 * An attributed visit from a different shift is excluded even during overlap.
 */
export function learnerCheckoutFact(scope:StationShiftScope,now:string,evidence:StationVisitEvidence):StationFact{
  const key="ALL_LEARNERS_CHECKED_OUT" as const;
  if(!evidence.complete||!same(scope,evidence.scope)||!instant(now)||evidence.observedAt!==now)return {key,status:"UNAVAILABLE"};
  const ids=new Set<string>();let total=0,satisfied=0;
  for(const visit of evidence.visits){
    if(!visit.id||ids.has(visit.id)||visit.centerId!==scope.centerId||!instant(visit.checkedInAt)||visit.checkedInAt>now||
      (visit.checkedOutAt!==null&&(!instant(visit.checkedOutAt)||visit.checkedOutAt<=visit.checkedInAt||visit.checkedOutAt>now)))return {key,status:"UNAVAILABLE"};
    ids.add(visit.id);
    if(visit.attribution.status!=="EXACT"){
      if(visit.checkedOutAt===null)return {key,status:"AMBIGUOUS"};
      continue;
    }
    if(visit.attribution.scope.centerId!==scope.centerId)return {key,status:"UNAVAILABLE"};
    if(!same(scope,visit.attribution.scope))continue;
    total+=1;
    if(visit.checkedOutAt!==null)satisfied+=1;
  }
  return {key,status:"AVAILABLE",total,satisfied};
}

export type StationVisitCandidate=Readonly<{scope:StationShiftScope;source:"REGISTRATION"|"RECURRING_PLACEMENT";classId:string;startsLocal:string;endsLocal:string}>;
/** Each positive source must resolve; an unassigned or invalid source is
 * represented by null. Multiple classes within the same canonical shift are OK.
 * For regular recurring placements, require arrival inside the verified shift
 * as well; never choose between two scopes based on the clock alone.
 */
export function resolveStationVisitAttribution(input:{
  centerId:string;arrivalDate:string;arrivalLocalTime:string;candidates:readonly (StationVisitCandidate|null)[];
}):StationLearnerVisit["attribution"]{
  const {centerId,arrivalDate,arrivalLocalTime,candidates}=input;
  if(!candidates.length||candidates.some(x=>x===null))return {status:"UNRESOLVED"};
  const resolved=candidates.filter((x):x is StationVisitCandidate=>x!==null);
  const first=resolved[0];
  if(!first)return {status:"UNRESOLVED"};
  if(resolved.some(x=>x.scope.centerId!==centerId||x.scope.workDate!==arrivalDate||!x.classId||x.source!==first.source))return {status:"UNRESOLVED"};
  if(resolved.some(x=>!same(x.scope,first.scope)))return {status:"AMBIGUOUS"};
  if(first.source==="RECURRING_PLACEMENT"&&resolved.some(x=>arrivalLocalTime<x.startsLocal||arrivalLocalTime>=x.endsLocal))return {status:"UNRESOLVED"};
  return {status:"EXACT",scope:{...first.scope},source:first.source};
}
