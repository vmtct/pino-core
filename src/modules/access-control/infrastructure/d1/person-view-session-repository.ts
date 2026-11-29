// PAP-2448: unmounted durable store. All inputs are server-owned plans, never request DTOs.
// A successful write is persistence evidence only, not a data-plane authorization.
import type { PersonViewOriginBinding } from "../../application/person-view-origin-session-proof";
import type { RequestContext } from "../../../../app/request-context";
import { createCanonicalId, parseCanonicalId } from "../../../../platform/ids/canonical-id";
import { parsePersonViewSelection, type PersonViewReadScope } from "../../application/person-view-eligibility";
import type { PersonViewSessionSnapshot, PersonViewTransition } from "../../domain/person-view-session-plan";

type Id = PersonViewSessionSnapshot["sessionId"];
type ActorId = PersonViewSessionSnapshot["actorUserId"];
type Row = {
  id:string; actor_user_id:string; target_person_id:string; target_actor_id:string;
  target_actor_kind:string; target_access_user_id:string|null; surface:string;
  center_id:string|null; program:string|null; student_id:string|null; read_kind:string;
  read_person_id:string|null; reason:string; step_up_ref:string; issued_at:string; expires_at:string;
  state:PersonViewSessionSnapshot["state"]; version:number; activated_at:string|null; revoked_at:string|null;
};
const columns="id,actor_user_id,target_person_id,target_actor_id,target_actor_kind,target_access_user_id,surface,center_id,program,student_id,read_kind,read_person_id,reason,step_up_ref,issued_at,expires_at,state,version,activated_at,revoked_at";
function digest(value:string):string {
  if(!/^[0-9a-f]{64}$/.test(value)) throw new Error("Invalid support digest");
  return value;
}
function decode(r:Row):PersonViewSessionSnapshot {
  const basic={personId:r.target_person_id,actorId:r.target_actor_id,actorKind:r.target_actor_kind,surface:r.surface};
  const selection=parsePersonViewSelection(r.surface==="PINER"?{...basic,program:r.program,studentId:r.student_id}:{...basic,centerId:r.center_id});
  let readScope:PersonViewReadScope;
  if(selection.surface==="TOS"&&r.read_kind==="TOS_SELF_PROFILE") readScope={kind:"TOS_SELF_PROFILE"};
  else if(selection.surface==="BO"&&r.read_kind==="BO_CENTER_STAFF_DIRECTORY") readScope={kind:"BO_CENTER_STAFF_DIRECTORY",centerId:selection.centerId};
  else if(selection.surface==="PINER"&&r.read_kind==="PINER_PRIVATE_PORTFOLIO"&&r.read_person_id){
    const subjectPersonId=parseCanonicalId<"person">(r.read_person_id);
    readScope=selection.program==="AFTERSCHOOL"?{kind:"PINER_PRIVATE_PORTFOLIO",program:"AFTERSCHOOL",subjectPersonId,studentId:selection.studentId}:{kind:"PINER_PRIVATE_PORTFOLIO",program:"MYTIME",subjectPersonId,studentId:null};
  } else throw new Error("Invalid persisted support scope");
  return Object.freeze({sessionId:parseCanonicalId<"person_view_session">(r.id),actorUserId:parseCanonicalId<"access_user">(r.actor_user_id),
    target:Object.freeze({selection,readScope:Object.freeze(readScope),subjectAccessUserId:r.target_access_user_id===null?null:parseCanonicalId<"access_user">(r.target_access_user_id)}),
    reason:r.reason,stepUpRef:r.step_up_ref,issuedAt:r.issued_at,expiresAt:r.expires_at,state:r.state,version:r.version,activatedAt:r.activated_at,revokedAt:r.revoked_at});
}

