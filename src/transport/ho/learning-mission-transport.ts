import {appendDraft,type LessonDraft} from '../../modules/learning-mission/application/lesson-draft';
import {publishLesson,lessonRegistry,PublicationConflict,InvalidLesson} from '../../modules/learning-mission/application/lesson-registry';
import type {FounderActorContext,RequestContext} from '../../app/request-context';
import {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {MissionCatalogService} from '../../modules/learning-mission/application/mission-catalog-service';
import {TagAssociationError,TagAssociationKernel} from '../../modules/global-tags/application/tag-association-kernel';
import {centralTagWriterInstalled} from '../../modules/global-tags/application/association-cutover';
import {missionTagAssociationAdapter} from '../../modules/learning-mission/application/mission-tag-association-adapter';
import {projectMissionTags} from '../../modules/learning-mission/application/mission-tag-projection';
import {MissionHistoryReader,parseMissionHistoryQuery} from '../../platform/audit/mission-history-reader';
import {MissionDefinitionError,type MissionDefinitionInput} from '../../modules/learning-mission/domain/mission-definition';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {isCanonicalId,parseCanonicalId} from '../../platform/ids/canonical-id';
import {commandReplayEvidence} from '../command-replay-evidence';
import type {FounderRequest} from '../founder/founder-transport';

interface Result{status:number;body:{data:unknown}}
/** PAP-1206: private FounderControlPlane dispatcher; never exposed through BO or public HTTP. */
export async function dispatchFounderMission(env:Env,request:FounderRequest,actor:FounderActorContext,context:RequestContext):Promise<Result|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const path=url.pathname.replace(/^\/+|\/+$/g,'');
 if(path!=='learning/missions/lesson-drafts'&&path!=='learning/missions'&&!/^learning\/missions\/[0-9a-f-]{36}(?:\/(?:history|tags|lesson-publication))?$/.test(path))return null;
 // Recheck the live protected role even when called below the RPC boundary.
 if(actor.actorType!=='founder'||!isCanonicalId(actor.subject)||context.actor?.actorType!=='founder'||context.actor.subject!==actor.subject)deny();
 const at=new Date().toISOString();
 const founder=await env.DB.prepare(`SELECT u.staff_member_id FROM access_users u
   JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id
   WHERE u.id=? AND u.status='active' AND a.status='active' AND r.status='active'
   AND r.role_key='founder' AND r.role_type='system' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
   AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1`)
   .bind(actor.subject,at,at).first<{staff_member_id:string|null}>();
 if(!founder)deny();
 const principal:AccessPrincipal={userId:parseCanonicalId<'access_user'>(actor.subject),
   staffMemberId:founder.staff_member_id?parseCanonicalId<'staff_member'>(founder.staff_member_id):null,
   externalProvider:'support',externalSubject:actor.subject,email:actor.email??''};
 const access=new AccessService(env.DB);
 const actorContext:RequestContext={...context,actor:{actorType:'user',actorId:principal.userId,subject:actor.subject,...(actor.email?{email:actor.email}:{})}};
 const method=request.method.toUpperCase();
 const key=request.idempotencyKey?.trim();
 const service=new MissionCatalogService(env.DB,{authorize:async(permission,actor)=>{
   if(actor!==principal.userId)throw new MissionDefinitionError('MISSION_ACTOR_MISMATCH');
   await access.authorize(principal,permission==='MANAGE'?'learning.mission.manage':'catalog.learning.view',{});
 }});
 const body=typeof request.body==='object'&&request.body&&!Array.isArray(request.body)?request.body as Record<string,unknown>:{};
 const segment=path==='learning/missions'||path==='learning/missions/lesson-drafts'?null:path.split('/')[2]!;
 const history=path.endsWith('/history');
 const tags=path.endsWith('/tags');
 if(segment&&!isCanonicalId(segment))throw new DomainError({code:ErrorCode.InvalidInput,message:'MISSION_ID_INVALID',category:'validation',httpStatus:400});
 const detail=segment?parseCanonicalId<'learning_mission'>(segment):null;
 try{
  if(path==='learning/missions/lesson-drafts'){
   if(env.APP_ENV!=='staging'||context.environment!=='staging'||!env.LESSON_CONTENT||url.origin!=='https://local.invalid'||url.search||url.hash)deny();
   if(method!=='POST')throw new MissionDefinitionError('MISSION_METHOD_NOT_ALLOWED');
   await access.authorize(principal,'learning.mission.manage',{});
   if(!key||key.length>120)throw new InvalidLesson();
   try{
    const result=await appendDraft(env.LESSON_CONTENT,body as unknown as LessonDraft,actor.subject,context.environment);
    return {status:result.replayed?200:201,body:{data:result}};
   }catch(error){
    if(error instanceof Error&&error.message==='DRAFT_CONFLICT'){
     throw new DomainError({code:ErrorCode.Conflict,message:'DRAFT_CONFLICT',category:'conflict',httpStatus:409});
    }
    if(error instanceof Error&&/^DRAFT_(KEY|VERSION|SECTION|STRUCTURE|SIZE)$/.test(error.message))throw new InvalidLesson();
    throw error;
   }
  }
  if(detail&&path.endsWith('/lesson-publication')){
   if(env.APP_ENV!=='staging'||context.environment!=='staging'||!env.LESSON_CONTENT||url.origin!=='https://local.invalid'||url.search||url.hash)deny();
   if(method!=='POST'&&method!=='GET')throw new MissionDefinitionError('MISSION_METHOD_NOT_ALLOWED');
   await access.authorize(principal,'learning.mission.manage',{});
   const bucket=env.LESSON_CONTENT;
   if(method==='GET'){
    const pin=(await lessonRegistry(bucket)).entries.get(detail);
    return {status:200,body:{data:pin?{missionId:detail,revision:pin.revision,version:pin.version,code:pin.code,sha256:pin.sha256}:null}};
   }
   if(!key||key.length>120)throw new InvalidLesson();
   const data=await publishLesson(bucket,detail,actor.subject,body,async pin=>{
    await access.authorize(principal,'learning.mission.manage',{});
    const row=await service.get(actorContext,detail);
    return !!row&&row.status==='ACTIVE'&&row.version===pin.version&&row.code===pin.code;
   });
   return {status:200,body:{data}};
  }
  if(detail&&tags){
   if(context.environment!=='staging'&&context.environment!=='development')deny();
   if(env.APP_ENV!==context.environment||url.origin!=='https://local.invalid'||url.search||url.hash)
    throw new DomainError({code:ErrorCode.InvalidInput,message:'MISSION_TAG_PATH_INVALID',category:'validation',httpStatus:400});
   if(method!=='GET'&&method!=='PUT')throw new MissionDefinitionError('MISSION_METHOD_NOT_ALLOWED');
   await access.authorize(principal,method==='GET'?'catalog.learning.view':'learning.mission.manage',{});
   const kernel=new TagAssociationKernel(env.DB,[missionTagAssociationAdapter]);
   const target={kind:'learning_mission',id:detail} as const;
   const tagContext={actorId:principal.userId,requestId:context.requestId,environment:context.environment};
   if(method==='GET')return {status:200,body:{data:await kernel.read(tagContext,target)}};
   if(await centralTagWriterInstalled(env.DB))throw new TagAssociationError('TAG_CENTRAL_WRITER_REQUIRED',409);
   if(!key||key.length>128)throw new DomainError({code:ErrorCode.InvalidInput,message:'MISSION_TAG_KEY_INVALID',category:'validation',httpStatus:400});
   const proof=await commandReplayEvidence({method,path,idempotencyKey:key,body});
   const data=await kernel.execute({...tagContext,replay:proof},target,body);
   return {status:200,body:{data}};
  }
  if(!detail&&method==='GET'){
   const tagIds=url.searchParams.getAll('tagId');
   if(tagIds.length>20||new Set(tagIds).size!==tagIds.length)
    throw new DomainError({code:ErrorCode.InvalidInput,message:'MISSION_TAG_FILTER_INVALID',category:'validation',httpStatus:400});
   if(tagIds.length&&context.environment!=='staging'&&context.environment!=='development')deny();
   const limit=url.searchParams.has('limit')?Number(url.searchParams.get('limit')):50,offset=url.searchParams.has('offset')?Number(url.searchParams.get('offset')):0;
   if(url.searchParams.getAll('category').length>1)throw new MissionDefinitionError('MISSION_CATEGORY_INVALID');
   return {status:200,body:{data:await projectMissionTags(env.DB,context.environment,await service.list(actorContext,limit,offset,{tagIds,...(url.searchParams.has('search')?{search:url.searchParams.get('search')!}:{}),...(url.searchParams.has('status')?{status:url.searchParams.get('status') as 'ACTIVE'|'INACTIVE'}:{}),...(url.searchParams.has('level')?{level:Number(url.searchParams.get('level'))}:{}),...(url.searchParams.has('pathProgramId')?{pathProgramId:url.searchParams.get('pathProgramId')!}:{}),...(url.searchParams.has('category')?{category:url.searchParams.get('category')!}:{})}))}};
  }
  if(detail&&history&&method==='GET'){
   const query=parseMissionHistoryQuery(url.searchParams);
   const before=await service.get(actorContext,detail);
   if(!before)throw new MissionDefinitionError('MISSION_NOT_FOUND');
   const reader=new MissionHistoryReader(env.DB,env.STAFF_PASSWORD_PEPPER??'',env.APP_ENV);
   const data=await reader.page({subject:'learning_mission',id:detail,...query},
    JSON.stringify([principal.userId,actor.subject,before.version]),null);
   // No stale GLOBAL Founder admission or version after the audit SELECT.
   const now=new Date().toISOString();
   const stillFounder=await env.DB.prepare("SELECT 1 FROM access_users u "+
    "JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id "+
    "WHERE u.id=? AND u.status='active' AND a.status='active' AND r.status='active' "+
    "AND r.role_key='founder' AND r.role_type='system' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL "+
    "AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1")
    .bind(actor.subject,now,now).first();
   if(!stillFounder)deny();
   const after=await service.get(actorContext,detail);
   if(!after||after.version!==before.version)throw new DomainError({
    code:ErrorCode.Conflict,message:'MISSION_HISTORY_RACE',category:'conflict',httpStatus:409,
   });
   return {status:200,body:{data}};
  }
  if(detail&&!history&&method==='GET'){const value=await service.get(actorContext,detail);if(!value)throw new MissionDefinitionError('MISSION_NOT_FOUND');return {status:200,body:{data:value}};}
  if(!detail&&method==='POST'){
   const proof=await commandReplayEvidence({method,path,idempotencyKey:key?principal.userId+':'+key:undefined,body});
   return {status:201,body:{data:await service.create(actorContext,{...body as unknown as MissionDefinitionInput,...proof})}};
  }
  if(detail&&method==='PUT'){
   const proof=await commandReplayEvidence({method,path,idempotencyKey:key?principal.userId+':'+key:undefined,body});
   const expectedVersion=body.expectedVersion;
   if(!Number.isSafeInteger(expectedVersion)||Number(expectedVersion)<1)throw new MissionDefinitionError('MISSION_VERSION_INVALID');
   return {status:200,body:{data:await service.update(actorContext,detail,{...body as unknown as MissionDefinitionInput,...proof,expectedVersion:Number(expectedVersion)})}};
  }
  throw new MissionDefinitionError('MISSION_METHOD_NOT_ALLOWED');
 }catch(error){
  if(error instanceof InvalidLesson||error instanceof PublicationConflict){
   const conflict=error instanceof PublicationConflict;
   throw new DomainError({code:conflict?ErrorCode.Conflict:ErrorCode.InvalidInput,
    category:conflict?'conflict':'validation',httpStatus:conflict?409:400,
    message:conflict?'LESSON_PUBLICATION_CONFLICT':'LESSON_PUBLICATION_INVALID'});
  }
  if(error instanceof TagAssociationError){
   const status=error.httpStatus;
   throw new DomainError({
    code:status===403?ErrorCode.AccessPermissionDenied:status===409?ErrorCode.Conflict:ErrorCode.InvalidInput,
    message:error.code,category:status===403?'forbidden':status===409?'conflict':'validation',httpStatus:status,cause:error,
   });
  }
  if(!(error instanceof MissionDefinitionError))throw error;
  const conflict=['MISSION_CODE_DUPLICATE','MISSION_VERSION_CONFLICT','MISSION_REPLAY_MISSING'].includes(error.code);
  const notFound=error.code==='MISSION_NOT_FOUND';
  const accessDenied=['MISSION_ACTOR_REQUIRED','MISSION_ACTOR_MISMATCH'].includes(error.code);
  const wrongMethod=error.code==='MISSION_METHOD_NOT_ALLOWED';
  throw new DomainError({code:accessDenied?ErrorCode.AccessPermissionDenied:notFound?ErrorCode.NotFound:wrongMethod?ErrorCode.MethodNotAllowed:conflict?ErrorCode.Conflict:ErrorCode.InvalidInput,
    message:error.code,category:accessDenied?'forbidden':notFound?'not_found':conflict?'conflict':'validation',
    httpStatus:accessDenied?403:notFound?404:wrongMethod?405:conflict?409:400,cause:error});
 }
}

function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Mission definitions require an active GLOBAL Founder',category:'forbidden',httpStatus:403});}
