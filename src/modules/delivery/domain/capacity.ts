import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { canonicalLocalDate } from "./calendar-exclusion";
import type { CapacitySnapshot } from "./occurrence";
import { parseLocalTime, type LearningSpaceId, type RunningClassId } from "./topology";

export type CapacityState="AVAILABLE"|"ABOVE_OPTIMAL"|"HARD_BLOCKED";
export type CapacityBottleneck="RUNNING_CLASS_OPTIMAL"|"RUNNING_CLASS_HARD"|"LEARNING_SPACE_OPTIMAL"|"LEARNING_SPACE_HARD";
export interface CapacityInterval{start:number;end:number}
export interface OccupancyDemand{interval:CapacityInterval;quantity?:number}
export interface CapacityDimensionDecision{capacity:CapacitySnapshot;occupancyBefore:number;occupancyAfter:number;state:CapacityState}
export interface CapacityDecision{
  candidateInterval:CapacityInterval;
  runningClass:CapacityDimensionDecision|null;
  learningSpace:CapacityDimensionDecision|null;
  status:CapacityState;
  bottlenecks:CapacityBottleneck[];
}
export interface RecurringPlacementDemand{
  runningClassId:RunningClassId;learningSpaceId:LearningSpaceId;weekdayIso:number;
  localInterval:{startsLocal:string;endsLocal:string};effectiveFrom:string;effectiveUntilExclusive?:string|null;
  quantity?:number;continuityKey?:string|null;
}
export interface DatedOccupancyDemand{
  sessionId:CanonicalId<"session">;interval:{startsAt:string;endsAt:string};quantity?:number;
  runningClassId?:RunningClassId|null;learningSpaceId?:LearningSpaceId|null;
}

export function intervalsOverlap(left:CapacityInterval,right:CapacityInterval):boolean{validateInterval(left);validateInterval(right);return left.start<right.end&&right.start<left.end;}

export function maximumConcurrentOccupancy(demands:readonly OccupancyDemand[],candidateInterval:CapacityInterval):number{
  validateInterval(candidateInterval);const events:{at:number;delta:number;order:0|1}[]=[];
  for(const demand of demands){validateInterval(demand.interval);const quantity=validQuantity(demand.quantity),start=Math.max(demand.interval.start,candidateInterval.start),end=Math.min(demand.interval.end,candidateInterval.end);if(start>=end)continue;events.push({at:start,delta:quantity,order:1},{at:end,delta:-quantity,order:0});}
  events.sort((left,right)=>left.at-right.at||left.order-right.order);let current=0,maximum=0;for(const event of events){current+=event.delta;if(current>maximum)maximum=current;}return maximum;
}

export function evaluateCapacity(input:{candidateInterval:CapacityInterval;candidateQuantity?:number;runningClass?:{capacity:CapacitySnapshot;demands:readonly OccupancyDemand[];candidateCountsAsNew?:boolean}|null;learningSpace?:{capacity:CapacitySnapshot;demands:readonly OccupancyDemand[];candidateCountsAsNew?:boolean}|null}):CapacityDecision{
  validateInterval(input.candidateInterval);const quantity=validQuantity(input.candidateQuantity),runningClass=evaluateDimension(input.runningClass,input.candidateInterval,quantity),learningSpace=evaluateDimension(input.learningSpace,input.candidateInterval,quantity),status=effectiveState(runningClass?.state,learningSpace?.state),bottlenecks:CapacityBottleneck[]=[];
  addBottleneck(bottlenecks,"RUNNING_CLASS",runningClass);addBottleneck(bottlenecks,"LEARNING_SPACE",learningSpace);
  return{candidateInterval:{...input.candidateInterval},runningClass,learningSpace,status,bottlenecks};
}

export function assertAdmissible(decision:CapacityDecision):void{if(decision.status==="HARD_BLOCKED")throw new DomainError({code:ErrorCode.DeliveryHardCapacityBlocked,message:"Delivery hard capacity is exceeded",category:"conflict",httpStatus:409,details:{bottlenecks:decision.bottlenecks}});}

export function recurringDemandIsEffective(demand:RecurringPlacementDemand,targetLocalDate:string):boolean{const target=canonicalLocalDate(targetLocalDate),from=canonicalLocalDate(demand.effectiveFrom),until=demand.effectiveUntilExclusive==null?null:canonicalLocalDate(demand.effectiveUntilExclusive);if(until!==null&&from>=until)invalid("effectiveRange");return from<=target&&(until===null||target<until);}

