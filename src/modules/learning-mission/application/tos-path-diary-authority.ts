/** PAP-724 V18b: canonical TOS authorization and Mission selection projection.
 * Never use client-supplied Path, staff, learner roster, or Mission snapshots as authority.
 * No Session materialization or Attendance/Subscription side effects.
 */
import type {RequestContext} from '../../../app/request-context';
import type {AccessService} from '../../access-control/application/access-service';
import type {AccessPrincipal} from '../../access-control/domain/types';
import {WorkforceStaffMemberAccessProofProvider,type StaffMemberAccessProofProvider} from '../../workforce/application/staff-member-access-proof-provider';
import {SessionFreeClassroomTodayService} from '../../participation/application/session-free-classroom-today-service';
import {parseCanonicalId} from '../../../platform/ids/canonical-id';
import {PathDiaryError,type NewPathDiary} from '../domain/path-diary';
import type {DiaryAccess,DiaryScope} from './path-diary-service';
import {countVerifiedPrivateDiaryEvidence} from './private-diary-evidence';

interface ClassRow {id:string;center_id:string;path_program_id:string;status:string}
interface MissionRow {
 id:string;code:string;name:string;status:string;path_program_id:string|null;
 path_key_snapshot:string|null;prerequisite_mission_id:string|null;prerequisite_code_snapshot:string|null;
}
type ClassroomProjector=Pick<SessionFreeClassroomTodayService,'projectDay'>;
export class TosPathDiaryAuthority implements DiaryAccess {
 constructor(private readonly db:D1Database,private readonly access:AccessService,private readonly principal:AccessPrincipal,
  private readonly projector:ClassroomProjector=new SessionFreeClassroomTodayService(db),
  private readonly clock:()=>Date=()=>new Date(),
  private readonly evidenceBucket:Pick<R2Bucket,'head'>|null=null,
  private readonly evidenceBucketIdentity:string|null=null,
  private readonly staffProofProvider:StaffMemberAccessProofProvider=new WorkforceStaffMemberAccessProofProvider(db)){}
 async authorize(ctx:RequestContext,verb:'READ'|'WRITE',scope:DiaryScope):Promise<void> {
  const occurrence=await this.authorizeOccurrence(ctx,verb,scope);
  if(!occurrence.roster.some(student=>student.studentProfileId===scope.studentId))
   throw new PathDiaryError('DIARY_STUDENT_NOT_IN_ROSTER');
 }
 async authorizeOccurrence(ctx:RequestContext,verb:'READ'|'WRITE',scope:Omit<DiaryScope,'studentId'>){
  if(ctx.actor?.actorType!=='user'||ctx.actor.actorId!==this.principal.userId||!this.principal.staffMemberId)
   throw new PathDiaryError('DIARY_TOS_ACTOR_REQUIRED');
  const classId=scope.runningClassId;
  if(!classId||!/^([0-9a-f-]{36})$/.test(classId))throw new PathDiaryError('DIARY_CLASS_REQUIRED');
  const match=/^([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/.exec(scope.teachingContextKey);
  if(!match||match[1]!==classId||!Number.isFinite(Date.parse(match[2]!+'T00:00:00Z'))||
   new Date(match[2]+'T00:00:00Z').toISOString().slice(0,10)!==match[2])
   throw new PathDiaryError('DIARY_OCCURRENCE_INVALID');
  const row=await this.db.prepare('SELECT id,center_id,path_program_id,status FROM running_classes WHERE id=? AND center_id=?')
   .bind(classId,scope.centerId).first<ClassRow>();
  if(!row||row.status!=='ACTIVE'||row.path_program_id!==scope.pathKey)
   throw new PathDiaryError('DIARY_CONTEXT_SCOPE_MISMATCH');
  const centerId=parseCanonicalId<'center'>(row.center_id),pathId=parseCanonicalId<'path_program'>(row.path_program_id);
  const runningClassId=parseCanonicalId<'running_class'>(row.id);
  // A verified StaffMember proof must accompany this nested surface check.
  // The outer TOS transport's entry authorization does not replace the per-Diary guard.
  const staffProof=await this.staffProofProvider.getProof(this.principal.staffMemberId);
  if(!staffProof||!staffProof.active||staffProof.staffMemberId!==this.principal.staffMemberId)
   throw new PathDiaryError('DIARY_TOS_ACTOR_REQUIRED');
  await this.access.authorizeSurface(this.principal,'TOS',{targetStaffMemberId:this.principal.staffMemberId},staffProof);
  await this.access.authorize(this.principal,verb==='WRITE'?'session.evidence.submit':'session.roster.view',
   {centerId,pathId,runningClassId});
  const day=await this.projector.projectDay({
   centerId,localDate:match[2],asOfEffectiveInstant:this.clock().toISOString(),
  });
  const occurrence=day.occurrences.find(item=>item.runningClassId===classId&&item.teachingContextKey===scope.teachingContextKey);
  if(!occurrence)throw new PathDiaryError('DIARY_OCCURRENCE_NOT_PROJECTED');
  return occurrence;
 }
 async resolveMission(ctx:RequestContext,scope:DiaryScope,requested:NonNullable<NewPathDiary['mission']>):Promise<NonNullable<NewPathDiary['mission']>>{
  await this.authorize(ctx,'WRITE',scope);
  if(!requested.missionId)throw new PathDiaryError('DIARY_MISSION_CATALOG_ID_REQUIRED');
  const row=await this.db.prepare("SELECT id,code,name,status,path_program_id,path_key_snapshot,prerequisite_mission_id,prerequisite_code_snapshot FROM learning_missions WHERE id=? AND (category IS NULL OR category='PINO Afterschool')")
   .bind(requested.missionId).first<MissionRow>();
  if(!row||row.status!=='ACTIVE')throw new PathDiaryError('DIARY_MISSION_NOT_ACTIVE');
  if(row.path_program_id!==scope.pathKey && row.path_key_snapshot!==scope.pathKey)
   throw new PathDiaryError('DIARY_MISSION_WRONG_PATH');
  if(row.code!==requested.code.trim().toUpperCase()||row.name!==requested.name.trim())
   throw new PathDiaryError('DIARY_MISSION_SNAPSHOT_STALE');
  if(row.prerequisite_mission_id||row.prerequisite_code_snapshot) {
   const prior=await this.db.prepare(
    "SELECT 1 present FROM learning_path_diary_missions m JOIN learning_path_diaries d ON d.id=m.diary_id "+
    "WHERE d.student_id=? AND d.path_key=? AND m.completed=1 AND m.outcome_saved_at IS NOT NULL "+
    "AND (m.mission_id=? OR m.mission_code_snapshot=?) LIMIT 1"
   ).bind(scope.studentId,scope.pathKey,row.prerequisite_mission_id,row.prerequisite_code_snapshot).first<{present:number}>();
   if(!prior)throw new PathDiaryError('DIARY_MISSION_PREREQUISITE_UNMET');
  }
  return {id:requested.id,missionId:row.id,code:row.code,name:row.name};
 }
 prepareNewMissionGuard(scope:DiaryScope,mission:NonNullable<NewPathDiary['mission']>):D1PreparedStatement {
  return this.db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM learning_missions WHERE id=? AND status='ACTIVE' AND (path_program_id=? OR path_key_snapshot=?) AND code=? AND name=? AND (category IS NULL OR category='PINO Afterschool')) THEN 1 ELSE json_extract('!','$') END")
   .bind(mission.missionId,scope.pathKey,scope.pathKey,mission.code,mission.name);
 }
 async countConfirmedEvidence(ctx:RequestContext,diaryId:string,scope:DiaryScope):Promise<number> {
  await this.authorize(ctx,'WRITE',scope);
  return countVerifiedPrivateDiaryEvidence(this.db,this.evidenceBucket,this.evidenceBucketIdentity,diaryId,scope.centerId);
 }
}
