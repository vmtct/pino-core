import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type StudentProfileId=CanonicalId<"student_profile">;
export type StudentGender="MALE"|"FEMALE";
export type StudentStatus="ACTIVE"|"INACTIVE"|"ARCHIVED";
export type BirthPrecision="YEAR_ONLY"|"YEAR_MONTH"|"FULL_DATE";
export type StudentBirthPrecision="UNKNOWN"|BirthPrecision;
export interface StudentBirthProfile{birthYear:number|null;birthMonth:number|null;birthDay:number|null;birthPrecision:StudentBirthPrecision}
export interface StudentProfile extends StudentBirthProfile{id:StudentProfileId;displayName:string;gender?:StudentGender|null;status:StudentStatus;sourceRegistrationId:CanonicalId<"registration">|null;createdAt:string;updatedAt:string;version:number}

export function validateBirthProfile(input:StudentBirthProfile,currentYear:number):StudentBirthProfile{if(input.birthPrecision==="UNKNOWN"){if(input.birthYear!==null||input.birthMonth!==null||input.birthDay!==null)precisionInvalid();return{...input,birthYear:null,birthMonth:null,birthDay:null};}if(!Number.isInteger(input.birthYear)||input.birthYear===null||input.birthYear<1900||input.birthYear>currentYear)invalidBirth();if(input.birthPrecision==="YEAR_ONLY"){if(input.birthMonth!==null||input.birthDay!==null)precisionInvalid();return{...input,birthMonth:null,birthDay:null};}if(!Number.isInteger(input.birthMonth)||input.birthMonth===null||input.birthMonth<1||input.birthMonth>12)invalidBirth();if(input.birthPrecision==="YEAR_MONTH"){if(input.birthDay!==null)precisionInvalid();return{...input,birthDay:null};}if(input.birthPrecision!=="FULL_DATE"||!Number.isInteger(input.birthDay)||input.birthDay===null||input.birthDay<1||input.birthDay>daysInMonth(input.birthYear,input.birthMonth))invalidBirth();return{...input};}
export function enrichBirthProfile(current:StudentBirthProfile,input:{birthYear:number;birthMonth:number;birthDay:number},currentYear:number):StudentBirthProfile{if(current.birthPrecision==="FULL_DATE"||(current.birthYear!==null&&current.birthYear!==input.birthYear)||(current.birthPrecision==="YEAR_MONTH"&&current.birthMonth!==input.birthMonth))precisionInvalid();return validateBirthProfile({...input,birthPrecision:"FULL_DATE"},currentYear);}
export function studentDisplayName(value:string):string{const normalized=value.trim();if(normalized.length<1||normalized.length>160)throw new DomainError({code:ErrorCode.InvalidInput,message:"Student display name is invalid",category:"validation",httpStatus:400});return normalized;}
function daysInMonth(year:number,month:number):number{return month===2?(year%400===0||year%4===0&&year%100!==0?29:28):[4,6,9,11].includes(month)?30:31;}
function invalidBirth():never{throw new DomainError({code:ErrorCode.IdentityInvalidBirthDate,message:"Student birth date is invalid",category:"validation",httpStatus:400});}
function precisionInvalid():never{throw new DomainError({code:ErrorCode.IdentityBirthPrecisionInvalid,message:"Student birth precision transition is invalid",category:"validation",httpStatus:400});}
