import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { canonicalLocalDate } from "../domain/calendar-exclusion";
import { deduplicateRecurringDemands, evaluateCapacity, instantInterval, localTimeInterval, recurringCandidateContinues, recurringDemandIsEffective, recurringInterval, validateRecurringDemand, type CapacityDecision, type CapacityInterval, type DatedOccupancyDemand, type OccupancyDemand, type RecurringPlacementDemand } from "../domain/capacity";
import { isoWeekday, type CapacitySnapshot, type ProjectedOccurrence } from "../domain/occurrence";
import type { Session, SessionId } from "../domain/session";
import type { DeliveryTopology, LearningSpaceId, RunningClassId } from "../domain/topology";
import { deliveryNotFound } from "./delivery-support";
import { OccurrenceResolver, type ResolveOccurrenceInput } from "./occurrence-resolver";
import { SessionService } from "./session-service";

interface ClassCapacityRow{id:string;learning_space_id:string;weekday_iso:number;window_starts_local:string;window_ends_local:string;delivery_topology:DeliveryTopology;optimal_concurrent_capacity:number;hard_concurrent_capacity:number|null;learning_space_optimal_concurrent_capacity:number;learning_space_hard_concurrent_capacity:number|null}
export interface DatedCapacityCandidate{interval?:{startsAt:string;endsAt:string};quantity?:number}
export type ProjectedOccurrenceCapacityResult={target:"NO_TARGET";occurrence:ProjectedOccurrence}|{target:"PROJECTED";occurrence:ProjectedOccurrence;decision:CapacityDecision};
export interface MaterializedSessionCapacityResult{session:Session;decision:CapacityDecision}

export class CapacityProjectionService{
  constructor(private readonly db:D1Database,private readonly resolver=new OccurrenceResolver(db),private readonly sessions=new SessionService(db)){}

  async evaluateRecurring(input:{targetLocalDate:string;existingDemands:readonly RecurringPlacementDemand[];candidate:RecurringPlacementDemand}):Promise<CapacityDecision>{
    const target=canonicalLocalDate(input.targetLocalDate);validateRecurringDemand(input.candidate);if(!recurringDemandIsEffective(input.candidate,target)||input.candidate.weekdayIso!==isoWeekday(target))invalid("candidateEffectiveDate");
    const row=await this.db.prepare(`SELECT rc.id,rc.learning_space_id,rc.weekday_iso,rc.window_starts_local,rc.window_ends_local,rc.delivery_topology,rc.optimal_concurrent_capacity,rc.hard_concurrent_capacity,ls.optimal_concurrent_capacity learning_space_optimal_concurrent_capacity,ls.hard_concurrent_capacity learning_space_hard_concurrent_capacity FROM running_classes rc JOIN learning_spaces ls ON ls.id=rc.learning_space_id WHERE rc.id=?`).bind(input.candidate.runningClassId).first<ClassCapacityRow>();if(!row)deliveryNotFound("Running Class");if(row.learning_space_id!==input.candidate.learningSpaceId||row.weekday_iso!==input.candidate.weekdayIso)invalid("candidateContext");
    const candidateInterval=normalizedRecurringCandidate(row,input.candidate),active=deduplicateRecurringDemands(input.existingDemands.filter(demand=>recurringDemandIsEffective(demand,target)&&demand.weekdayIso===isoWeekday(target))),continues=recurringCandidateContinues(active,{...input.candidate,localInterval:{startsLocal:minutesToTime(candidateInterval.start),endsLocal:minutesToTime(candidateInterval.end)}}),runningClassDemands=toRecurringOccupancy(active.filter(demand=>demand.runningClassId===input.candidate.runningClassId)),learningSpaceDemands=toRecurringOccupancy(active.filter(demand=>demand.learningSpaceId===input.candidate.learningSpaceId));
    return evaluateCapacity({candidateInterval,...(input.candidate.quantity===undefined?{}:{candidateQuantity:input.candidate.quantity}),runningClass:{capacity:{optimal:row.optimal_concurrent_capacity,hard:row.hard_concurrent_capacity},demands:runningClassDemands,candidateCountsAsNew:!continues},learningSpace:{capacity:{optimal:row.learning_space_optimal_concurrent_capacity,hard:row.learning_space_hard_concurrent_capacity},demands:learningSpaceDemands,candidateCountsAsNew:!continues}});
  }

