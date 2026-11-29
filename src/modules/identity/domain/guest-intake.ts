/** PAP-2202 / PLT-GUEST: proposed brand-neutral intake contract.
 * Pure domain only; no route, ACL, database or legacy mutation is admitted here.
 * Guardian references are canonical Parent IDs, not contact copies or Student IDs.
 */
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { emptyGuest, normalizeGuestPatch, guestFingerprintInput, guestFieldKeys, type GuestFields } from "./mytime-guest";
import { normalizeParentContact } from "./parent-user";

export type GuestCategory = "ADULT" | "MINOR" | "UNKNOWN";
export type GuestGuardian = Readonly<{ parentUserId: CanonicalId<"parent_user">; relationship: "PARENT" | "GUARDIAN" | "OTHER" }>;
export type GuestIntake = GuestFields & { category: Exclude<GuestCategory,"UNKNOWN">; guardian: GuestGuardian | null };
function invalid(field: string): never {
  throw new DomainError({code:ErrorCode.InvalidInput, message:"Guest intake field is invalid", category:"validation", httpStatus:400, details:{field}});
}
function object(input: unknown, field: string): Record<string,unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid(field);
  return input as Record<string,unknown>;
}
function guardian(input: unknown): GuestGuardian {
  const data=object(input,"guardian");
  if(Object.keys(data).length!==2 || !Object.hasOwn(data,"parentUserId") || !Object.hasOwn(data,"relationship")) invalid("guardian");
  const parent=data.parentUserId,relationship=data.relationship;
  if(typeof parent!=="string" || !isCanonicalId(parent)) invalid("guardian");
  if(relationship!=="PARENT" && relationship!=="GUARDIAN" && relationship!=="OTHER") invalid("guardian");
  return {parentUserId:parseCanonicalId<"parent_user">(parent),relationship};
}
/** Read-only compatibility: no age inference from absent DOB or legacy values. */
export function readGuestCategory(value: unknown): GuestCategory {
  if(value===null || value===undefined || value==="UNKNOWN") return "UNKNOWN";
  if(value==="ADULT" || value==="MINOR") return value;
  return invalid("category");
}
/** Validate the complete post-command state. Parent authorization and current
 * reachable-contact eligibility must be checked by the server against the real
 * Parent record in the same transaction; a valid ID alone is NOT authorization.
 */
export function normalizeGuestIntake(input: unknown,today:string):GuestIntake {
  const data=object(input,"body");
  if(Object.keys(data).some(k=>k!=="category"&&k!=="guardian"&&!guestFieldKeys.some(f=>f===k))) invalid("unknown");
  const category=readGuestCategory(data.category);
  if(category==="UNKNOWN") invalid("category");
  const patch=Object.fromEntries(guestFieldKeys.filter(k=>Object.hasOwn(data,k)).map(k=>[k,data[k]]));
  const fields={...emptyGuest,...normalizeGuestPatch(patch,today)};
  if(fields.phone) fields.phone=normalizeParentContact("PHONE",fields.phone);
  if(!fields.name) invalid("name");
  if(!fields.gender) invalid("gender");
  if(category==="ADULT"){
    if(!fields.phone) invalid("phone");
    if(data.guardian!==undefined&&data.guardian!==null) invalid("guardian");
    return {...fields,category,guardian:null};
  }
  return {...fields,category,guardian:guardian(data.guardian)};
}
/** New versioned fingerprint must not rewrite the old receipt fingerprint. */
export function guestIntakeFingerprint(centerId:string, operation:"create"|"patch",target:string|null,expectedVersion:number|null,intake:GuestIntake):string {
  return JSON.stringify({contract:"guest-intake-v1",centerId,operation,target,expectedVersion,fields:Object.fromEntries(guestFieldKeys.map(k=>[k,intake[k]])),category:intake.category,guardian:intake.guardian===null?null:{parentUserId:intake.guardian.parentUserId,relationship:intake.guardian.relationship}});
}

/** Partial command; normalize request before receipt lookup rather than fingerprinting
 * current DB state (which can change after the original successful command). */
