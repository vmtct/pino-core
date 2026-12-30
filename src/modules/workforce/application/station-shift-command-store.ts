import {StationShiftLearnerProjection} from "./station-shift-learner-projection";
/** PAP-3177: internal command candidate, not mounted in HTTP.
 * Caller must first enforce the feature-owned permission and exact Center ACL.
 * This service additionally verifies the real self actor, active leader duty
 * and open personal session, evaluates only server evidence, then commits
 * source guards, one audit and one immutable receipt in a D1 transaction.
 */
import {readActiveStaffIdentityLinks} from "../../access-control/application/active-staff-identity-links";
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {evaluateStationChecklist,planStationTransition,StationShiftRuleError,type StationActor,type StationCheck,type StationShiftPhase,type StationShiftScope} from "../domain/station-shift";
import {StationShiftStateReader} from "./station-shift-state-reader";
import {StationShiftOperationalProjection} from "./station-shift-operational-projection";
import {StationShiftReadGuard} from "./station-shift-read-guard";

export type StationShiftCommand=Readonly<{
 scope:StationShiftScope;phase:StationShiftPhase;expectedStateVersion:number;expectedConfigId:string;expectedConfigVersion:number;
 checkedItemIds:readonly string[];idempotencyKey:string;
}>;
export type CommittedStationShift=Readonly<{
 id:string;scope:StationShiftScope;phase:StationShiftPhase;stateVersion:1|2;configId:string;configVersion:number;occurredAt:string;checks:readonly StationCheck[];
}>;
type Stored={id:string;center_id:string;shift_template_id:string;work_date:string;phase:StationShiftPhase;version:1|2;config_version:number;occurred_at:string;checks_json:string;request_fingerprint:string};
const rule=(code:string)=>new StationShiftRuleError(code);
const validManualIds=(ids:readonly string[]):boolean=>Array.isArray(ids)&&ids.length<=100&&ids.every(x=>typeof x==="string"&&x.length<=200);
async function sha256(s:string):Promise<string>{
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
}
const exactScope=(a:StationShiftScope,b:StationShiftScope)=>a.centerId===b.centerId&&a.shiftTemplateId===b.shiftTemplateId&&a.workDate===b.workDate;

