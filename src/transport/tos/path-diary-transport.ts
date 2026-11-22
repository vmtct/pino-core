/** PAP-724 V18b staff Diary endpoints. Caller already resolves a verified TOS principal.
 * Routes use the canonical Core PathDiaryService only: no Session/Attendance/fee writes.
 */
import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {PathDiaryService} from '../../modules/learning-mission/application/path-diary-service';
import {PathDiaryMissionLinkService} from '../../modules/learning-mission/application/path-diary-mission-link-service';
import {PathDiaryEvidenceService} from '../../modules/learning-mission/application/path-diary-evidence-service';
import {PathDiaryPrivateEvidenceReader} from '../../modules/learning-mission/application/path-diary-private-evidence-reader';
import {TosPathDiaryAuthority} from '../../modules/learning-mission/application/tos-path-diary-authority';
import {PathDiaryError,type MissionCompletion} from '../../modules/learning-mission/domain/path-diary';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import {commandReplayEvidence} from '../command-replay-evidence';
import type {TosLearningRequest} from './tos-transport';

type Answer={status:number;body:{data:unknown}};
type Service=Pick<PathDiaryService,'get'|'register'|'findRegisterReceipt'|'resolveByOccurrence'|'saveDraft'|'append'|'close'>;
type LinkService=Pick<PathDiaryMissionLinkService,'list'|'link'>;
function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function object(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))return invalid('Diary request body must be an object');
 return value as Record<string,unknown>;
}
function required(value:unknown,name:string):string{
 if(typeof value!=='string'||!value.trim())return invalid('Missing '+name);
 return value.trim();
}
function linkId<TKind extends string>(value:unknown,name:string){
 const raw=required(value,name);
 try{return parseCanonicalId<TKind>(raw);}catch{return invalid('Invalid '+name);}
}
function opt(value:unknown,name:string):string|null{
 return value==null?null:required(value,name);
}
function version(value:unknown):number {
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<1)return invalid('Invalid expectedVersion');
 return value;
}
function interest(value:unknown):number {
 if(typeof value!=='number'||!Number.isInteger(value)||value<1||value>4)return invalid('Interest must be 1 to 4');
 return value;
}
function outcomes(value:unknown):Record<string,MissionCompletion>{
 const v=object(value),pairs=Object.entries(v);
 if(pairs.length>100)return invalid('Too many Mission outcomes');
 for(const [id,complete] of pairs) {
  parseCanonicalId<'learning_path_diary_mission'>(id);
  if(complete!==null&&typeof complete!=='boolean')return invalid('Mission completion must be true, false or null');
 }
 return v as Record<string,MissionCompletion>;
}
function movedMissionWriter():never {
 throw new DomainError({code:ErrorCode.Conflict,
  message:'DIARY_MISSION_RESULT_WRITER_MOVED_TO_INDEPENDENT_CORE',
  category:'conflict',httpStatus:409});
}
function knownError(error:PathDiaryError):never {
 const code=error.code;
 const forbidden=/ACTOR_REQUIRED|USER_ACTOR_REQUIRED|TOS_ACTOR_REQUIRED/.test(code);
 const missing=/NOT_FOUND|COMMIT_MISSING|MISSION_NOT_ACTIVE/.test(code);
 const unavailable=/PRIVATE_MEDIA_UNAVAILABLE/.test(code);
 const conflict=/CONFLICT|DUPLICATE|UNMET|NOT_ELIGIBLE|NOT_PROJECTED|NOT_IN_ROSTER|SAVE_ALL|NOT_SAVED|PRIVATE_EVIDENCE_REQUIRED|EVIDENCE_UNAVAILABLE|EVIDENCE_R2_UNCONFIRMED|EVIDENCE_R2_WRITE_REJECTED|CLOSED|ALREADY_SUBMITTED|VERSION|WRONG_PATH|SCOPE_MISMATCH|SNAPSHOT_STALE/.test(code);
 throw new DomainError({
  code:forbidden?ErrorCode.AccessPermissionDenied:missing?ErrorCode.NotFound:unavailable?ErrorCode.Internal:conflict?ErrorCode.Conflict:ErrorCode.InvalidInput,
  message:code,
  category:forbidden?'forbidden':missing?'not_found':unavailable?'infrastructure':conflict?'conflict':'validation',
  httpStatus:forbidden?403:missing?404:unavailable?503:conflict?409:400,
  cause:error,
 });
}
export async function dispatchTosPathDiaryTransport(
 env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:TosLearningRequest,
 testService?:Service,
 testEvidenceService?:Pick<PathDiaryEvidenceService,'upload'>,
 testEvidenceReader?:Pick<PathDiaryPrivateEvidenceReader,'list'|'read'>,
 testMissionLinkService?:LinkService,
):Promise<Answer|null> {
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const path=url.pathname.replace(/^\/+|\/+$/g,'');
 const isIndex=path==='learning/path-diaries';
 const isRegisterReceipt=path==='learning/path-diaries/register-receipt';
 const isResolve=path==='learning/path-diaries/resolve';
 const match=/^learning\/path-diaries\/([0-9a-f-]{36})(?:\/(draft|missions|mission-links|close|evidence)(?:\/([0-9a-f-]{36}))?)?$/.exec(path);
 if(!isIndex&&!isRegisterReceipt&&!isResolve&&!match)return null;
 const method=request.method.toUpperCase();
 if(!((isIndex&&(method==='POST'||method==='GET'))||(isRegisterReceipt&&method==='POST')||(isResolve&&method==='GET')||(match&&method==='GET'&&(!match[2]||match[2]==='evidence'||match[2]==='mission-links'))||
   (match&&method==='POST'&&match[2]&&!match[3])))
  throw new DomainError({code:ErrorCode.MethodNotAllowed,message:'Unsupported Diary method',category:'validation',httpStatus:405});
 // PAP-1341: Team BFF forwards query params in request.body, whereas direct Core
 // clients can still send them in request.path. Never accept contradictory scopes.
 const body=method==='POST'||request.body!==undefined?object(request.body):{};
 const queryCenterId=url.searchParams.get('centerId');
 if(method==='GET'&&queryCenterId!==null&&body.centerId!==undefined&&body.centerId!==queryCenterId)
  invalid('Conflicting centerId');
 const centerId=parseCanonicalId<'center'>(required(method==='GET'?queryCenterId??body.centerId:body.centerId,'centerId'));
 const authority=new TosPathDiaryAuthority(env.DB,access,principal,undefined,undefined,env.MEMBER_MEDIA??null,env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
 const svc=testService??new PathDiaryService(env.DB,authority);
 try {
  if(isRegisterReceipt){
   if(body.mission!==undefined)movedMissionWriter();
   const proof=await commandReplayEvidence({method:'POST',path:'learning/path-diaries',
    idempotencyKey:request.idempotencyKey,body});
   const input={
    ...proof,centerId,
    runningClassId:parseCanonicalId<'running_class'>(required(body.runningClassId,'runningClassId')),
    studentId:parseCanonicalId<'student_profile'>(required(body.studentId,'studentId')),
    pathKey:parseCanonicalId<'path_program'>(required(body.pathKey,'pathKey')),
    teachingContextKey:required(body.teachingContextKey,'teachingContextKey'),
   };
   const data=await svc.findRegisterReceipt(ctx,input);
   if(!data)throw new PathDiaryError('DIARY_REGISTER_RECEIPT_NOT_FOUND');
   return {status:200,body:{data}};
  }
  if(isResolve&&method==='GET'){
   const read=(name:string)=>{
    const query=url.searchParams.get(name);
    if(query!==null&&body[name]!==undefined&&body[name]!==query)invalid('Conflicting '+name);
    return query??body[name];
   };
   const runningClassId=linkId<'running_class'>(read('runningClassId'),'runningClassId');
   const studentId=linkId<'student_profile'>(read('studentId'),'studentId');
   const pathKey=linkId<'path_program'>(read('pathKey'),'pathKey');
   const localDate=required(read('localDate'),'localDate');
   if(!/^\d{4}-\d{2}-\d{2}$/.test(localDate)||!Number.isFinite(Date.parse(localDate+'T00:00:00Z'))||
    new Date(localDate+'T00:00:00Z').toISOString().slice(0,10)!==localDate)invalid('Invalid localDate');
   const teachingContextKey=runningClassId+':'+localDate;
   const data=await svc.resolveByOccurrence(ctx,{centerId,runningClassId,studentId,pathKey,teachingContextKey});
   return {status:200,body:{data}};
  }
  if(isIndex&&method==='GET'){
   const read=(name:string)=>{
    const query=url.searchParams.get(name);
    if(query!==null&&body[name]!==undefined&&body[name]!==query)invalid('Conflicting '+name);
    return query??body[name];
   };
   const runningClassId=linkId<'running_class'>(read('runningClassId'),'runningClassId');
   const pathKey=linkId<'path_program'>(read('pathKey'),'pathKey');
   const localDate=required(read('localDate'),'localDate');
   const teachingContextKey=runningClassId+':'+localDate;
   const occurrence=await authority.authorizeOccurrence(ctx,'READ',{centerId,runningClassId,pathKey,teachingContextKey});
   const roster=new Set<string>(occurrence.roster.map(student=>student.studentProfileId));
   const rows=await env.DB.prepare(
    'SELECT id, student_id FROM learning_path_diaries WHERE center_id=? AND teaching_context_key=? AND running_class_id=? AND path_key=? ORDER BY registered_at DESC,id DESC'
   ).bind(centerId,teachingContextKey,runningClassId,pathKey).all<{id:string;student_id:string}>();
   const diaries=[];
   for(const row of rows.results){
    if(!roster.has(row.student_id))continue;
    const diary=await svc.get(ctx,row.id,centerId);
    if(diary)diaries.push(diary);
   }
   return {status:200,body:{data:{centerId,localDate,teachingContextKey,diaries}}};
  }
  if(isIndex){
   if(body.mission!==undefined)movedMissionWriter();
   const runningClassId=parseCanonicalId<'running_class'>(required(body.runningClassId,'runningClassId'));
   const studentId=parseCanonicalId<'student_profile'>(required(body.studentId,'studentId'));
   const pathKey=parseCanonicalId<'path_program'>(required(body.pathKey,'pathKey'));
   const data=await svc.register(ctx,{
    ...await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body}),
    centerId,runningClassId,studentId,pathKey,
    teachingContextKey:required(body.teachingContextKey,'teachingContextKey'),
   });
   return {status:201,body:{data}};
  }
  const diaryId=parseCanonicalId<'learning_path_diary'>(match![1]!);
  if(method==='GET'&&match![2]==='evidence'){
   const media=testEvidenceReader??new PathDiaryPrivateEvidenceReader(env.DB,
    new TosPathDiaryAuthority(env.DB,access,principal),env.MEMBER_MEDIA??null,env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
   const data=match![3]?await media.read(ctx,diaryId,centerId,parseCanonicalId<'learning_path_diary_evidence'>(match![3])):
    await media.list(ctx,diaryId,centerId);
   return {status:200,body:{data}};
  }
  if(method==='GET'&&match![2]==='mission-links'){
   const links=testMissionLinkService??new PathDiaryMissionLinkService(env.DB,new TosPathDiaryAuthority(env.DB,access,principal));
   const data=await links.list(ctx,diaryId,centerId);
   return {status:200,body:{data}};
  }
  if(method==='GET'){
   const data=await svc.get(ctx,diaryId,centerId);
   if(!data)throw new PathDiaryError('DIARY_NOT_FOUND');
   return {status:200,body:{data}};
  }
  const proof=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
  if(match![2]==='evidence'){
   const media=testEvidenceService??new PathDiaryEvidenceService(env.DB,new TosPathDiaryAuthority(env.DB,access,principal),
    env.MEMBER_MEDIA??null,env.MEMBER_MEDIA_BUCKET_IDENTITY??null);
   const mimeType=required(body.mimeType,'mimeType');
   if(mimeType!=='image/jpeg'&&mimeType!=='image/png'&&mimeType!=='image/webp')invalid('Unsupported Diary evidence image type');
   const data=await media.upload(ctx,diaryId,centerId,{...proof,mimeType,base64:required(body.base64,'base64')});
   return {status:201,body:{data}};
  }
  if(match![2]==='mission-links'){
   const links=testMissionLinkService??new PathDiaryMissionLinkService(env.DB,new TosPathDiaryAuthority(env.DB,access,principal));
   const missionId=linkId<'learning_mission'>(body.missionId,'missionId');
   const assignmentId=linkId<'student_mission_assignment'>(body.assignmentId,'assignmentId');
   const data=await links.link(ctx,diaryId,centerId,{missionId,assignmentId,idempotencyKeyHash:proof.idempotencyKeyHash});
   return {status:201,body:{data}};
  }
  const expectedVersion=version(body.expectedVersion);
  if(match![2]==='draft'){
   const requestedOutcomes=outcomes(body.outcomes??{});
   if(Object.keys(requestedOutcomes).length)movedMissionWriter();
   const data=await svc.saveDraft(ctx,diaryId,centerId,{...proof,expectedVersion,
    outcomes:{},
    ...(Object.prototype.hasOwnProperty.call(body,'interest')?{interest:body.interest===null?null:interest(body.interest)}:{}),
    ...(Object.prototype.hasOwnProperty.call(body,'notes')?{notes:opt(body.notes,'notes')}:{}),
    ...(Object.prototype.hasOwnProperty.call(body,'difficulty')?{difficulty:opt(body.difficulty,'difficulty')}:{}),
   });
   return {status:200,body:{data}};
  }
  // Historical Diary-owned Mission outcome endpoint is fail-closed; result writer is PAP-1188.
  if(match![2]==='missions')movedMissionWriter();
  const data=await svc.close(ctx,diaryId,centerId,{...proof,expectedVersion,
   interest:interest(body.interest),notes:required(body.notes,'notes'),
   ...(Object.prototype.hasOwnProperty.call(body,'difficulty')?{difficulty:opt(body.difficulty,'difficulty')}:{})});
  return {status:200,body:{data}};
 }catch(error) {
  if(error instanceof PathDiaryError)return knownError(error);
  throw error;
 }
}
