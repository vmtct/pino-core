// PAP-2454: unmounted HO-only bound issuance. No ordinary credential crosses hosts.
import type { RequestContext } from "../../../app/request-context";
import type { PersonViewOriginSessionProof } from "./person-view-origin-session-proof";
import type { PersonViewEligibilityService } from "./person-view-eligibility";
import type { StaffPasswordService } from "./staff-password-service";
import type { PersonViewSessionRepository } from "../infrastructure/d1/person-view-session-repository";
import { PersonViewSessionIssuer } from "./person-view-session-issuer";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

function denied():never {
  throw new DomainError({code:ErrorCode.AccessSupportSessionDenied,message:"Person VIEW origin denied",category:"forbidden",httpStatus:403});
}
export class PersonViewBoundSessionIssuer {
  constructor(
    private readonly password:Pick<StaffPasswordService,"resolve"|"verifyCurrentPassword">,
    private readonly eligibility:Pick<PersonViewEligibilityService,"requireEligible">,
    private readonly origin:Pick<PersonViewOriginSessionProof,"capture"|"isLive">,
    private readonly repository:Pick<PersonViewSessionRepository,"issueBound">,
    private readonly clock:()=>Date=()=>new Date(),
  ) {}
  async issue(context:RequestContext,founderSession:string,input:Parameters<PersonViewSessionIssuer["issue"]>[2]) {
    const initial=await this.origin.capture(founderSession);
    const issuer=new PersonViewSessionIssuer(this.password,this.eligibility,{
      issue:async(ctx,s,hash)=>{
        const current=await this.origin.capture(founderSession);
        if(current.originSessionId!==initial.originSessionId||current.actorUserId!==initial.actorUserId||
          current.originExpiresAt!==initial.originExpiresAt||s.actorUserId!==current.actorUserId||
          current.originExpiresAt<s.expiresAt||!(await this.origin.isLive(current))) denied();
        await this.repository.issueBound(ctx,s,hash,current);
      }
    },this.clock);
    return issuer.issue(context,founderSession,input);
  }
}
