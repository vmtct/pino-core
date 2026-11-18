import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type MyTimeGuestId = CanonicalId<"mytime_guest">;
export type GuestGender = "MALE" | "FEMALE";
export interface GuestFields {
  name: string | null;
  gender: GuestGender | null;
  phone: string | null;
  birthDate: string | null;
  email: string | null;
  note: string | null;
}
export type GuestPatch = Partial<GuestFields>;
export interface MyTimeGuest extends GuestFields {
  id: MyTimeGuestId;
  personId: CanonicalId<"person">;
  centerId: CanonicalId<"center">;
  createdAt: string;
  createdBy: CanonicalId<"access_user">;
  updatedAt: string;
  updatedBy: CanonicalId<"access_user">;
  version: number;
}
export const guestFieldKeys = ["name","gender","phone","birthDate","email","note"] as const;
export const emptyGuest: Readonly<GuestFields> = Object.freeze({name:null,gender:null,phone:null,birthDate:null,email:null,note:null});

function invalid(field: string): never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Guest field is invalid",category:"validation",httpStatus:400,details:{field}});
}
function text(value: unknown, max: number, field: string): string | null {
  if(value === null) return null;
  if(typeof value !== "string") return invalid(field);
  const normalized = value.trim();
  if(normalized.length > max || Array.from(normalized).some(c=>{const n=c.charCodeAt(0);return n<32&&n!==9&&n!==10&&n!==13||n===127;})) return invalid(field);
  return normalized || null;
}
function date(value: unknown, today: string): string | null {
  const normalized = text(value,10,"birthDate");
  if(normalized === null) return null;
  const timestamp=Date.parse(normalized+"T00:00:00.000Z");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(normalized)||!Number.isFinite(timestamp)||new Date(timestamp).toISOString().slice(0,10)!==normalized||normalized<"1900-01-01"||normalized>today) return invalid("birthDate");
  return normalized;
}
// PRIMITIVE: field completeness is BO form policy, not a database lifecycle gate.
export function normalizeGuestPatch(input: unknown, today: string): GuestPatch {
  if(!input || typeof input !== "object" || Array.isArray(input)) return invalid("body");
  const body=input as Record<string,unknown>;
  const result: GuestPatch={};
  if(Object.keys(body).some(key=>!guestFieldKeys.includes(key as typeof guestFieldKeys[number]))) return invalid("unknown");
  for(const key of guestFieldKeys) {
    if(!Object.hasOwn(body,key)) continue;
    const value=body[key];
    switch(key) {
      case "name":result.name=text(value,160,key);break;
      case "gender":
        if(value!==null&&value!=="MALE"&&value!=="FEMALE") return invalid(key);
        result.gender=value;break;
      case "phone": {
        const phone=text(value,32,key);
        if(phone!==null&&!/^\+?[0-9][0-9 ()-]{2,30}$/.test(phone))return invalid(key);
        result.phone=phone;break;
      }
      case "birthDate":result.birthDate=date(value,today);break;
      case "email": {
        const email=text(value,254,key);
        if(email!==null&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return invalid(key);
        result.email=email;break;
      }
      case "note":result.note=text(value,2000,key);break;
    }
  }
  return result;
}
export function guestFingerprintInput(centerId: string, operation: "create" | "patch", target: string | null, expectedVersion: number | null, patch: GuestPatch): string {
  const ordered=Object.fromEntries(guestFieldKeys.filter(key=>Object.hasOwn(patch,key)).map(key=>[key,patch[key]]));
  return JSON.stringify({centerId,operation,target,expectedVersion,patch:ordered});
}
