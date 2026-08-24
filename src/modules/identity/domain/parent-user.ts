import { parsePhoneNumberFromString } from "libphonenumber-js";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type ParentUserId=CanonicalId<"parent_user">;
export type ParentUserStatus="ACTIVE"|"INACTIVE"|"ARCHIVED";
export type ParentContactIdentifierId=CanonicalId<"parent_contact_identifier">;
export type ParentContactIdentifierType="PHONE"|"EMAIL";
export interface ParentUser{id:ParentUserId;displayName:string|null;status:ParentUserStatus;createdAt:string;updatedAt:string;version:number}
export interface ParentContactIdentifier{id:ParentContactIdentifierId;parentUserId:ParentUserId;identifierType:ParentContactIdentifierType;normalizedValue:string;isPrimary:boolean;verifiedAt:string|null;createdAt:string;retiredAt:string|null}
export function parentDisplayName(value:string|null|undefined):string|null{if(value===null||value===undefined)return null;const normalized=value.trim();if(normalized.length<1||normalized.length>160)invalid("displayName");return normalized;}
export function normalizeParentContact(type:ParentContactIdentifierType,value:string):string{const trimmed=value.trim();if(type==="EMAIL"){const normalized=trimmed.toLowerCase();if(normalized.length>320||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))invalid("email");return normalized;}if(type!=="PHONE")invalid("identifierType");const phone=parsePhoneNumberFromString(trimmed,"VN");if(!phone?.isValid())invalid("phone");return phone.number;}
function invalid(field:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Parent identity input is invalid",category:"validation",httpStatus:400,details:{field}});}
