// PAP-2447: unmounted support control plane. Never returns a normal AccessPrincipal.
// The transport must independently enforce host, origin, CSRF and purpose-specific cookie isolation.
import type { RequestContext } from "../../../app/request-context";
import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PersonViewEligibilityService } from "./person-view-eligibility";
import type { StaffPasswordService } from "./staff-password-service";
import type { PersonViewSessionRepository } from "../infrastructure/d1/person-view-session-repository";
import { hasCurrentPersonViewReadPlan, planPersonViewActivation, planPersonViewRevocation } from "../domain/person-view-session-plan";

type Id=CanonicalId<"person_view_session">;
function deny():never {
  throw new DomainError({code:ErrorCode.AccessSupportSessionDenied,message:"Person VIEW session denied",category:"forbidden",httpStatus:403});
}
function hex(bytes:Uint8Array):string {return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");}
async function hash(secret:string):Promise<string> {
  if(typeof secret!=="string"||!/^[0-9a-f]{64}$/.test(secret)) deny();
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(secret))));
}

export class PersonViewSessionControl {
  constructor(
    private readonly password:Pick<StaffPasswordService,"resolve">,
    private readonly eligibility:Pick<PersonViewEligibilityService,"requireEligible">,
    private readonly repository:Pick<PersonViewSessionRepository,"findOwned"|"findActive"|"activate"|"revoke">,
    private readonly clock:()=>Date=()=>new Date(),
  ) {}
  private async actor(normalSession:string) {
    if(typeof normalSession!=="string"||!normalSession) deny();
    const actor=await this.password.resolve(normalSession);
    if(actor.externalProvider!=="local_password") deny();
    return actor;
  }
  async activate(context:RequestContext,normalSession:string,id:Id,launch:string) {
    if(!isCanonicalId(id)) deny();
    const launchDigest=await hash(launch);
    const actor=await this.actor(normalSession);
    const current=await this.repository.findOwned(context,id,actor.userId);
    if(!current||current.state!=="PENDING_LAUNCH") deny();
    const target=await this.eligibility.requireEligible(actor,current.target.selection);
    const plan=planPersonViewActivation(current,{actorUserId:actor.userId,target},this.clock().toISOString());
    if(!plan) deny();
    const secret=hex(crypto.getRandomValues(new Uint8Array(32)));
    if(!await this.repository.activate(context,plan,launchDigest,await hash(secret))) deny();
    return Object.freeze({sessionId:id,secret,expiresAt:current.expiresAt,surface:target.selection.surface});
  }
  // This returns support-scoped authority, not permission to return arbitrary data.
  // Each dedicated reader must still enforce the canonical resource/privacy checks.
  async requireRead(context:RequestContext,normalSession:string,id:Id,secret:string,expectedKind:"TOS_SELF_PROFILE"|"BO_CENTER_STAFF_DIRECTORY"|"PINER_PRIVATE_PORTFOLIO") {
    if(!isCanonicalId(id)) deny();
    const digest=await hash(secret);
    const actor=await this.actor(normalSession);
    const snapshot=await this.repository.findActive(context,id,actor.userId,digest,this.clock().toISOString());
    if(!snapshot||snapshot.target.readScope.kind!==expectedKind) deny();
    const target=await this.eligibility.requireEligible(actor,snapshot.target.selection);
    const now=this.clock().toISOString();
    if(!hasCurrentPersonViewReadPlan(snapshot,{actorUserId:actor.userId,target},now)) deny();
    // Read the durable state again after entitlement IO; deny intervening revoke or expiry.
    const latest=await this.repository.findActive(context,id,actor.userId,digest,now);
    if(!latest||latest.version!==snapshot.version||!hasCurrentPersonViewReadPlan(latest,{actorUserId:actor.userId,target},now)) deny();
    return Object.freeze({sessionId:id,actorUserId:actor.userId,target:latest.target,expiresAt:latest.expiresAt});
  }
  // Allow the independently authenticated issuer to exit even if target permission has been revoked.
  async revoke(context:RequestContext,normalSession:string,id:Id):Promise<void> {
    if(!isCanonicalId(id)) deny();
    const actor=await this.actor(normalSession);
    const current=await this.repository.findOwned(context,id,actor.userId);
    if(!current) deny();
    if(current.state==="REVOKED") return;
    const plan=planPersonViewRevocation(current,actor.userId,this.clock().toISOString());
    if(!plan) deny();
    if(await this.repository.revoke(context,plan)) return;
    const latest=await this.repository.findOwned(context,id,actor.userId);
    if(latest?.state==="REVOKED") return;
    deny();
  }
}
