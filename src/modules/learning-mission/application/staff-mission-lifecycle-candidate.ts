import type {RequestContext} from '../../../app/request-context';
import {createCanonicalId,parseCanonicalId,type CanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {participationAudit,receipt,replay} from '../../participation/application/participation-support';
import {planStaffMissionTransition,StaffMissionAssignmentError,type StaffMissionAction,type StaffMissionLifecycleSnapshot} from '../domain/staff-mission-assignment';

const scope='learning.staff_mission.lifecycle.candidate';
const fail=(code:string):never=>{throw new StaffMissionAssignmentError(code);};
type ActorId=CanonicalId<'access_user'>;
type CenterId=CanonicalId<'center'>;
type AssignmentId=CanonicalId<'staff_mission_assignment'>;
interface Target {assignmentId:AssignmentId;centerId:CenterId;staffMemberId:string;personId:string}
interface Row {id:string;center_id:string;staff_member_id:string;person_id:string;mission_version:number;status:StaffMissionLifecycleSnapshot['status'];version:number}
interface EventRow {id:string;assignment_id:string;version:number;action:StaffMissionAction;source:'TOS'|'BO';status_before:string;status_after:string;actor_user_id:string;reason:string|null;occurred_at:string}
/** Internal rehearsal only. Implementations must resolve real permissions, actor identity
 * and exact start evidence, and return transaction-failing assertions of those observations.
 * Do not expose completion until the canonical qualification/PLS effects are composed atomically. */
export interface StaffMissionLifecycleAdmission {
  authorize(actor:ActorId,target:Target,action:StaffMissionAction):Promise<{actorStaffMemberId:string|null}>;
  proveTransition(actor:ActorId,target:Target,action:StaffMissionAction):Promise<{
    startState:StaffMissionLifecycleSnapshot['startState'];assertions:readonly D1PreparedStatement[];
    /** Explicit server-owned definition-version policy; assertions must cover it. */
    qualification?:{kind:'NONE'}|{kind:'GRANT';code:string};
  }>;
}
const hash=async(parts:readonly string[])=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
 new TextEncoder().encode(JSON.stringify(parts)))),b=>b.toString(16).padStart(2,'0')).join('');