export class StationShiftCommandStore{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date(),private readonly authorize?:(db:D1Database)=>Promise<void>){}
 /** Internal use after Center-scoped self authorization. Never trust client role flags or IDs. */
 async resolveLeader(db:D1Database,context:RequestContext,staffId:string,scope:StationShiftScope):Promise<StationActor>{
  if(context.actor?.actorType!=="user"||context.actor.support)throw rule("LEADER_CONTEXT_REQUIRED");
  await this.authorize?.(db);
  const userId=context.actor.actorId;
  const links=await readActiveStaffIdentityLinks(db,[],[userId]);
  if(links.length!==1||links[0]?.actorId!==userId||links[0]?.staffId!==staffId)throw rule("LEADER_CONTEXT_REQUIRED");
  const rows=await db.prepare(`SELECT l.id responsibilityId,s.id sessionId FROM workforce_staff_members m
   JOIN workforce_timekeeping_sessions s ON s.staff_member_id=m.id AND s.status='OPEN' AND s.check_in_at<=?
   JOIN workforce_shift_assignments a ON a.id=s.assignment_id AND a.status='ACTIVE' AND a.staff_member_id=m.id AND a.center_id=s.center_id AND a.work_date=s.work_date
   JOIN workforce_shift_leader_responsibilities l ON l.status='ACTIVE' AND l.shift_assignment_id=a.id AND l.center_id=a.center_id AND l.shift_template_id=a.shift_template_id AND l.work_date=a.work_date
   JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
   JOIN centers c ON c.id=a.center_id AND c.status='active'
   WHERE m.status='active' AND m.id=? AND a.center_id=? AND a.shift_template_id=? AND a.work_date=?
    AND (t.scope_type='GLOBAL' OR (t.scope_type='CENTER' AND t.center_id=c.id)) LIMIT 2`).bind(this.clock().toISOString(),staffId,scope.centerId,scope.shiftTemplateId,scope.workDate).all<{responsibilityId:string;sessionId:string}>();
  const leader=rows.results[0];
  if(!rows.success||rows.results.length!==1||!leader)throw rule("LEADER_CONTEXT_REQUIRED");
  return {userId,staffId,sessionId:leader.sessionId,responsibilityId:leader.responsibilityId,scope,activeLeader:true,openSession:true};
 }
 private async actor(db:D1Database,scope:StationShiftScope,context:RequestContext,actor:StationActor):Promise<void>{
  if(!actor.activeLeader||!actor.openSession||!exactScope(scope,actor.scope))throw rule("LEADER_CONTEXT_REQUIRED");
  const current=await this.resolveLeader(db,context,actor.staffId,scope);
  if(current.userId!==actor.userId||current.sessionId!==actor.sessionId||current.responsibilityId!==actor.responsibilityId)
   throw rule("LEADER_CONTEXT_REQUIRED");
 }
 /** Internal only. Dedicated ACL is mandatory, even for a leader with confirmation rights. */
 async acceptOffRoster(context:RequestContext,actor:StationActor,visitId:string,version:number,reason:string,
   authorizeAcceptance:(db:D1Database,scope:StationShiftScope)=>Promise<void>){
  parseCanonicalId(visitId);
  if(!Number.isSafeInteger(version)||version<1||!["EXTRA_SESSION","MAKEUP_SESSION","TRIAL_SESSION"].includes(reason))throw rule("INVALID_COMMAND");
  const {scope}=actor,{centerId,workDate,shiftTemplateId}=scope;
  const guard=new StationShiftReadGuard(this.db),now=this.clock().toISOString();
  await authorizeAcceptance(guard,scope);
  await this.actor(guard,scope,context,actor);
  const prior=await guard.prepare(`SELECT audit_id,accepted_at FROM workforce_station_visit_receipts WHERE visit_id=? AND visit_version=? AND center_id=? AND work_date=? AND shift_template_id=? AND actor_user_id=? AND session_id=? AND reason=?`)
   .bind(visitId,version,centerId,workDate,shiftTemplateId,actor.userId,actor.sessionId,reason).first<{audit_id:string;accepted_at:string}>();
  if(prior){
   await authorizeAcceptance(this.db,scope);
   await this.actor(this.db,scope,context,actor);
   return {...prior};
  }
  const state=await new StationShiftStateReader(guard).read(scope);
  if(state.status!=="OPEN"||now<state.openedAt)throw rule("STATION_NOT_OPEN");
  const evidence=await new StationShiftLearnerProjection(guard).observe(scope,now);
  const source=evidence.visits.find(v=>v.id===visitId)?.offRoster;
  if(!evidence.complete||!source||source.date!==workDate||source.version!==version)throw rule("VISIT_NOT_ELIGIBLE");
  const window=await guard.prepare("SELECT id FROM workforce_shift_templates WHERE id=? AND start_local_time<=? AND end_local_time>?")
   .bind(shiftTemplateId,source.time,source.time).first();
  if(!window)throw rule("VISIT_OUTSIDE_SHIFT");
  const audit=createAuditEvent(context,"WORKFORCE_STATION_VISIT_ACCEPTED","student_visit",parseCanonicalId(visitId),
   {centerId,workDate,shiftTemplateId,reason,version},{type:"user",id:parseCanonicalId(actor.userId)},now);
  if(this.clock().getTime()-Date.parse(now)>10000)throw rule("STATION_OBSERVATION_EXPIRED");
  await guard.commit([new AuditRepository(this.db).prepareAppend(audit),
   this.db.prepare(`INSERT INTO workforce_station_visit_receipts(visit_id,visit_version,center_id,work_date,shift_template_id,actor_user_id,session_id,reason,accepted_at,audit_id)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(visitId,version,centerId,workDate,shiftTemplateId,actor.userId,actor.sessionId,reason,now,audit.id)]);
  return {audit_id:audit.id,accepted_at:now};
 }

 /** Header and drawer data. No personal identifiers, source rows or writable system facts. */
 async review(context:RequestContext,staffId:string,scope:StationShiftScope){
  const guard=new StationShiftReadGuard(this.db);
  const actor=await this.resolveLeader(guard,context,staffId,scope);
  const now=this.clock().toISOString(),reader=new StationShiftStateReader(guard);
  const state=await reader.read(scope);
  const base={scope,status:state.status,stateVersion:state.version,observedAt:now};
  // Revalidate even when no checklist projection is required.
  const verified=async <T>(value:T):Promise<T>=>{
   await this.actor(this.db,scope,context,actor);
   return value;
  };
  if(state.status==="CLOSED")return verified({...base,phase:null,checks:[],closedAt:state.closedAt});
  const phase=state.status==="OPEN"?"CLOSE" as const:"OPEN" as const;
  const config=state.status==="OPEN"?state.config:await reader.config(scope.shiftTemplateId);
  if(!config)return verified({...base,phase,checks:[],blocked:"STATION_CONFIG_UNAVAILABLE" as const});
  const facts=await new StationShiftOperationalProjection(guard).observe(scope,phase,staffId,now);
  const checks=evaluateStationChecklist({scope,phase,now,config,checkedItemIds:[],observation:{scope,observedAt:now,facts}});
  return verified({...base,phase,configId:config.id,configVersion:config.version,checks});
 }
 private async replay(db:D1Database,actor:StationActor,scope:StationShiftScope,key:string,fingerprint:string):Promise<CommittedStationShift|null>{
  const row=await db.prepare(`SELECT id,center_id,shift_template_id,work_date,phase,version,config_version,occurred_at,checks_json,request_fingerprint
   FROM workforce_station_shift_transitions WHERE actor_user_id=? AND idempotency_key_hash=?`).bind(actor.userId,key).first<Stored>();
  if(!row)return null;
  if(row.request_fingerprint!==fingerprint||!exactScope(scope,{centerId:row.center_id,shiftTemplateId:row.shift_template_id,workDate:row.work_date}))throw rule("IDEMPOTENCY_CONFLICT");
  return {id:row.id,scope:{...scope},phase:row.phase,stateVersion:row.version,configId:row.shift_template_id,configVersion:row.config_version,occurredAt:row.occurred_at,checks:JSON.parse(row.checks_json) as StationCheck[]};
 }
 async execute(context:RequestContext,actor:StationActor,command:StationShiftCommand):Promise<CommittedStationShift>{
  const {scope,phase,expectedStateVersion,expectedConfigId,expectedConfigVersion,checkedItemIds,idempotencyKey}=command;
  if((phase!=="OPEN"&&phase!=="CLOSE")||typeof idempotencyKey!=="string"||idempotencyKey.length<1||idempotencyKey.length>200||
   !validManualIds(checkedItemIds)||
   !Number.isSafeInteger(expectedStateVersion)||!Number.isSafeInteger(expectedConfigVersion))throw rule("INVALID_COMMAND");
  parseCanonicalId(scope.centerId);parseCanonicalId(scope.shiftTemplateId);parseCanonicalId(actor.userId);
  const key=await sha256(idempotencyKey),fingerprint=await sha256(JSON.stringify([scope.centerId,scope.shiftTemplateId,scope.workDate,phase,expectedStateVersion,expectedConfigId,expectedConfigVersion,[...checkedItemIds].sort()]));
  const guard=new StationShiftReadGuard(this.db);
  await this.actor(guard,scope,context,actor);
  const replay=await this.replay(guard,actor,scope,key,fingerprint);
  if(replay){
   await this.actor(this.db,scope,context,actor);
   return replay;
  }
  const now=this.clock().toISOString(),reader=new StationShiftStateReader(guard);
  const current=await reader.read(scope);
  const activeConfig=current.status==="PENDING_OPEN"?await reader.config(scope.shiftTemplateId):undefined;
  const facts=await new StationShiftOperationalProjection(guard).observe(scope,phase,actor.staffId,now);
  const {receipt}=planStationTransition({current,phase,actor,now,...(activeConfig?{activeConfig}:{}),expectedStateVersion,expectedConfigId,expectedConfigVersion,checkedItemIds,observation:{scope,observedAt:now,facts}});
  const id=createCanonicalId<"station_shift_transition">(),audit=createAuditEvent(context,
   phase==="OPEN"?"WORKFORCE_STATION_SHIFT_OPENED":"WORKFORCE_STATION_SHIFT_CLOSED","station_shift_transition",id,
   {centerId:scope.centerId,shiftTemplateId:scope.shiftTemplateId,workDate:scope.workDate,configVersion:receipt.configVersion,stateVersion:receipt.stateVersion},
   {type:"user",id:parseCanonicalId(actor.userId)},now);
  // Bounded request snapshot. A retry gets a fresh observation, never an
  // unguarded second write. Actual actor and configuration CAS are also in SQL.
  if(this.clock().getTime()-Date.parse(now)>10_000)throw rule("STATION_OBSERVATION_EXPIRED");
  try{
   await guard.commit([new AuditRepository(this.db).prepareAppend(audit),
    this.db.prepare(`INSERT INTO workforce_station_shift_transitions(id,center_id,shift_template_id,work_date,version,phase,config_version,actor_user_id,staff_member_id,timekeeping_session_id,responsibility_id,occurred_at,checks_json,audit_event_id,idempotency_key_hash,request_fingerprint)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,scope.centerId,scope.shiftTemplateId,scope.workDate,receipt.stateVersion,phase,receipt.configVersion,actor.userId,actor.staffId,actor.sessionId,actor.responsibilityId,now,JSON.stringify(receipt.checks),audit.id,key,fingerprint)]);
  }catch{
   // A concurrent identical request may have committed. Recheck actor before
   // returning the exact prior receipt, including after a transport failure.
   await this.actor(this.db,scope,context,actor);
   const committed=await this.replay(this.db,actor,scope,key,fingerprint);
   if(committed){
    await this.actor(this.db,scope,context,actor);
    return committed;
   }
   throw rule("STATION_TRANSITION_NOT_COMMITTED");
  }
  return {id,scope:{...scope},phase,stateVersion:receipt.stateVersion,configId:receipt.configId,configVersion:receipt.configVersion,occurredAt:now,checks:receipt.checks};
 }
}