  async evaluateProjectedOccurrence(input:{occurrence:ResolveOccurrenceInput;existingDemands:readonly DatedOccupancyDemand[];candidate: DatedCapacityCandidate}):Promise<ProjectedOccurrenceCapacityResult>{
    const occurrence=await this.resolver.resolve(input.occurrence);if(occurrence.status!=="PROJECTED")return{target:"NO_TARGET",occurrence};const candidateInterval=datedCandidateInterval(occurrence.deliveryTopology,occurrence.utcInterval!,input.candidate.interval);return{target:"PROJECTED",occurrence,decision:evaluateDated(candidateInterval,input.candidate.quantity,input.existingDemands,occurrence.runningClassId,occurrence.learningSpaceId,occurrence.runningClassCapacity,occurrence.learningSpaceCapacity)};
  }

  async evaluateMaterializedSession(input:{sessionId:SessionId;existingDemands:readonly DatedOccupancyDemand[];candidate:DatedCapacityCandidate}):Promise<MaterializedSessionCapacityResult>{
    const session=await this.sessions.get(input.sessionId);if(!session)deliveryNotFound("Session");const candidateInterval=datedCandidateInterval(session.deliveryTopology,{startsAt:session.scheduledStartsAt,endsAt:session.scheduledEndsAt},input.candidate.interval),decision=evaluateDated(candidateInterval,input.candidate.quantity,input.existingDemands,session.runningClassId,session.learningSpaceId,session.runningClassCapacity,session.learningSpaceCapacity);return{session,decision};
  }
}

function evaluateDated(candidateInterval:CapacityInterval,quantity:number|undefined,demands:readonly DatedOccupancyDemand[],runningClassId:RunningClassId|null,learningSpaceId:LearningSpaceId|null,runningClassCapacity:CapacitySnapshot|null,learningSpaceCapacity:CapacitySnapshot|null):CapacityDecision{
  const mapped=demands.map(demand=>({...demand,canonicalInterval:instantInterval(demand.interval.startsAt,demand.interval.endsAt)}));return evaluateCapacity({candidateInterval,...(quantity===undefined?{}:{candidateQuantity:quantity}),runningClass:runningClassId&&runningClassCapacity?{capacity:runningClassCapacity,demands:toDatedOccupancy(mapped.filter(demand=>demand.runningClassId===runningClassId))}:null,learningSpace:learningSpaceId&&learningSpaceCapacity?{capacity:learningSpaceCapacity,demands:toDatedOccupancy(mapped.filter(demand=>demand.learningSpaceId===learningSpaceId))}:null});
}
function normalizedRecurringCandidate(row:ClassCapacityRow,candidate:RecurringPlacementDemand):CapacityInterval{const requested=recurringInterval(candidate),full=localTimeInterval(row.window_starts_local,row.window_ends_local);if(row.delivery_topology==="FLEXIBLE_STUDIO"){if(requested.start<full.start||requested.end>full.end)invalid("candidateInterval");return requested;}if(requested.start!==full.start||requested.end!==full.end)invalid("candidateInterval");return full;}
function datedCandidateInterval(topology:DeliveryTopology|null,fullValue:{startsAt:string;endsAt:string},requestedValue?:{startsAt:string;endsAt:string}):CapacityInterval{const full=instantInterval(fullValue.startsAt,fullValue.endsAt);if(topology==="FLEXIBLE_STUDIO"){if(!requestedValue)invalid("candidateInterval");const requested=instantInterval(requestedValue.startsAt,requestedValue.endsAt);if(requested.start<full.start||requested.end>full.end)invalid("candidateInterval");return requested;}if(requestedValue){const requested=instantInterval(requestedValue.startsAt,requestedValue.endsAt);if(requested.start!==full.start||requested.end!==full.end)invalid("candidateInterval");}return full;}
function toRecurringOccupancy(demands:readonly RecurringPlacementDemand[]):OccupancyDemand[]{return demands.map(demand=>({interval:recurringInterval(demand),...(demand.quantity===undefined?{}:{quantity:demand.quantity})}));}
function toDatedOccupancy(demands:readonly (DatedOccupancyDemand&{canonicalInterval:CapacityInterval})[]):OccupancyDemand[]{return demands.map(demand=>({interval:demand.canonicalInterval,...(demand.quantity===undefined?{}:{quantity:demand.quantity})}));}
function minutesToTime(minutes:number):string{return`${String(Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}`;}
function invalid(field:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Capacity projection input is invalid",category:"validation",httpStatus:400,details:{field}});}