export class StaffMissionLifecycleCandidate {
 constructor(private readonly db:D1Database,private readonly admission:StaffMissionLifecycleAdmission,
   private readonly clock:()=>Date=()=>new Date()){}
 private async state(centerId:CenterId,assignmentId:AssignmentId){
   const row=await this.db.prepare('SELECT * FROM staff_mission_assignment_candidate_state WHERE id=? AND center_id=?')
     .bind(assignmentId,centerId).first<Row>();
   if(!row)return fail('STAFF_MISSION_NOT_FOUND');
   return row;
 }
 private async require(actor:ActorId,target:Target,action:StaffMissionAction){
   const proof=await this.admission.authorize(actor,target,action);
   if(action==='CANCEL' ? proof.actorStaffMemberId!==target.staffMemberId : proof.actorStaffMemberId===target.staffMemberId)
     return fail('STAFF_MISSION_ACTOR_DENIED');
 }
 private async readEvent(id:string,actor:ActorId,target:Target,action:StaffMissionAction){
   const row=await this.db.prepare('SELECT * FROM staff_mission_assignment_candidate_events WHERE id=? AND assignment_id=? AND actor_user_id=? AND action=?')
     .bind(id,target.assignmentId,actor,action).first<EventRow>();
   if(!row)return fail('STAFF_MISSION_RECEIPT_SCOPE_MISMATCH');
   return {id:row.id,assignmentId:row.assignment_id,version:row.version,action:row.action,
     source:row.source,statusBefore:row.status_before,statusAfter:row.status_after,reason:row.reason,occurredAt:row.occurred_at};
 }
 async execute(ctx:RequestContext,input:{centerId:string;assignmentId:string;action:StaffMissionAction;source:'TOS'|'BO';expectedVersion:number;reason?:string|null;idempotencyKey:string}){
   if(ctx.actor?.actorType!=='user'||ctx.actor.support)return fail('STAFF_MISSION_DIRECT_ACTOR_REQUIRED');
   if(!['CANCEL','COMPLETE','REOPEN'].includes(input.action))return fail('STAFF_MISSION_ACTION_INVALID');
   if(input.source!==(input.action==='CANCEL'?'TOS':'BO'))return fail('STAFF_MISSION_SOURCE_DENIED');
   if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)return fail('STAFF_MISSION_VERSION_CONFLICT');
   if(!/^[A-Za-z0-9._:-]{8,160}$/.test(input.idempotencyKey))return fail('STAFF_MISSION_KEY_INVALID');
   const actor=parseCanonicalId<'access_user'>(ctx.actor.actorId),centerId=parseCanonicalId<'center'>(input.centerId),
     assignmentId=parseCanonicalId<'staff_mission_assignment'>(input.assignmentId);
   const state=await this.state(centerId,assignmentId);
   const target={assignmentId,centerId,staffMemberId:state.staff_member_id,personId:state.person_id};
   await this.require(actor,target,input.action);
   const command={idempotencyKeyHash:await hash([scope,actor,input.idempotencyKey]),
     requestFingerprint:await hash([scope,actor,centerId,assignmentId,input.action,input.source,String(input.expectedVersion),JSON.stringify(input.reason??null)])};
   const existing=async()=>{
     const prior=await replay<{id:string}>(this.db,scope,command);
     return prior?this.readEvent(prior.id,actor,target,input.action):null;
   };
   const prior=await existing();if(prior)return prior;
   const proof=await this.admission.proveTransition(actor,target,input.action);
   if(!proof.assertions.length)return fail('STAFF_MISSION_PROOF_MISMATCH');
   const plan=planStaffMissionTransition({status:state.status,version:state.version,startState:proof.startState},input);
   const id=createCanonicalId<'staff_mission_event'>(),at=this.clock().toISOString();
   const insert=this.db.prepare(`INSERT INTO staff_mission_assignment_candidate_events
     (id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason)
     VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(id,assignmentId,plan.nextVersion,plan.action,plan.source,plan.statusBefore,plan.statusAfter,actor,at,plan.reason);
   const effects:D1PreparedStatement[]=[];
   if(plan.action==='COMPLETE'){
     const policy=proof.qualification;
     if(!policy||(policy.kind!=='NONE'&&policy.kind!=='GRANT'))
       return fail('STAFF_MISSION_QUALIFICATION_POLICY_REQUIRED');
     if(policy.kind==='GRANT'){
       if(typeof policy.code!=='string'||policy.code.trim()!==policy.code||policy.code.length<1||policy.code.length>120)
         return fail('STAFF_MISSION_QUALIFICATION_POLICY_INVALID');
       effects.push(this.db.prepare(`INSERT INTO staff_mission_qualification_candidates
         (id,completion_event_id,assignment_id,staff_member_id,person_id,mission_version,qualification_code,granted_by_user_id,granted_at)
         VALUES(?,?,?,?,?,?,?,?,?)`).bind(createCanonicalId<'staff_mission_qualification'>(),id,assignmentId,
           target.staffMemberId,target.personId,state.mission_version,policy.code,actor,at));
     }
   }
   const audit=new AuditRepository(this.db).prepareAppend(participationAudit(ctx,'learning.staff_mission_'+plan.action.toLowerCase(),
     'staff_mission_assignment',assignmentId,{eventId:id,centerId,staffMemberId:target.staffMemberId,version:plan.nextVersion,reason:plan.reason},at));
   try{
     await new D1AtomicWriter(this.db).commit([...proof.assertions,insert,...effects,audit,receipt(this.db,scope,command,id,{id},at)]);
   }catch(error){
     await this.require(actor,target,input.action);
     const recovered=await existing();if(recovered)return recovered;
     throw error;
   }
   return this.readEvent(id,actor,target,input.action);
 }
}
