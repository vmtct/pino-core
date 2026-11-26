import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { canonicalLocalDate, type MatchingCalendarExclusion } from "./calendar-exclusion";
import type { DeliveryTopology, LearningSpaceId, RunningClassBlock, RunningClassId } from "./topology";

export const OCCURRENCE_RESOLVER_VERSION="delivery-occurrence-resolver.v1";
export const REVISION_OCCURRENCE_RESOLVER_VERSION="delivery-occurrence-resolver.v2";
export type OccurrenceResolutionStatus="NO_OCCURRENCE"|"EXCLUDED"|"PROJECTED";
export interface CapacitySnapshot{optimal:number;hard:number|null}
export interface OperatingCycleContext{termId:CanonicalId<"term">;termWeekId:CanonicalId<"term_week">;termWeekOrdinal:number;rhythmKey:string}
export interface ProjectedOccurrence{
  status:OccurrenceResolutionStatus;occurrenceKey:string;runningClassId:RunningClassId;localDate:string;
  centerId:CanonicalId<"center">;pathProgramId:CanonicalId<"path_program">;learningSpaceId:LearningSpaceId;
  timeZone:string;resolverVersion:string;runningClassVersion:number;weekdayIso:number;deliveryTopology:DeliveryTopology;
  localInterval:{startsAt:string;endsAt:string}|null;utcInterval:{startsAt:string;endsAt:string}|null;
  blocks:RunningClassBlock[];runningClassCapacity:CapacitySnapshot;learningSpaceCapacity:CapacitySnapshot;
  matchingExclusions:MatchingCalendarExclusion[];operatingCycle:OperatingCycleContext|null;effectiveOverrides:readonly [];
  provenance:{runningClassVersion:number;calendarVersions:readonly string[];resolverVersion:string;runningClassEffectiveAt?:string;dependencyContext?:"CURRENT_SPACE_BLOCK_CYCLE"};
}

export function isoWeekday(localDate:string):number{canonicalLocalDate(localDate);const day=new Date(`${localDate}T00:00:00.000Z`).getUTCDay();return day===0?7:day;}
export function canonicalInstant(value:string,field="asOfEffectiveInstant"):string{const time=Date.parse(value);if(!Number.isFinite(time)||new Date(time).toISOString()!==value)invalid(field);return value;}
export function localWindowToUtc(localDate:string,startsLocal:string,endsLocal:string,timeZone:string):{localInterval:{startsAt:string;endsAt:string};utcInterval:{startsAt:string;endsAt:string}}{
  canonicalLocalDate(localDate);assertTime(startsLocal);assertTime(endsLocal);if(endsLocal<=startsLocal)invalid("window");
  try{new Intl.DateTimeFormat("en-US",{timeZone}).format(0);}catch{invalid("timeZone");}
  const start=zonedMinute(localDate,startsLocal,timeZone),end=zonedMinute(localDate,endsLocal,timeZone);
  if(end<=start)invalid("window");
  return{localInterval:{startsAt:`${localDate}T${startsLocal}`,endsAt:`${localDate}T${endsLocal}`},utcInterval:{startsAt:new Date(start).toISOString(),endsAt:new Date(end).toISOString()}};
}
function zonedMinute(localDate:string,time:string,timeZone:string):number{
  const [year,month,day]=localDate.split("-").map(Number) as [number,number,number];const [hour,minute]=time.split(":").map(Number) as [number,number];
  const desired=Date.UTC(year,month-1,day,hour,minute);const formatter=new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const partsAt=(instant:number)=>{const parts=formatter.formatToParts(instant),get=(type:Intl.DateTimeFormatPartTypes)=>Number(parts.find(part=>part.type===type)?.value);return{year:get("year"),month:get("month"),day:get("day"),hour:get("hour"),minute:get("minute")};};
  const offsetAt=(instant:number)=>{const parts=partsAt(instant);return Date.UTC(parts.year,parts.month-1,parts.day,parts.hour,parts.minute)-instant;};
  const candidates=new Set<number>();for(const sample of [desired,desired-86_400_000,desired+86_400_000])candidates.add(desired-offsetAt(sample));
  const matches=[...candidates].filter(instant=>{const parts=partsAt(instant);return parts.year===year&&parts.month===month&&parts.day===day&&parts.hour===hour&&parts.minute===minute;}).sort((left,right)=>left-right);
  if(matches.length===0)invalid("localTime");return matches[0]!;
}
function assertTime(value:string):void{if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))invalid("localTime");}
function invalid(field:string):never{throw new DomainError({code:ErrorCode.DeliveryRunningClassInvalidSchedule,message:"Occurrence time context is invalid",category:"validation",httpStatus:400,details:{field}});}
