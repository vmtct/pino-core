import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {StudentMissionAssignmentService} from '../../modules/learning-mission/application/student-mission-assignment-service';
import {MissionHistoryReader,parseMissionHistoryQuery} from '../../platform/audit/mission-history-reader';
import {listStudentMissionLinkedDiaries} from '../../modules/learning-mission/application/student-mission-linked-diary-reader';
import {dispatchBoPathDiaryRead} from './path-diary-read-transport';
import {StudentMissionAssignmentError,type AssignmentInput,type AssignmentChange} from '../../modules/learning-mission/domain/student-mission-assignment';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import {commandReplayEvidence} from '../command-replay-evidence';
import type {BoAccessRequest} from './bo-transport';

interface Result{status:number;body:{data:unknown}}
const invalid=(message:string):never=>{throw new DomainError({
 code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400,
});};
const id=(value:unknown):string=>{
 if(typeof value!=='string')return invalid('Canonical ID required');
 try{return parseCanonicalId(value);}catch{return invalid('Canonical ID required');}
};
const object=(value:unknown):Record<string,unknown>=>
 value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:invalid('JSON object required');
const allowed=(value:Record<string,unknown>,keys:readonly string[]):void=>{
 if(Object.keys(value).some(k=>!keys.includes(k)))invalid('Unexpected assignment field');
};
function domainError(error:unknown):never{
 if(!(error instanceof StudentMissionAssignmentError))throw error;
 const code=error.code;
 const forbidden=/ACTOR_REQUIRED|STUDENT_CENTER_MISMATCH/.test(code);
 const notFound=/NOT_FOUND|REPLAY_NOT_FOUND/.test(code);
 const conflict=/VERSION_CONFLICT|DUPLICATE_ACTIVE|TERMINAL|MISSION_UNAVAILABLE/.test(code);
 throw new DomainError({
  code:forbidden?ErrorCode.AccessPermissionDenied:notFound?ErrorCode.NotFound:conflict?ErrorCode.Conflict:ErrorCode.InvalidInput,
  message:code,category:forbidden?'forbidden':notFound?'not_found':conflict?'conflict':'validation',
  httpStatus:forbidden?403:notFound?404:conflict?409:400,cause:error,
 });
}
/** PAP-1208. No catalog authoring; each command is Center-authorized on the server. */
export async function dispatchStudentMissionAssignmentTransport(
 env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest
):Promise<Result|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const route=url.pathname.replace(/^\/+|\/+$/g,'');
 const matched=/^learning\/mission-assignments(?:\/([0-9a-f-]{36}))?(?:\/(cancel|diaries|history))?$/.exec(route);
 if(!matched)return null;
 await access.authorizeSurfaceEntry(principal,'BO');
 const method=request.method.toUpperCase();
 const body=request.body==null?{}:object(request.body);
 const qs=url.searchParams;
 const centerId=id((!matched[1]&&method==='POST'?body.centerId:null)??body.centerId??qs.get('centerId'));
 const service=new StudentMissionAssignmentService(env.DB,{
  authorize:async(permission,actor,center)=>{
   if(actor!==principal.userId)throw new StudentMissionAssignmentError('MISSION_ASSIGNMENT_ACTOR_REQUIRED');
   await access.authorize(principal,permission==='MANAGE'?'student.mission_assignment.manage':'student.mission_assignment.view',
    {centerId:parseCanonicalId<'center'>(center)});
  },
 });
 try{
  if(method==='GET'&&!matched[1]){
   if([...qs.keys()].some(k=>!['centerId','studentId','missionId','status','limit','offset'].includes(k)||qs.getAll(k).length!==1))
    return invalid('Unsupported assignment list filter');
   const opts={
    ...(qs.has('studentId')?{studentId:id(qs.get('studentId'))}:{}),
    ...(qs.has('missionId')?{missionId:id(qs.get('missionId'))}:{}),
    ...(qs.has('status')?{status:qs.get('status') as 'ASSIGNED'|'CANCELLED'}:{}),
    ...(qs.has('limit')?{limit:Number(qs.get('limit'))}:{}),
    ...(qs.has('offset')?{offset:Number(qs.get('offset'))}:{}),
   };
   return {status:200,body:{data:await service.list(ctx,centerId,opts)}};
  }
  if(method==='GET'&&matched[1]&&matched[2]==='diaries'){
   if([...qs.keys()].some(k=>!['centerId','limit','offset'].includes(k)||qs.getAll(k).length!==1))
    return invalid('Unsupported linked Diary list filter');
   const limit=qs.has('limit')?Number(qs.get('limit')):50;
   const offset=qs.has('offset')?Number(qs.get('offset')):0;
   if(!Number.isSafeInteger(limit)||limit<1||limit>100||
      !Number.isSafeInteger(offset)||offset<0||offset>10000)
    return invalid('Invalid linked Diary pagination');
   // Assignment permission is checked FIRST; a link cannot be enumerated by
   // guessing a valid Diary/Assignment ID or using a different Center.
   const assignment=await service.get(ctx,centerId,id(matched[1]));
   if(!assignment)throw new StudentMissionAssignmentError('MISSION_ASSIGNMENT_NOT_FOUND');
   const data=await listStudentMissionLinkedDiaries(env.DB,assignment,async(diaryId,scopeCenter)=>{
    try {
     const detail=await dispatchBoPathDiaryRead(env,ctx,access,principal,{
      method:'GET',path:'learning/path-diaries/'+diaryId+'?centerId='+scopeCenter,
     });
     return detail?.body.data??null;
    }catch(error){
     if(error instanceof DomainError&&(error.httpStatus===403||error.httpStatus===404))
      return null; // Hidden Diary rows do not count toward visible pagination.
     throw error;
    }
   },{limit,offset});
   return {status:200,body:{data}};
  }
  if(method==='GET'&&matched[1]&&matched[2]==='history'){
   // PAP-1208: Center and Assignment ACL precede every history reader query.
   const query=parseMissionHistoryQuery(qs,true);
   const assignment=await service.get(ctx,centerId,id(matched[1]));
   if(!assignment)throw new StudentMissionAssignmentError('MISSION_ASSIGNMENT_NOT_FOUND');
   const canonicalCenter=parseCanonicalId<'center'>(assignment.centerId);
   const scope=await access.getAuthorizedBoFeatureCenterScope(principal,'student.mission_assignment.view');
   if(!scope.global&&!scope.centerIds.includes(canonicalCenter))throw new DomainError({
    code:ErrorCode.AccessPermissionDenied,message:'Mission history Center denied',
    category:'forbidden',httpStatus:403,
   });
   await access.authorizeSurface(principal,'BO',{centerId:canonicalCenter});
   const data=await new MissionHistoryReader(env.DB,env.STAFF_PASSWORD_PEPPER??'',env.APP_ENV).page(
    {subject:'student_mission_assignment',id:assignment.id,...query},
    JSON.stringify([principal.userId,assignment.centerId,assignment.version,scope.global]),
    assignment.centerId
   );
   // Authorization changes or record updates during SELECT must never disclose stale data.
   await access.validatePrincipal(principal);
   await access.authorizeSurfaceEntry(principal,'BO');
   await access.authorizeSurface(principal,'BO',{centerId:canonicalCenter});
   const latest=await service.get(ctx,centerId,id(matched[1]));
   const latestScope=await access.getAuthorizedBoFeatureCenterScope(principal,'student.mission_assignment.view');
   if(!latest||latest.version!==assignment.version||latest.centerId!==assignment.centerId||
      (!latestScope.global&&!latestScope.centerIds.includes(canonicalCenter)))throw new DomainError({
    code:ErrorCode.Conflict,message:'MISSION_ASSIGNMENT_HISTORY_SCOPE_CHANGED',
    category:'conflict',httpStatus:409,
   });
   return {status:200,body:{data}};
  }
  if(method==='GET'&&matched[1]&&!matched[2]){
   const row=await service.get(ctx,centerId,id(matched[1]));
   if(!row)throw new StudentMissionAssignmentError('MISSION_ASSIGNMENT_NOT_FOUND');
   return {status:200,body:{data:row}};
  }
  if(method==='POST'&&!matched[1]){
   allowed(body,['centerId','studentId','missionId','contextKey','contextLabel']);
   const proof=await commandReplayEvidence({method,path:route,idempotencyKey:request.idempotencyKey,body});
   const row=await service.create(ctx,{...body as unknown as AssignmentInput,centerId,...proof});
   return {status:201,body:{data:row}};
  }
  if(method==='PUT'&&matched[1]&&!matched[2]){
   allowed(body,['centerId','expectedVersion','contextLabel']);
   const proof=await commandReplayEvidence({method,path:route,idempotencyKey:request.idempotencyKey,body});
   const row=await service.update(ctx,centerId,id(matched[1]),{
    expectedVersion:Number(body.expectedVersion),
    ...(body.contextLabel!==undefined?{contextLabel:body.contextLabel as string|null}:{}),
    ...proof,
   } satisfies AssignmentChange&{idempotencyKeyHash:string;requestFingerprint:string});
   return {status:200,body:{data:row}};
  }
  if(method==='POST'&&matched[1]&&matched[2]==='cancel'){
   allowed(body,['centerId','expectedVersion','reason']);
   const proof=await commandReplayEvidence({method,path:route,idempotencyKey:request.idempotencyKey,body});
   const row=await service.cancel(ctx,centerId,id(matched[1]),{
    expectedVersion:Number(body.expectedVersion),cancelReason:body.reason as string,...proof,
   });
   return {status:200,body:{data:row}};
  }
  return invalid('Unsupported assignment operation');
 }catch(e){return domainError(e);}
}
