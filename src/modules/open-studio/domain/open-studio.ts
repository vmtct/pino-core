import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {PolicyDefinition} from "../../policy-center/domain/policy";

export const OPEN_STUDIO_EXPERIENCE_TYPES=["KHAM_PHA","CAO_CAP","CHUYEN_DE"] as const;
export type OpenStudioExperienceType=typeof OPEN_STUDIO_EXPERIENCE_TYPES[number];
export type OpenStudioListingStatus="DRAFT"|"PUBLISHED"|"CLOSED"|"CANCELLED";
export type OpenStudioPassClass="MONTHLY_PATH"|"BRING_A_FRIEND";
export type OpenStudioWindowPhase="BEFORE_WINDOW"|"OPEN"|"AFTER_WINDOW";
export type OpenStudioClaimStatus="RESERVED"|"CONSUMED"|"RELEASED";
export type OpenStudioParticipantMode="OWNER"|"SIBLING"|"GUEST";
export type OpenStudioCommandActor={type:"ACCESS_USER";id:CanonicalId<"access_user">}|{type:"PARENT_USER";id:CanonicalId<"parent_user">};
export type OpenStudioClaimEligibilityReason="PASS_NOT_EFFECTIVE"|"PASS_ALREADY_RESERVED"|"PASS_CONSUMED"|"WRONG_CENTER"|"WRONG_PATH"|"EXPERIENCE_NOT_ALLOWED"|"PARTICIPANT_MODE_NOT_ALLOWED"|"SAME_PATH_PREMIUM_CAO_CAP"|"LISTING_NOT_BOOKABLE"|"CAPACITY_HARD_BLOCKED";
export type OpenStudioListingId=CanonicalId<"open_studio_listing">;
export type OpenStudioPassId=CanonicalId<"open_studio_pass">;
export interface MonthlyPathPassPolicy{quantityPerPath:number;periodKind:"CALENDAR_MONTH";carryForwardPeriods:number;allowedParticipantModes:("OWNER"|"SIBLING")[];allowedExperienceTypes:OpenStudioExperienceType[]}
export interface BringAFriendPolicy{enabled:boolean;allowedExperienceTypes:OpenStudioExperienceType[];cadence:"MONTHLY";quantityPerPeriod:number;validityMode:"CALENDAR_PERIOD";carryUnused:false}
export interface PublicAcquisitionPolicy{enabled:boolean;allowedExperienceTypes:OpenStudioExperienceType[];maxActiveRegistrationsPerContact:number;maxActiveRegistrationsPerSession:number;activeWindowDays:number}
export interface OpenStudioCancellationPolicy{passReleaseCutoffMinutesBeforeStart:number}
export const MONTHLY_PATH_PASS_POLICY:PolicyDefinition<MonthlyPathPassPolicy>={domain:"open_studio",key:"monthly_path_pass.v1",validate(value){const v=object(value,["quantityPerPath","periodKind","carryForwardPeriods","allowedParticipantModes","allowedExperienceTypes"]);integer(v.quantityPerPath,0,12);integer(v.carryForwardPeriods,0,12);if(v.periodKind!=="CALENDAR_MONTH")invalid();return{quantityPerPath:v.quantityPerPath as number,periodKind:"CALENDAR_MONTH",carryForwardPeriods:v.carryForwardPeriods as number,allowedParticipantModes:values(v.allowedParticipantModes,["OWNER","SIBLING"]),allowedExperienceTypes:values(v.allowedExperienceTypes,[...OPEN_STUDIO_EXPERIENCE_TYPES])};}};
export const BRING_A_FRIEND_POLICY:PolicyDefinition<BringAFriendPolicy>={domain:"open_studio",key:"bring_a_friend.v1",validate(value){const v=object(value,["enabled","allowedExperienceTypes","cadence","quantityPerPeriod","validityMode","carryUnused"]);if(typeof v.enabled!=="boolean"||v.cadence!=="MONTHLY"||v.validityMode!=="CALENDAR_PERIOD"||v.carryUnused!==false)invalid();integer(v.quantityPerPeriod,v.enabled?1:0,12);return{enabled:v.enabled,allowedExperienceTypes:values(v.allowedExperienceTypes,[...OPEN_STUDIO_EXPERIENCE_TYPES]),cadence:"MONTHLY",quantityPerPeriod:v.quantityPerPeriod as number,validityMode:"CALENDAR_PERIOD",carryUnused:false};}};
export const PUBLIC_ACQUISITION_POLICY:PolicyDefinition<PublicAcquisitionPolicy>={domain:"open_studio",key:"public_acquisition.v1",validate(value){const v=object(value,["enabled","allowedExperienceTypes","maxActiveRegistrationsPerContact","maxActiveRegistrationsPerSession","activeWindowDays"]);if(typeof v.enabled!=="boolean")invalid();integer(v.maxActiveRegistrationsPerContact,1,20);integer(v.maxActiveRegistrationsPerSession,1,200);integer(v.activeWindowDays,1,90);return{enabled:v.enabled,allowedExperienceTypes:values(v.allowedExperienceTypes,[...OPEN_STUDIO_EXPERIENCE_TYPES]),maxActiveRegistrationsPerContact:v.maxActiveRegistrationsPerContact as number,maxActiveRegistrationsPerSession:v.maxActiveRegistrationsPerSession as number,activeWindowDays:v.activeWindowDays as number};}};
export const OPEN_STUDIO_CANCELLATION_POLICY:PolicyDefinition<OpenStudioCancellationPolicy>={domain:"open_studio",key:"cancellation.v1",validate(value){const v=object(value,["passReleaseCutoffMinutesBeforeStart"]);integer(v.passReleaseCutoffMinutesBeforeStart,0,10080);return{passReleaseCutoffMinutesBeforeStart:v.passReleaseCutoffMinutesBeforeStart as number};}};
function object(value:unknown,keys:string[]):Record<string,unknown>{if(typeof value!=="object"||value===null||Array.isArray(value))invalid();const v=value as Record<string,unknown>,actual=Object.keys(v).sort(),expected=[...keys].sort();if(actual.length!==expected.length||actual.some((key,index)=>key!==expected[index]))invalid();return v;}
function integer(value:unknown,min:number,max:number){if(!Number.isInteger(value)||Number(value)<min||Number(value)>max)invalid();}
function values<T extends string>(value:unknown,allowed:T[]):T[]{if(!Array.isArray(value)||new Set(value).size!==value.length||value.some(item=>!allowed.includes(item as T)))invalid();return value as T[];}
function invalid():never{throw new DomainError({code:ErrorCode.PolicyInvalidPayload,message:"Open Studio issuance Policy payload is invalid",category:"validation",httpStatus:400});}