export class PersonViewSessionRepository {
  constructor(private readonly db:D1Database) {}
  private prepareIssue(context:RequestContext,s:PersonViewSessionSnapshot,launchDigest:string):D1PreparedStatement {
    if(s.state!=="PENDING_LAUNCH"||s.version!==1||s.activatedAt!==null||s.revokedAt!==null) throw new Error("Invalid issue plan");
    const t=s.target.selection,scope=s.target.readScope;
    return this.db.prepare(`INSERT INTO access_person_view_sessions(id,actor_user_id,target_person_id,target_actor_id,target_actor_kind,target_access_user_id,surface,center_id,program,student_id,read_kind,read_person_id,reason,step_up_ref,launch_digest,issued_at,expires_at,state,version,transition_at,audit_id,request_id,environment)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'PENDING_LAUNCH',1,?,?,?,?) RETURNING id`).bind(s.sessionId,s.actorUserId,t.personId,t.actorId,t.actorKind,s.target.subjectAccessUserId,t.surface,t.surface==="BO"?t.centerId:null,t.surface==="PINER"?t.program:null,t.surface==="PINER"?t.studentId:null,scope.kind,scope.kind==="PINER_PRIVATE_PORTFOLIO"?scope.subjectPersonId:null,s.reason,s.stepUpRef,digest(launchDigest),s.issuedAt,s.expiresAt,s.issuedAt,createCanonicalId<"audit_event">(),context.requestId,context.environment);
  }
  async issue(context:RequestContext,s:PersonViewSessionSnapshot,launchDigest:string):Promise<void> {
    const result=await this.prepareIssue(context,s,launchDigest).all<{id:string}>();
    if(!result.success||result.results.length!==1||result.results[0]?.id!==s.sessionId) throw new Error("Support issue not persisted");
  }
  // Only trusted HO-bound issuance may supply origin; the DB trigger verifies
  // canonical origin state in the same transaction as support issue and audit.
  async issueBound(context:RequestContext,s:PersonViewSessionSnapshot,launchDigest:string,origin:PersonViewOriginBinding):Promise<void> {
    if(origin.actorUserId!==s.actorUserId || origin.originExpiresAt<s.expiresAt) throw new Error("Invalid support origin");
    const result=await this.db.batch<{id:string}>([
      this.prepareIssue(context,s,launchDigest),
      this.db.prepare("INSERT INTO access_person_view_origin_bindings(support_session_id,origin_session_id,actor_user_id,origin_expires_at,bound_at,environment) VALUES(?,?,?,?,?,?) RETURNING support_session_id AS id").bind(s.sessionId,origin.originSessionId,origin.actorUserId,origin.originExpiresAt,s.issuedAt,context.environment),
    ]);
    if(result.length!==2||result.some(r=>!r.success||r.results.length!==1||r.results[0]?.id!==s.sessionId)) throw new Error("Support origin issue not persisted");
  }
  // Support-only credential lookup; the caller must independently revalidate
  // current Founder and target authority. Never resolve an ordinary principal.
  async findBound(context:RequestContext,id:Id,surface:PersonViewSessionSnapshot["target"]["selection"]["surface"],kind:"launch"|"active",secretDigest:string,at:string):Promise<PersonViewSessionSnapshot|null> {
    const state=kind==="launch"?"state='PENDING_LAUNCH' AND launch_digest=?":"state='ACTIVE' AND session_digest=? AND activated_at<=?";
    const args=kind==="launch"?[digest(secretDigest)]:[digest(secretDigest),at];
    const row=await this.db.prepare(`SELECT ${columns} FROM access_person_view_sessions WHERE id=? AND environment=? AND surface=? AND issued_at<=? AND expires_at>? AND ${state}
      AND EXISTS(SELECT 1 FROM access_person_view_current_origin_bindings b WHERE b.support_session_id=access_person_view_sessions.id AND b.environment=access_person_view_sessions.environment AND b.bound_at<=? AND b.origin_expires_at>?)`)
      .bind(id,context.environment,surface,at,at,...args,at,at).first<Row>();
    return row?decode(row):null;
  }
  async activateBound(context:RequestContext,plan:PersonViewTransition,launchDigest:string,sessionDigest:string):Promise<boolean> {
    const {expected,next}=plan;
    if(plan.audit!=="PERSON_VIEW_ACTIVATED"||expected.state!=="PENDING_LAUNCH"||next.state!=="ACTIVE"||next.activatedAt===null||expected.sessionId!==next.sessionId||next.version!==expected.version+1) throw new Error("Invalid bound activation plan");
    const at=next.activatedAt;
    const result=await this.db.prepare(`UPDATE access_person_view_sessions SET state='ACTIVE',version=version+1,activated_at=?,transition_at=?,session_digest=?,audit_id=?,request_id=?
      WHERE id=? AND actor_user_id=? AND environment=? AND surface=? AND state='PENDING_LAUNCH' AND version=? AND launch_digest=? AND issued_at<=? AND expires_at>?
      AND EXISTS(SELECT 1 FROM access_person_view_current_origin_bindings b WHERE b.support_session_id=access_person_view_sessions.id AND b.environment=access_person_view_sessions.environment AND b.bound_at<=? AND b.origin_expires_at>?) RETURNING id`)
      .bind(at,at,digest(sessionDigest),createCanonicalId<"audit_event">(),context.requestId,expected.sessionId,next.actorUserId,context.environment,next.target.selection.surface,expected.version,digest(launchDigest),at,at,at,at).all<{id:string}>();
    if(!result.success) throw new Error("Bound activation persistence failed");
    if(result.results.length===0) return false;
    if(result.results.length!==1||result.results[0]?.id!==expected.sessionId) throw new Error("Unexpected bound activation result");
    return true;
  }
  // Exit is revocation only. A matching bound active credential may terminate
  // its exact session even after origin expiry/logout or target access loss.
  async exitBound(context:RequestContext,id:Id,surface:PersonViewSessionSnapshot["target"]["selection"]["surface"],sessionDigest:string,at:string):Promise<boolean> {
    const hash=digest(sessionDigest);
    const binding="EXISTS(SELECT 1 FROM access_person_view_origin_bindings b WHERE b.support_session_id=access_person_view_sessions.id AND b.environment=access_person_view_sessions.environment AND b.actor_user_id=access_person_view_sessions.actor_user_id)";
    const result=await this.db.prepare(`UPDATE access_person_view_sessions SET state='REVOKED',version=version+1,revoked_at=?,transition_at=?,audit_id=?,request_id=?
      WHERE id=? AND environment=? AND surface=? AND session_digest=? AND state='ACTIVE' AND activated_at<=? AND ${binding} RETURNING id`)
      .bind(at,at,createCanonicalId<"audit_event">(),context.requestId,id,context.environment,surface,hash,at).all<{id:string}>();
    if(!result.success) throw new Error("Bound exit persistence failed");
    if(result.results.length===1&&result.results[0]?.id===id) return true;
    if(result.results.length!==0) throw new Error("Unexpected bound exit persistence result");
    const revoked=await this.db.prepare(`SELECT id FROM access_person_view_sessions WHERE id=? AND environment=? AND surface=? AND session_digest=? AND state='REVOKED' AND ${binding}`)
      .bind(id,context.environment,surface,hash).first<{id:string}>();
    return revoked?.id===id;
  }
  async findOwned(context:RequestContext,id:Id,actorId:ActorId):Promise<PersonViewSessionSnapshot|null> {
    const row=await this.db.prepare(`SELECT ${columns} FROM access_person_view_sessions WHERE id=? AND actor_user_id=? AND environment=?`).bind(id,actorId,context.environment).first<Row>();
    return row?decode(row):null;
  }
  async findActive(context:RequestContext,id:Id,actorId:ActorId,sessionDigest:string,at:string):Promise<PersonViewSessionSnapshot|null> {
    const row=await this.db.prepare(`SELECT ${columns} FROM access_person_view_sessions WHERE id=? AND actor_user_id=? AND environment=? AND session_digest=? AND state='ACTIVE' AND activated_at<=? AND expires_at>?`).bind(id,actorId,context.environment,digest(sessionDigest),at,at).first<Row>();
    return row?decode(row):null;
  }
  async activate(context:RequestContext,plan:PersonViewTransition,launchDigest:string,sessionDigest:string):Promise<boolean> {
    const {expected,next}=plan;
    if(plan.audit!=="PERSON_VIEW_ACTIVATED"||expected.state!=="PENDING_LAUNCH"||next.state!=="ACTIVE"||next.activatedAt===null||expected.sessionId!==next.sessionId||next.version!==expected.version+1) throw new Error("Invalid activation plan");
    const at=next.activatedAt;
    const result=await this.db.prepare(`UPDATE access_person_view_sessions SET state='ACTIVE',version=version+1,activated_at=?,transition_at=?,session_digest=?,audit_id=?,request_id=?
      WHERE id=? AND actor_user_id=? AND environment=? AND state='PENDING_LAUNCH' AND version=? AND launch_digest=? AND issued_at<=? AND expires_at>? RETURNING id`).bind(at,at,digest(sessionDigest),createCanonicalId<"audit_event">(),context.requestId,expected.sessionId,next.actorUserId,context.environment,expected.version,digest(launchDigest),at,at).all<{id:string}>();
    if(!result.success) throw new Error("Support activation persistence failed");
    if(result.results.length===0) return false;
    if(result.results.length!==1||result.results[0]?.id!==expected.sessionId) throw new Error("Unexpected support persistence result");
    return true;
  }
  async revoke(context:RequestContext,plan:PersonViewTransition):Promise<boolean> {
    const {expected,next}=plan;
    if(plan.audit!=="PERSON_VIEW_REVOKED"||expected.state==="REVOKED"||next.state!=="REVOKED"||next.revokedAt===null||expected.sessionId!==next.sessionId||next.version!==expected.version+1) throw new Error("Invalid revoke plan");
    const result=await this.db.prepare(`UPDATE access_person_view_sessions SET state='REVOKED',version=version+1,revoked_at=?,transition_at=?,audit_id=?,request_id=?
      WHERE id=? AND actor_user_id=? AND environment=? AND state=? AND version=? RETURNING id`).bind(next.revokedAt,next.revokedAt,createCanonicalId<"audit_event">(),context.requestId,expected.sessionId,next.actorUserId,context.environment,expected.state,expected.version).all<{id:string}>();
    if(!result.success) throw new Error("Support revocation persistence failed");
    if(result.results.length===0) return false;
    if(result.results.length!==1||result.results[0]?.id!==expected.sessionId) throw new Error("Unexpected support persistence result");
    return true;
  }
}
