import type {RequestContext} from '../../../app/request-context';
import {createCanonicalId,parseCanonicalId,type CanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {participationAudit,receipt,replay} from '../../participation/application/participation-support';
import {planStaffMissionRegistration,StaffMissionAssignmentError,type StaffMissionRegistrationFacts} from '../domain/staff-mission-assignment';

const scope='learning.staff_mission.register.candidate';
const fail=(code:string):never=>{throw new StaffMissionAssignmentError(code);};
type ActorId=CanonicalId<'access_user'>;
type CenterId=CanonicalId<'center'>;
type MissionId=CanonicalId<'learning_mission'>;
type StaffId=CanonicalId<'staff_member'>;
type PersonId=CanonicalId<'person'>;
type AssignmentId=CanonicalId<'staff_mission_assignment'>;
interface SelfScope {staffMemberId:StaffId;personId:PersonId}
interface RegistrationProof {
  facts:StaffMissionRegistrationFacts;
  definition:{version:number;code:string;name:string;plsValue:number};
  /** Source-owned, transaction-failing assertions of exact observed ACL, employment,
   * Center, identity and prerequisite facts. Not client SQL or a read-only boolean. */
  assertions:readonly D1PreparedStatement[];
}
/** Unmounted M2-C rehearsal port. A real server implementation and coverage of
 * every eligibility observation are required before the service can be exposed. */
export interface StaffMissionRegistrationAdmission {
  authorizeSelf(actor:ActorId,center:CenterId):Promise<SelfScope>;
  proveNew(actor:ActorId,center:CenterId,mission:MissionId,self:SelfScope):Promise<RegistrationProof>;
}
interface Row {id:string;center_id:string;staff_member_id:string;person_id:string;mission_id:string;
 mission_version:number;mission_code_snapshot:string;mission_name_snapshot:string;pls_value_snapshot:number;assigned_by_user_id:string;assigned_at:string}
const hash=async(value:readonly string[])=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
 new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,'0')).join('');

export class StaffMissionRegistrationCandidate {
  constructor(private readonly db:D1Database,private readonly admission:StaffMissionRegistrationAdmission,
    private readonly clock:()=>Date=()=>new Date()){}
  private async read(id:AssignmentId,actor:ActorId,center:CenterId,mission:MissionId,self:SelfScope){
    const row=await this.db.prepare(`SELECT * FROM staff_mission_assignment_candidates
      WHERE id=? AND center_id=? AND mission_id=? AND staff_member_id=? AND person_id=? AND assigned_by_user_id=?`)
      .bind(id,center,mission,self.staffMemberId,self.personId,actor).first<Row>();
    if(!row)return fail('STAFF_MISSION_RECEIPT_SCOPE_MISMATCH');
    return {id:row.id,centerId:row.center_id,missionId:row.mission_id,staffMemberId:row.staff_member_id,
      personId:row.person_id,missionVersion:row.mission_version,plsValueSnapshot:row.pls_value_snapshot,assignedAt:row.assigned_at,
      missionCode:row.mission_code_snapshot,missionName:row.mission_name_snapshot};
  }
  async register(ctx:RequestContext,input:{centerId:string;missionId:string;idempotencyKey:string}){
    if(ctx.actor?.actorType!=='user'||ctx.actor.support)return fail('STAFF_MISSION_DIRECT_ACTOR_REQUIRED');
    const actor=parseCanonicalId<'access_user'>(ctx.actor.actorId);
    const center=parseCanonicalId<'center'>(input.centerId),mission=parseCanonicalId<'learning_mission'>(input.missionId);
    if(!/^[A-Za-z0-9._:-]{8,160}$/.test(input.idempotencyKey))return fail('STAFF_MISSION_KEY_INVALID');
    const self=await this.admission.authorizeSelf(actor,center);
    parseCanonicalId<'staff_member'>(self.staffMemberId);parseCanonicalId<'person'>(self.personId);
    const command={idempotencyKeyHash:await hash([scope,actor,input.idempotencyKey]),
      requestFingerprint:await hash([scope,actor,center,mission,self.staffMemberId,self.personId])};
    const existing=async()=>{
      const prior=await replay<{id:string}>(this.db,scope,command);
      if(!prior)return null;
      return this.read(parseCanonicalId<'staff_mission_assignment'>(prior.id),actor,center,mission,self);
    };
    const prior=await existing();if(prior)return prior;
    const proof=await this.admission.proveNew(actor,center,mission,self);
    const plan=planStaffMissionRegistration(proof.facts);
    if(plan.subject.staffMemberId!==self.staffMemberId||plan.subject.personId!==self.personId||
      plan.centerId!==center||plan.missionId!==mission||!proof.assertions.length)
      return fail('STAFF_MISSION_PROOF_MISMATCH');
    const def=proof.definition;
    if(!Number.isSafeInteger(def.version)||def.version<1||!def.code.trim()||!def.name.trim()||
      !Number.isSafeInteger(def.plsValue)||def.plsValue<0)
      return fail('STAFF_MISSION_DEFINITION_INVALID');
    const id=createCanonicalId<'staff_mission_assignment'>(),at=this.clock().toISOString();
    const insert=this.db.prepare(`INSERT INTO staff_mission_assignment_candidates
      (id,center_id,staff_member_id,person_id,mission_id,mission_version,mission_code_snapshot,mission_name_snapshot,pls_value_snapshot,assigned_at,assigned_by_user_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(id,center,self.staffMemberId,self.personId,mission,def.version,def.code,def.name,def.plsValue,at,actor);
    const audit=new AuditRepository(this.db).prepareAppend(participationAudit(ctx,'learning.staff_mission_registered',
      'staff_mission_assignment',id,{centerId:center,missionId:mission,missionVersion:def.version,plsValueSnapshot:def.plsValue,staffMemberId:self.staffMemberId},at));
    try{
      await new D1AtomicWriter(this.db).commit([...proof.assertions,insert,audit,receipt(this.db,scope,command,id,{id},at)]);
    }catch(error){
      // Reauthorize after a raced/uncertain write before accepting any replay.
      const current=await this.admission.authorizeSelf(actor,center);
      if(current.staffMemberId!==self.staffMemberId||current.personId!==self.personId)return fail('STAFF_MISSION_SCOPE_CHANGED');
      const recovered=await existing();if(recovered)return recovered;
      throw error;
    }
    return this.read(id,actor,center,mission,self);
  }
}
