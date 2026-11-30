// PAP-2454: private unmounted origin binding proof. Not an authenticator.
// The binding must originate in the authenticated HO issue flow and be persisted
// against the exact support session. Never take it from a public request.
import type { StaffPasswordService } from "./staff-password-service";
import type { AccessService } from "./access-service";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export type PersonViewOriginBinding = Readonly<{
  originSessionId: CanonicalId<"staff_session">;
  actorUserId: CanonicalId<"access_user">;
  originExpiresAt: string;
}>;
type OriginRow={id:string;user_id:string;issued_at:string;expires_at:string};
function deny():never {
  throw new DomainError({code:ErrorCode.AccessSupportSessionDenied,message:"Person VIEW originating session denied",category:"forbidden",httpStatus:403});
}
function utc(s:string):boolean {
  const t=Date.parse(s);return Number.isFinite(t)&&new Date(t).toISOString()===s;
}
function valid(row:OriginRow|null,at:string):row is OriginRow{
  return !!row&&isCanonicalId(row.id)&&isCanonicalId(row.user_id)&&utc(row.issued_at)&&utc(row.expires_at)&&row.issued_at<=at&&row.expires_at>at;
}
async function digest(value:string):Promise<string>{
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,"0")).join("");
}
export class PersonViewOriginSessionProof {
  constructor(
    private readonly db:D1Database,
    private readonly password:Pick<StaffPasswordService,"status">,
    private readonly access:Pick<AccessService,"authorizeFounderHo"|"authorize">,
    private readonly clock:()=>Date=()=>new Date(),
  ){}
  // Accept the ordinary bearer only in the existing authenticated HO control plane.
  async capture(normalSession:string):Promise<PersonViewOriginBinding>{
    if(typeof normalSession!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(normalSession))deny();
    const {principal,passwordChangeRequired}=await this.password.status(normalSession);
    if(passwordChangeRequired||principal.externalProvider!=="local_password"||!isCanonicalId(principal.userId))deny();
    await this.access.authorizeFounderHo(principal);
    await this.access.authorize(principal,"access.support.impersonate",{});
    const hash=await digest(normalSession),at=this.clock().toISOString();
    const row=await this.db.prepare(`SELECT s.id,s.user_id,s.issued_at,s.expires_at
      FROM access_staff_sessions s JOIN access_users u ON u.id=s.user_id
      JOIN access_staff_password_credentials c ON c.user_id=s.user_id
      WHERE s.token_hash=? AND s.user_id=? AND s.authentication_method='PASSWORD'
      AND s.revoked_at IS NULL AND s.issued_at<=? AND s.expires_at>?
      AND u.status='active' AND c.password_change_required=0`)
      .bind(hash,principal.userId,at,at).first<OriginRow>();
    if(!valid(row,at)||row.user_id!==principal.userId)deny();
    return Object.freeze({originSessionId:parseCanonicalId<"staff_session">(row.id),actorUserId:principal.userId,originExpiresAt:row.expires_at});
  }
  // Liveness only. This does NOT authenticate a user, create a principal, or
  // replace current Founder permission, target entitlement or support-token checks.
  async isLive(binding:PersonViewOriginBinding):Promise<boolean>{
    const at=this.clock().toISOString();
    if(!binding||!isCanonicalId(binding.originSessionId)||!isCanonicalId(binding.actorUserId)||!utc(binding.originExpiresAt)||binding.originExpiresAt<=at)return false;
    const row=await this.db.prepare(`SELECT s.id,s.user_id,s.issued_at,s.expires_at
      FROM access_staff_sessions s JOIN access_users u ON u.id=s.user_id
      JOIN access_staff_password_credentials c ON c.user_id=s.user_id
      WHERE s.id=? AND s.user_id=? AND s.authentication_method='PASSWORD'
      AND s.revoked_at IS NULL AND s.issued_at<=? AND s.expires_at>?
      AND u.status='active' AND c.password_change_required=0`)
      .bind(binding.originSessionId,binding.actorUserId,at,at).first<OriginRow>();
    return valid(row,at)&&row.id===binding.originSessionId&&row.user_id===binding.actorUserId&&row.expires_at===binding.originExpiresAt;
  }
}
