import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PathProgramId } from "../../catalog/domain/catalog";
import type { RunningClassId } from "./topology";

export type CalendarExclusionId=CanonicalId<"calendar_exclusion">;
export type CalendarExclusionReason="PUBLIC_HOLIDAY"|"HOUSE_CLOSURE"|"MAINTENANCE"|"STAFF_EVENT"|"ACADEMIC_BREAK"|"OTHER";
export type CalendarExclusionStatus="ACTIVE"|"ARCHIVED";
export type CalendarExclusionScope=
  |{type:"HOUSE";pathProgramId:null;runningClassId:null}
  |{type:"PATH";pathProgramId:PathProgramId;runningClassId:null}
  |{type:"RUNNING_CLASS";pathProgramId:null;runningClassId:RunningClassId};
export interface CalendarExclusion{
  id:CalendarExclusionId;centerId:CanonicalId<"center">;scope:CalendarExclusionScope;
  startsOnLocalDate:string;endsBeforeLocalDate:string;reason:CalendarExclusionReason;reasonDetail:string|null;
  status:CalendarExclusionStatus;version:number;createdByUserId:CanonicalId<"access_user">;createdAt:string;
  archivedByUserId:CanonicalId<"access_user">|null;archivedAt:string|null;archiveReason:string|null;
}
export interface MatchingCalendarExclusion{id:CalendarExclusionId;scopeType:CalendarExclusionScope["type"];reason:CalendarExclusionReason;reasonDetail:string|null;version:number}

export function canonicalLocalDate(value:string,field="localDate"):string{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))invalid(field);
  const parsed=new Date(`${value}T00:00:00.000Z`);
  if(Number.isNaN(parsed.valueOf())||parsed.toISOString().slice(0,10)!==value)invalid(field);
  return value;
}
export function validateExclusionRange(start:string,end:string):void{canonicalLocalDate(start,"startsOnLocalDate");canonicalLocalDate(end,"endsBeforeLocalDate");if(start>=end)invalid("dateRange");}
export function calendarText(value:string|null|undefined,field:string,required=false):string|null{if(value===undefined||value===null){if(required)invalid(field);return null;}const text=value.trim();if(text.length===0||text.length>500)invalid(field);return text;}
function invalid(field:string):never{throw new DomainError({code:ErrorCode.DeliveryCalendarInvalid,message:"Calendar Exclusion data is invalid",category:"validation",httpStatus:400,details:{field}});}
