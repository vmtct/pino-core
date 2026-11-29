// PAP-2454: isolated control, not a normal login or public transport.
import type { RequestContext } from "../../../app/request-context";
import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PersonViewBoundAuthority, PersonViewReadScope, PersonViewSelection } from "./person-view-eligibility";
import type { PersonViewSessionRepository } from "../infrastructure/d1/person-view-session-repository";
import { hasCurrentPersonViewReadPlan, planPersonViewActivation } from "../domain/person-view-session-plan";

type Id=CanonicalId<"person_view_session">;
type Surface=PersonViewSelection["surface"];
function deny():never {
  throw new DomainError({code:ErrorCode.AccessSupportSessionDenied,message:"Person VIEW session denied",category:"forbidden",httpStatus:403});
}
function hex(bytes:Uint8Array):string {return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");}
async function hash(secret:string):Promise<string> {
  if(typeof secret!=="string"||!/^[0-9a-f]{64}$/.test(secret)) deny();
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(secret))));
}
const readKind={TOS:"TOS_SELF_PROFILE",BO:"BO_CENTER_STAFF_DIRECTORY",PINER:"PINER_PRIVATE_PORTFOLIO"} as const;
export class PersonViewBoundSessionControl {
  constructor(
    private readonly authority:Pick<PersonViewBoundAuthority,"requireCurrent">,
    private readonly repository:Pick<PersonViewSessionRepository,"findBound"|"activateBound"|"exitBound">,
    private readonly clock:()=>Date=()=>new Date(),
  ) {}
  // Surface must come from the trusted host composition, never a request body.
  async activate(context:RequestContext,surface:Surface,id:Id,launch:string) {
    if(!isCanonicalId(id)||!Object.hasOwn(readKind,surface)) deny();
    const digest=await hash(launch);
    const snapshot=await this.repository.findBound(context,id,surface,"launch",digest,this.clock().toISOString());
    if(!snapshot||snapshot.target.readScope.kind!==readKind[surface]) deny();
    const target=await this.authority.requireCurrent(snapshot);
    const secret=hex(crypto.getRandomValues(new Uint8Array(32))),sessionDigest=await hash(secret);
    const plan=planPersonViewActivation(snapshot,{actorUserId:snapshot.actorUserId,target},this.clock().toISOString());
    if(!plan||!await this.repository.activateBound(context,plan,digest,sessionDigest)) deny();
    await this.requireRead(context,surface,id,secret,readKind[surface]);
    return Object.freeze({sessionId:id,secret,expiresAt:snapshot.expiresAt,surface});
  }
  // The transport must authenticate same-origin POST and select the surface.
  // This only terminates an exact support credential; it cannot authorize reads.
  async exit(context:RequestContext,surface:Surface,id:Id,secret:string):Promise<void> {
    if(!isCanonicalId(id)||!Object.hasOwn(readKind,surface)) deny();
    if(!await this.repository.exitBound(context,id,surface,await hash(secret),this.clock().toISOString())) deny();
  }
  async requireRead(context:RequestContext,surface:Surface,id:Id,secret:string,expectedKind:PersonViewReadScope["kind"]) {
    if(!isCanonicalId(id)||!Object.hasOwn(readKind,surface)||readKind[surface]!==expectedKind) deny();
    const digest=await hash(secret);
    const snapshot=await this.repository.findBound(context,id,surface,"active",digest,this.clock().toISOString());
    if(!snapshot||snapshot.target.readScope.kind!==expectedKind) deny();
    const target=await this.authority.requireCurrent(snapshot);
    const current=await this.repository.findBound(context,id,surface,"active",digest,this.clock().toISOString());
    if(!current||current.version!==snapshot.version||!hasCurrentPersonViewReadPlan(current,{actorUserId:snapshot.actorUserId,target},this.clock().toISOString())) deny();
    const verified=await this.authority.requireCurrent(current);
    const latest=await this.repository.findBound(context,id,surface,"active",digest,this.clock().toISOString());
    if(!latest||latest.version!==current.version||!hasCurrentPersonViewReadPlan(latest,{actorUserId:current.actorUserId,target:verified},this.clock().toISOString())) deny();
    return Object.freeze({sessionId:id,actorUserId:latest.actorUserId,target:latest.target,expiresAt:latest.expiresAt});
  }
}
