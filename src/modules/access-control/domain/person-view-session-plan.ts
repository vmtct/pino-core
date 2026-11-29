// PAP-2447: unmounted lifecycle plan; this is not authentication or a token service.
// Only server-owned fresh authority and a successful atomic persistence CAS may advance state.
import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { PersonViewEligibleContext } from "../application/person-view-eligibility";
import type { FreshStaffPasswordVerification } from "../application/staff-password-service";

export const PERSON_VIEW_LIFETIME_MS = 15 * 60 * 1000;
export const PERSON_VIEW_STEP_UP_MAX_AGE_MS = 60 * 1000;

type ActorId = CanonicalId<"access_user">;
type SessionId = CanonicalId<"person_view_session">;
type State = "PENDING_LAUNCH" | "ACTIVE" | "REVOKED";

export type PersonViewSessionSnapshot = Readonly<{
  sessionId: SessionId;
  actorUserId: ActorId;
  target: PersonViewEligibleContext;
  reason: string;
  stepUpRef: string;
  issuedAt: string;
  expiresAt: string;
  state: State;
  version: number;
  activatedAt: string | null;
  revokedAt: string | null;
}>;

// Caller MUST acquire this through authenticated server composition; never parse it from a request.
// The store must revalidate the live session and authority before returning protected data.
export type CurrentPersonViewAuthority = Readonly<{
  actorUserId: ActorId;
  target: PersonViewEligibleContext;
}>;

export type PersonViewTransition = Readonly<{
  expected: Readonly<{sessionId: SessionId; version: number; state: State}>;
  next: PersonViewSessionSnapshot;
  audit: "PERSON_VIEW_ACTIVATED" | "PERSON_VIEW_REVOKED";
}>;

function instant(value: string): number {
  const t=Date.parse(value);
  return Number.isFinite(t) && new Date(t).toISOString()===value ? t : NaN;
}
function sameTarget(a: PersonViewEligibleContext,b: PersonViewEligibleContext): boolean {
  const x=a.selection,y=b.selection,p=a.readScope,q=b.readScope;
  if(x.personId!==y.personId || x.actorId!==y.actorId || x.actorKind!==y.actorKind || x.surface!==y.surface ||
    a.subjectAccessUserId!==b.subjectAccessUserId || p.kind!==q.kind) return false;
  if(x.surface==="BO" && (y.surface!=="BO" || x.centerId!==y.centerId)) return false;
  if(x.surface==="PINER" && (y.surface!=="PINER" || x.program!==y.program || x.studentId!==y.studentId)) return false;
  if(p.kind==="BO_CENTER_STAFF_DIRECTORY") return q.kind===p.kind && p.centerId===q.centerId;
  if(p.kind==="PINER_PRIVATE_PORTFOLIO") return q.kind===p.kind && p.program===q.program && p.subjectPersonId===q.subjectPersonId && p.studentId===q.studentId;
  return true;
}
function frozenTarget(target: PersonViewEligibleContext): PersonViewEligibleContext {
  return Object.freeze({selection:Object.freeze({...target.selection}),readScope:Object.freeze({...target.readScope}),subjectAccessUserId:target.subjectAccessUserId});
}
function validTime(s: PersonViewSessionSnapshot,now:string): boolean {
  const issued=instant(s.issuedAt),expires=instant(s.expiresAt),at=instant(now);
  return Number.isFinite(issued)&&Number.isFinite(expires)&&Number.isFinite(at)&&
    expires-issued===PERSON_VIEW_LIFETIME_MS&&at>=issued&&at<expires&&
    Number.isSafeInteger(s.version)&&s.version>=1;
}
function matches(s: PersonViewSessionSnapshot,authority:CurrentPersonViewAuthority|null): boolean {
  return authority!==null&&s.actorUserId===authority.actorUserId&&sameTarget(s.target,authority.target);
}

export function planPersonViewIssue(input:Readonly<{
  sessionId:SessionId;
  authority:CurrentPersonViewAuthority;
  proof:FreshStaffPasswordVerification;
  reason:string;
  now:string;
}>):PersonViewSessionSnapshot|null {
  const {sessionId,authority,proof,now}=input;
  const at=instant(now),verified=instant(proof.verifiedAt),reason=input.reason.trim();
  const prefix="staff-password-verification:";
  if(!isCanonicalId(sessionId)||!isCanonicalId(authority.actorUserId)||proof.userId!==authority.actorUserId||
    authority.target.subjectAccessUserId===authority.actorUserId||
    !Number.isFinite(at)||!Number.isFinite(verified)||verified>at||at-verified>PERSON_VIEW_STEP_UP_MAX_AGE_MS||
    !proof.proofRef.startsWith(prefix)||!isCanonicalId(proof.proofRef.slice(prefix.length))||
    reason.length<3||reason.length>500) return null;
  return Object.freeze({sessionId,actorUserId:authority.actorUserId,target:frozenTarget(authority.target),reason,stepUpRef:proof.proofRef,
    issuedAt:now,expiresAt:new Date(at+PERSON_VIEW_LIFETIME_MS).toISOString(),state:"PENDING_LAUNCH",version:1,activatedAt:null,revokedAt:null});
}

// A transition is only a plan: repository MUST require exact unused launch digest,
// matching actor/target binding, version and state in a single atomic UPDATE + audit.
export function planPersonViewActivation(s:PersonViewSessionSnapshot,authority:CurrentPersonViewAuthority|null,now:string):PersonViewTransition|null {
  if(s.state!=="PENDING_LAUNCH"||s.version!==1||s.activatedAt!==null||s.revokedAt!==null||
    !validTime(s,now)||!matches(s,authority)) return null;
  return transition(s,{...s,state:"ACTIVE",activatedAt:now,version:s.version+1},"PERSON_VIEW_ACTIVATED");
}

// Revoke does not require current target entitlement. The caller must authenticate the
// issuing Founder or prove ownership of this exact support session through the control plane.
export function planPersonViewRevocation(s:PersonViewSessionSnapshot,authenticatedActorId:ActorId,now:string):PersonViewTransition|null {
  const at=instant(now);
  if(s.actorUserId!==authenticatedActorId||s.state==="REVOKED"||s.revokedAt!==null||
    !Number.isSafeInteger(s.version)||s.version<1||s.version>=Number.MAX_SAFE_INTEGER||
    !Number.isFinite(at)||!(at>=instant(s.issuedAt))) return null;
  return transition(s,{...s,state:"REVOKED",revokedAt:now,version:s.version+1},"PERSON_VIEW_REVOKED");
}

export function hasCurrentPersonViewReadPlan(s:PersonViewSessionSnapshot,authority:CurrentPersonViewAuthority|null,now:string):boolean {
  return s.state==="ACTIVE"&&s.version===2&&s.activatedAt!==null&&s.revokedAt===null&&
    instant(s.activatedAt)>=instant(s.issuedAt)&&instant(s.activatedAt)<=instant(now)&&
    validTime(s,now)&&matches(s,authority);
}

function transition(s:PersonViewSessionSnapshot,next:PersonViewSessionSnapshot,audit:PersonViewTransition["audit"]):PersonViewTransition {
  return Object.freeze({expected:Object.freeze({sessionId:s.sessionId,version:s.version,state:s.state}),next:Object.freeze(next),audit});
}
