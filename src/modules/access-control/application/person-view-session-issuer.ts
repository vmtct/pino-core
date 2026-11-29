// PAP-2447: unmounted server-side control plane. No data-plane authentication or subject session.
import type { RequestContext } from "../../../app/request-context";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PersonViewEligibilityService } from "./person-view-eligibility";
import type { StaffPasswordService } from "./staff-password-service";
import { planPersonViewIssue } from "../domain/person-view-session-plan";
import type { PersonViewSessionRepository } from "../infrastructure/d1/person-view-session-repository";

function denied():never {
  throw new DomainError({code:ErrorCode.AccessSupportSessionDenied,message:"Person VIEW launch denied",category:"forbidden",httpStatus:403});
}
function hex(bytes:Uint8Array):string {
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}
export class PersonViewSessionIssuer {
  constructor(
    private readonly password:Pick<StaffPasswordService,"resolve"|"verifyCurrentPassword">,
    private readonly eligibility:Pick<PersonViewEligibilityService,"requireEligible">,
    private readonly repository:Pick<PersonViewSessionRepository,"issue">,
    private readonly clock:()=>Date=()=>new Date(),
  ) {}
  // The first argument after context is the existing, independently authenticated HO password session.
  // Do not expose this method until the dedicated support transport enforces its own host and CSRF rules.
  async issue(context:RequestContext,founderSession:string,input:Readonly<{selection:unknown;password:string;reason:string}>) {
    if(typeof input.reason!=="string"||input.reason.trim().length<3||input.reason.trim().length>500||
       typeof input.password!=="string"||typeof founderSession!=="string"||!founderSession) denied();
    const actor=await this.password.resolve(founderSession);
    if(actor.externalProvider!=="local_password") denied();
    const initial=await this.eligibility.requireEligible(actor,input.selection);
    const proof=await this.password.verifyCurrentPassword(context,actor,input.password);
    // Re-resolve ordinary Founder authentication and the same exact subject after step-up.
    const current=await this.password.resolve(founderSession);
    if(current.externalProvider!=="local_password"||current.userId!==actor.userId) denied();
    const target=await this.eligibility.requireEligible(current,initial.selection);
    if(JSON.stringify(target)!==JSON.stringify(initial)) denied();
    const snapshot=planPersonViewIssue({sessionId:createCanonicalId<"person_view_session">(),
      authority:{actorUserId:current.userId,target},proof,reason:input.reason,now:this.clock().toISOString()});
    if(!snapshot) denied();
    const launch=hex(crypto.getRandomValues(new Uint8Array(32)));
    const hash=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(launch))));
    await this.repository.issue(context,snapshot,hash);
    // Secret is returned once to trusted control-plane caller, never logged or stored.
    return Object.freeze({sessionId:snapshot.sessionId,launch,expiresAt:snapshot.expiresAt,surface:target.selection.surface});
  }
}