export function recurringInterval(demand:RecurringPlacementDemand):CapacityInterval{return localTimeInterval(demand.localInterval.startsLocal,demand.localInterval.endsLocal);}
export function localTimeInterval(startsLocal:string,endsLocal:string):CapacityInterval{const interval={start:parseLocalTime(startsLocal,"startsLocal"),end:parseLocalTime(endsLocal,"endsLocal")};validateInterval(interval);return interval;}
export function instantInterval(startsAt:string,endsAt:string):CapacityInterval{const interval={start:Date.parse(startsAt),end:Date.parse(endsAt)};if(!Number.isFinite(interval.start)||!Number.isFinite(interval.end))invalid("instantInterval");validateInterval(interval);return interval;}

export function deduplicateRecurringDemands(demands:readonly RecurringPlacementDemand[]):RecurringPlacementDemand[]{const seen=new Set<string>(),result:RecurringPlacementDemand[]=[];for(const demand of demands){validateRecurringDemand(demand);const continuity=demand.continuityKey?.trim();if(!continuity){result.push(demand);continue;}const key=[continuity,demand.runningClassId,demand.learningSpaceId,demand.weekdayIso,demand.localInterval.startsLocal,demand.localInterval.endsLocal].join("|");if(!seen.has(key)){seen.add(key);result.push(demand);}}return result;}

export function recurringCandidateContinues(existing:readonly RecurringPlacementDemand[],candidate:RecurringPlacementDemand):boolean{const key=candidate.continuityKey?.trim();if(!key)return false;return existing.some(demand=>demand.continuityKey?.trim()===key&&sameRecurringSeat(demand,candidate));}

export function validateRecurringDemand(demand:RecurringPlacementDemand):void{if(!Number.isInteger(demand.weekdayIso)||demand.weekdayIso<1||demand.weekdayIso>7)invalid("weekdayIso");recurringInterval(demand);recurringDemandIsEffective(demand,demand.effectiveFrom);validQuantity(demand.quantity);if(demand.continuityKey!==undefined&&demand.continuityKey!==null&&!demand.continuityKey.trim())invalid("continuityKey");}

function evaluateDimension(input:{capacity:CapacitySnapshot;demands:readonly OccupancyDemand[];candidateCountsAsNew?:boolean}|null|undefined,candidateInterval:CapacityInterval,candidateQuantity:number):CapacityDimensionDecision|null{if(!input)return null;validateCapacity(input.capacity);const occupancyBefore=maximumConcurrentOccupancy(input.demands,candidateInterval),occupancyAfter=occupancyBefore+(input.candidateCountsAsNew===false?0:candidateQuantity);return{capacity:{...input.capacity},occupancyBefore,occupancyAfter,state:dimensionState(occupancyAfter,input.capacity)};}
function dimensionState(occupancy:number,capacity:CapacitySnapshot):CapacityState{if(capacity.hard!==null&&occupancy>capacity.hard)return"HARD_BLOCKED";if(occupancy>capacity.optimal)return"ABOVE_OPTIMAL";return"AVAILABLE";}
function effectiveState(...states:(CapacityState|undefined)[]):CapacityState{if(states.includes("HARD_BLOCKED"))return"HARD_BLOCKED";if(states.includes("ABOVE_OPTIMAL"))return"ABOVE_OPTIMAL";return"AVAILABLE";}
function addBottleneck(target:CapacityBottleneck[],dimension:"RUNNING_CLASS"|"LEARNING_SPACE",decision:CapacityDimensionDecision|null):void{if(!decision||decision.state==="AVAILABLE")return;target.push(`${dimension}_${decision.state==="HARD_BLOCKED"?"HARD":"OPTIMAL"}` as CapacityBottleneck);}
function validateInterval(interval:CapacityInterval):void{if(!Number.isFinite(interval.start)||!Number.isFinite(interval.end)||interval.start>=interval.end)invalid("interval");}
function validQuantity(quantity:number|undefined):number{const value=quantity??1;if(!Number.isInteger(value)||value<=0)invalid("quantity");return value;}
function validateCapacity(capacity:CapacitySnapshot):void{if(!Number.isInteger(capacity.optimal)||capacity.optimal<=0||capacity.hard!==null&&(!Number.isInteger(capacity.hard)||capacity.hard<capacity.optimal))invalid("capacity");}
function sameRecurringSeat(left:RecurringPlacementDemand,right:RecurringPlacementDemand):boolean{return left.runningClassId===right.runningClassId&&left.learningSpaceId===right.learningSpaceId&&left.weekdayIso===right.weekdayIso&&left.localInterval.startsLocal===right.localInterval.startsLocal&&left.localInterval.endsLocal===right.localInterval.endsLocal;}
function invalid(field:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Capacity input is invalid",category:"validation",httpStatus:400,details:{field}});}