export type GuestIntakePatch=Partial<GuestFields>&{category?:Exclude<GuestCategory,"UNKNOWN">;guardian?:GuestGuardian|null};
export type ExistingPersonGuestCreate = {
 mode:"existing";
 personId:CanonicalId<"person">;
 expectedPersonVersion:number;
 fields:Pick<GuestIntake,"category"|"guardian"|"email"|"note">;
};
/** Presence of personId selects the explicit existing-Person grammar. No identity
 * aliases or demographic completion are accepted in this variant. */
export function normalizeGuestCreate(input:unknown,today:string):
 {mode:"fresh";patch:GuestIntakePatch}|ExistingPersonGuestCreate {
 const data=object(input,"body");
 if(!Object.hasOwn(data,"personId")&&!Object.hasOwn(data,"expectedPersonVersion"))
  return {mode:"fresh",patch:normalizeGuestIntakePatch(data,today)};
 if(Object.keys(data).some(k=>!["personId","expectedPersonVersion","category","email","note","guardian"].includes(k)))invalid("unknown");
 if(typeof data.personId!=="string"||!isCanonicalId(data.personId))invalid("personId");
 const version=data.expectedPersonVersion;
 if(typeof version!=="number"||!Number.isSafeInteger(version)||version<1)invalid("expectedPersonVersion");
 const patch=normalizeGuestIntakePatch(Object.fromEntries(Object.entries(data).filter(([k])=>k!=="personId"&&k!=="expectedPersonVersion")),today);
 if(!patch.category)invalid("category");
 if(patch.category==="ADULT"&&patch.guardian!=null)invalid("guardian");
 if(patch.category==="MINOR"&&!patch.guardian)invalid("guardian");
 return {mode:"existing",personId:parseCanonicalId<"person">(data.personId),expectedPersonVersion:version,
  fields:{category:patch.category,email:patch.email??null,note:patch.note??null,guardian:patch.guardian??null}};
}
export function existingPersonGuestFingerprint(centerId:string,command:ExistingPersonGuestCreate):string {
 const {personId,expectedPersonVersion,fields}=command;
 return JSON.stringify({contract:"guest-existing-person-v1",mode:"existing",centerId,personId,expectedPersonVersion,
  category:fields.category,email:fields.email,note:fields.note,
  guardian:fields.guardian===null?null:{parentUserId:fields.guardian.parentUserId,relationship:fields.guardian.relationship}});
}
export function normalizeGuestIntakePatch(input:unknown,today:string):GuestIntakePatch{
 const data=object(input,"body");
 if(Object.keys(data).some(k=>k!=="category"&&k!=="guardian"&&!guestFieldKeys.some(f=>f===k)))invalid("unknown");
 const patch:GuestIntakePatch=normalizeGuestPatch(Object.fromEntries(guestFieldKeys.filter(k=>Object.hasOwn(data,k)).map(k=>[k,data[k]])),today);
 if(patch.phone)patch.phone=normalizeParentContact("PHONE",patch.phone);
 if(Object.hasOwn(data,"category")){const category=readGuestCategory(data.category);if(category==="UNKNOWN")invalid("category");patch.category=category;}
 if(Object.hasOwn(data,"guardian"))patch.guardian=data.guardian===null?null:guardian(data.guardian);
 return patch;
}
export function guestIntakeRequestFingerprint(centerId:string,operation:"create"|"patch",target:string|null,expectedVersion:number|null,patch:GuestIntakePatch):string{
 if(!Object.hasOwn(patch,"category")&&!Object.hasOwn(patch,"guardian"))return guestFingerprintInput(centerId,operation,target,expectedVersion,patch);
 const ordered=Object.fromEntries([...guestFieldKeys,"category","guardian"].filter(k=>Object.hasOwn(patch,k)).map(k=>[k,patch[k as keyof GuestIntakePatch]]));
 return JSON.stringify({contract:"guest-intake-request-v1",centerId,operation,target,expectedVersion,patch:ordered});
}
