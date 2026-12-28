/** PAP-3152: client observations, never a source of domain authorization or business success. */
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId} from "../../platform/ids/canonical-id";

const actions={
 STAFF_CHECK_IN:"SHIFT",STAFF_CHECK_OUT:"SHIFT",
 LEARNER_CHECK_IN:"RECEPTION",GUEST_CHECK_IN:"RECEPTION",GUEST_CHECK_OUT:"RECEPTION",GUEST_RECONCILE:"RECEPTION",
 CHECKLIST_REMOVE_PHOTO:"CLASSROOM",CHECKLIST_CORRECT:"CLASSROOM",CLASS_CLOSE:"CLASSROOM",CLASS_OPEN:"CLASSROOM",CHECKLIST_CANCEL:"CLASSROOM",
 MISSION_ADD:"CLASSROOM",MISSION_ADD_NEXT:"CLASSROOM",MISSION_SWAP:"CLASSROOM",LESSON_OPEN:"CLASSROOM",
} as const;
const reasons=new Set([
 "TIMEKEEPING_UNAVAILABLE","ACTION_PENDING","CHECKOUT_NOT_VERIFIED","SHIFT_READBACK_REQUIRED","ASSIGNMENT_AMBIGUOUS",
 "NO_ACTIVE_ASSIGNMENT","CHECKIN_NOT_VERIFIED","ACTION_UNAVAILABLE","LEARNER_LOADING","CENTER_UNAVAILABLE",
 "GUEST_RECOVERY_SCOPE_INVALID","GUEST_LOADING","GUEST_RECONCILIATION_REQUIRED","CHECKLIST_NOT_ADMITTED",
 "EVIDENCE_TOO_LARGE","EVIDENCE_PENDING","EVIDENCE_INVALID","CHECKLIST_INCOMPLETE","MISSION_READ_ONLY",
 "MISSION_PATH_REQUIRED","MISSION_LOADING","MISSION_UNAVAILABLE","LEARNER_REQUIRED","LESSON_UNAVAILABLE",
 "COMMAND_FAILED","NETWORK_UNAVAILABLE","PERMISSION_DENIED","INVALID_INPUT","CONFLICT","UNKNOWN_RESULT",
]);
type Action=keyof typeof actions;
type Outcome="PENDING"|"BLOCKED"|"SUCCESS"|"FAILED";
export type TosIntentEvent={id:string;attemptId:string;action:Action;module:string;at:string;outcome:Outcome;reason:string|null};
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const datePattern=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const invalid=()=>new DomainError({code:ErrorCode.InvalidInput,message:"Invalid TOS action observation",category:"validation",httpStatus:400});
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"TOS observation Center scope denied",category:"forbidden",httpStatus:403});
const record=(value:unknown):Record<string,unknown>=>{
 if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();
 return value as Record<string,unknown>;
};
const id=(value:unknown):string=>{if(typeof value!=="string"||!idPattern.test(value))throw invalid();return value;};
export function parseTosActionIntents(input:unknown):{centerId:string;expectedActorId:string;events:TosIntentEvent[]}{
 const scope=record(input);
 if(Object.keys(scope).some(k=>k!=="centerId"&&k!=="events"&&k!=="expectedActorId")||typeof scope.centerId!=="string"||!isCanonicalId(scope.centerId)||typeof scope.expectedActorId!=="string"||!isCanonicalId(scope.expectedActorId)||!Array.isArray(scope.events)||scope.events.length<1||scope.events.length>25)throw invalid();
 const seen=new Set<string>();
 const events=scope.events.map((value):TosIntentEvent=>{
  const row=record(value);
  if(Object.keys(row).some(k=>!["id","attemptId","action","at","outcome","reason"].includes(k)))throw invalid();
  const eventId=id(row.id);
  if(seen.has(eventId))throw invalid();seen.add(eventId);
  if(typeof row.action!=="string"||!Object.hasOwn(actions,row.action)||typeof row.at!=="string"||!datePattern.test(row.at)||!Number.isFinite(Date.parse(row.at))||new Date(row.at).toISOString()!==row.at)throw invalid();
  const outcome=row.outcome;
  if(outcome!=="PENDING"&&outcome!=="BLOCKED"&&outcome!=="SUCCESS"&&outcome!=="FAILED")throw invalid();
  const terminal=outcome==="SUCCESS"||outcome==="FAILED";
  const attemptId=row.attemptId===undefined&&!terminal?eventId:id(row.attemptId);
  if(terminal?attemptId===eventId:attemptId!==eventId)throw invalid();
  const failure=outcome==="BLOCKED"||outcome==="FAILED";
  if(failure?(typeof row.reason!=="string"||!reasons.has(row.reason)):row.reason!==undefined)throw invalid();
  const action=row.action as Action;
  return {id:eventId,attemptId,action,module:actions[action],at:row.at,outcome,reason:failure?row.reason as string:null};
 });
 return {centerId:scope.centerId,expectedActorId:scope.expectedActorId,events};
}

/** Authorization of the observation does not authorize its action. Only the canonical current Staff-Center link may write. */
export async function appendTosActionIntents(db:D1Database,principal:AccessPrincipal,input:unknown,requestId:string,now=new Date().toISOString()){
 if(!principal.staffMemberId||principal.externalProvider==="support")throw denied();
 const {centerId,expectedActorId,events}=parseTosActionIntents(input);
 if(expectedActorId!==principal.userId)throw denied();
 const authorized=await db.prepare(`SELECT 1 present FROM access_users u
  JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id JOIN centers c ON c.id=a.scope_id
  WHERE u.id=? AND u.staff_member_id=? AND u.status='active' AND a.scope_type='CENTER'
    AND c.id=? AND c.status='active' AND a.status='active' AND r.status='active'
    AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1`)
  .bind(principal.userId,principal.staffMemberId,centerId,now,now).first();
 if(!authorized)throw denied();
 try{
  const statements=events.map(event=>db.prepare(`
   INSERT INTO tos_action_intent_events(actor_user_id,staff_member_id,center_id,event_id,attempt_id,action_code,module_key,outcome,reason_code,client_occurred_at,received_at,request_id)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
   ON CONFLICT(actor_user_id,event_id) DO UPDATE SET action_code=CASE WHEN
    staff_member_id=excluded.staff_member_id AND center_id=excluded.center_id AND attempt_id=excluded.attempt_id
    AND action_code=excluded.action_code AND module_key=excluded.module_key AND outcome=excluded.outcome
    AND reason_code IS excluded.reason_code AND client_occurred_at=excluded.client_occurred_at
   THEN action_code ELSE '' END`)
   .bind(principal.userId,principal.staffMemberId,centerId,event.id,event.attemptId,event.action,event.module,event.outcome,event.reason,event.at,now,requestId));
  const results=await db.batch(statements);
  if(results.length!==events.length||results.some(result=>!result.success))throw Error("TOS_ACTION_BATCH_UNCONFIRMED");
 }catch(error){
  const diagnostic=error instanceof Error?error.message:"";
  if(/tos_action_intent_code_guard|TOS_ACTION_ATTEMPT_MISSING|UNIQUE constraint failed: tos_action_intent_events/i.test(diagnostic))throw new DomainError({code:ErrorCode.Conflict,message:"TOS observation replay or attempt conflict",category:"conflict",httpStatus:409});
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"TOS observation persistence unavailable",category:"infrastructure",httpStatus:503,retryable:true});
 }
 return {data:{acceptedIds:events.map(e=>e.id)}};
}
