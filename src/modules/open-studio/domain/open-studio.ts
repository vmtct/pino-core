import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {PolicyDefinition} from "../../policy-center/domain/policy";

export const OPEN_STUDIO_EXPERIENCE_TYPES=["KHAM_PHA","CAO_CAP","CHUYEN_DE"] as const;
export type OpenStudioExperienceType=typeof OPEN_STUDIO_EXPERIENCE_TYPES[number];
export type OpenStudioListingStatus="DRAFT"|"PUBLISHED"|"CLOSED"|"CANCELLED";
export type OpenStudioPassClass="MONTHLY_PATH"|"BRING_A_FRIEND";
export type OpenStudioWindowPhase="BEFORE_WINDOW"|"OPEN"|"AFTER_WINDOW";
export type OpenStudioListingId=CanonicalId<"open_studio_listing">;
export type OpenStudioPassId=CanonicalId<"open_studio_pass">;
export interface MonthlyPathPassPolicy{quantityPerPath:number;periodKind:"CALENDAR_MONTH";carryForwardPeriods:number;allowedParticipantModes:("OWNER"|"SIBLING")[];allowedExperienceTypes:OpenStudioExperienceType[]}
export interface BringAFriendPolicy{enabled:boolean;allowedExperienceTypes:OpenStudioExperienceType[];cadence:"MONTHLY";quantityPerPeriod:number;validityMode:"CALENDAR_PERIOD";carryUnused:false}
export const MONTHLY_PATH_PASS_POLICY:PolicyDefinition<MonthlyPathPassPolicy>={domain:"open_studio",key:"monthly_path_pass.v1",validate(value){const v=object(value,["quantityPerPath","periodKind","carryForwardPeriods","allowedParticipantModes","allowedExperienceTypes"]);integer(v.quantityPerPath,0,12);integer(v.carryForwardPeriods,0,12);if(v.periodKind!=="CALENDAR_MONTH")invalid();return{quantityPerPath:v.quantityPerPath as number,periodKind:"CALENDAR_MONTH",carryForwardPeriods:v.carryForwardPeriods as number,allowedParticipantModes:values(v.allowedParticipantModes,["OWNER","SIBLING"]),allowedExperienceTypes:values(v.allowedExperienceTypes,[...OPEN_STUDIO_EXPERIENCE_TYPES])};}};
export const BRING_A_FRIEND_POLICY:PolicyDefinition<BringAFriendPolicy>={domain:"open_studio",key:"bring_a_friend.v1",validate(value){const v=object(value,["enabled","allowedExperienceTypes","cadence","quantityPerPeriod","validityMode","carryUnused"]);if(typeof v.enabled!=="boolean"||v.cadence!=="MONTHLY"||v.validityMode!=="CALENDAR_PERIOD"||v.carryUnused!==false)invalid();integer(v.quantityPerPeriod,v.enabled?1:0,12);return{enabled:v.enabled,allowedExperienceTypes:values(v.allowedExperienceTypes,[...OPEN_STUDIO_EXPERIENCE_TYPES]),cadence:"MONTHLY",quantityPerPeriod:v.quantityPerPeriod as number,validityMode:"CALENDAR_PERIOD",carryUnused:false};}};
function object(value:unknown,keys:string[]):Record<string,unknown>{if(typeof value!=="object"||value===null||Array.isArray(value))invalid();const v=value as Record<string,unknown>,actual=Object.keys(v).sort(),expected=[...keys].sort();if(actual.length!==expected.length||actual.some((key,index)=>key!==expected[index]))invalid();return v;}
function integer(value:unknown,min:number,max:number){if(!Number.isInteger(value)||Number(value)<min||Number(value)>max)invalid();}
function values<T extends string>(value:unknown,allowed:T[]):T[]{if(!Array.isArray(value)||new Set(value).size!==value.length||value.some(item=>!allowed.includes(item as T)))invalid();return value as T[];}
function invalid():never{throw new DomainError({code:ErrorCode.PolicyInvalidPayload,message:"Open Studio issuance Policy payload is invalid",category:"validation",httpStatus:400});}
