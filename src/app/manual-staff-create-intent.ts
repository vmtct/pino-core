// PAP-2358 · HO Manual Staff Creation / WFM-STAFF.
// Pure command boundary; never logs input or grants a role.
import { normalizeManualStaffProfile, type ManualStaffProfile } from "./manual-staff-profile";
import { normalizeStaffAccessEmail } from "../modules/access-control/application/staff-access-provisioning";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import type { CanonicalId } from "../platform/ids/canonical-id";

export type ManualStaffLoginIntent = { email: string; password: string };
export interface ManualStaffCreateIntent {
  profile: ManualStaffProfile;
  login: ManualStaffLoginIntent | null;
}
function invalid(field: string): never {
  throw new DomainError({code:ErrorCode.WorkforceStaffInvalidInput,message:"Manual Staff creation input is invalid",category:"validation",httpStatus:400,details:{field}});
}
export function normalizeManualStaffCreateIntent(input: unknown): ManualStaffCreateIntent {
  if (typeof input !== "object" || input === null || Array.isArray(input)) invalid("command");
  const {login, ...fields} = input as Record<string, unknown>;
  const profile = normalizeManualStaffProfile(fields);
  if (login === undefined || login === null) return {profile,login:null};
  if (typeof login !== "object" || Array.isArray(login)) invalid("login");
  const value = login as Record<string,unknown>;
  if (Object.keys(value).some(k=>k!=="email" && k!=="password")) invalid("login");
  if (value.email !== undefined) {
    let email: string;
    try {email=normalizeStaffAccessEmail(value.email);} catch {invalid("login.email");}
    if (email!==profile.email) invalid("login.email");
  }
  if(typeof value.password!=="string" || value.password.length<10 || value.password.length>128) invalid("login.password");
  return {profile,login:{email:profile.email,password:value.password}};
}

const encoder = new TextEncoder();
async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, value: string): Promise<ArrayBuffer> {
  const imported = await crypto.subtle.importKey("raw",key,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return crypto.subtle.sign("HMAC",imported,encoder.encode(value));
}
function hex(value:ArrayBuffer):string {
  return [...new Uint8Array(value)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
/**
 * Existing password-pepper V1 custody; derive a distinct domain key.
 * No raw credential or unhashed command is returned/persisted. Stable V1 replay
 * requires the same key: missing configuration fails closed, rotation requires
 * explicit versioned recovery rather than falling back to an unkeyed hash.
 * roleId is the separately authorized canonical Staff role, never caller supplied.
 */
export async function manualStaffLoginReplayEvidence(input:{
  actorUserId:CanonicalId<"access_user">; profile:ManualStaffProfile;
  login:ManualStaffLoginIntent; roleId:CanonicalId<"access_role">;
  idempotencyKey:string; pepper:string|undefined;
}):Promise<{keyHash:string;fingerprint:string;scheme:"LOGIN_HMAC_SHA256_V1"}> {
  const key=input.idempotencyKey.trim();
  if(!key || key.length>200) invalid("idempotencyKey");
  if(!input.pepper || input.pepper.length<32) throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Manual Staff login configuration is unavailable",category:"infrastructure",httpStatus:503});
  if(input.login.email!==input.profile.email) invalid("login.email");
  const keyHash=hex(await crypto.subtle.digest("SHA-256",encoder.encode(key)));
  const derived=await hmac(encoder.encode(input.pepper),"PINO/workforce/manual-staff-create/receipt/login/v1");
  const fingerprint=hex(await hmac(derived,JSON.stringify({
    operation:"HO_MANUAL_STAFF_CREATE_LOGIN_V1",actorUserId:input.actorUserId, keyHash,
    profile:input.profile, roleId:input.roleId, password:input.login.password,
  })));
  return {keyHash,fingerprint,scheme:"LOGIN_HMAC_SHA256_V1"};
}
