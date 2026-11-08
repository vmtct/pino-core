/**
 * PAP-1682 / PAP-1676 MISSION-ASSIGNMENT.
 * TOS completion uses the already-approved "Nhiệm vụ hoàn tất" interaction.
 * Never accept source/actor from client; this route derives COMPLETE/TOS on the server.
 */
import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal,StaffMemberAccessProof} from '../../modules/access-control/domain/types';
import {MissionCompletionService} from '../../modules/learning-mission/application/mission-completion-service';
import {TosMissionAssignmentAuthority,type TosAssignmentScope} from '../../modules/learning-mission/application/tos-mission-assignment-authority';
import {StudentMissionAssignmentService} from '../../modules/learning-mission/application/student-mission-assignment-service';
import {MissionCompletionContractError} from '../../modules/learning-mission/domain/mission-completion-signal';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import {canonicalLocalDate} from '../../modules/delivery/domain/calendar-exclusion';
import {commandReplayEvidence} from '../command-replay-evidence';
import type {TosLearningRequest} from './tos-transport';
import {missionCompletionHttpPayload} from './student-mission-completion-input';

const invalid=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,
 message,category:'validation',httpStatus:400})};
const id=(v:unknown)=>{if(typeof v!=='string')return invalid('Canonical ID required');
 try{return parseCanonicalId(v)}catch{return invalid('Canonical ID required')}
};
const text=(v:unknown)=>typeof v==='string'&&v.trim()?v.trim():invalid('Text required');
const mapError=(err:unknown):never=>{
 if(!(err instanceof MissionCompletionContractError))throw err;
 const code=err.code;
 const forbidden=/ACTOR_REQUIRED/.test(code);
 const notFound=/ASSIGNMENT_NOT_FOUND/.test(code);
 const conflict=/VERSION_CONFLICT|TERMINAL|ALREADY_COMPLETED|NOT_COMPLETED/.test(code);
 throw new DomainError({code:forbidden?ErrorCode.AccessPermissionDenied:
  notFound?ErrorCode.NotFound:conflict?ErrorCode.Conflict:ErrorCode.InvalidInput,
  message:code,category:forbidden?'forbidden':notFound?'not_found':conflict?'conflict':'validation',
  httpStatus:forbidden?403:notFound?404:conflict?409:400,cause:err});
};
export async function dispatchTosStudentMissionCompletion(
 env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,
 request:TosLearningRequest,proof:StaffMemberAccessProof|null,
):Promise<{status:number;body:{data:unknown}}|null>{
 const path=request.path.replace(/^\/+|\/+$/g,'').split('?')[0]!;
 const matched=/^learning\/mission-assignments\/([0-9a-f-]{36})\/completion$/.exec(path);
 if(!matched)return null;
 const method=request.method.toUpperCase();
 if(method!=='GET'&&method!=='POST')return invalid('Unsupported completion method');
 // Browser GET has query-scope only; POST completion remains JSON-body-only.
 let body:Record<string,unknown>;
 try{body=missionCompletionHttpPayload(method as 'GET'|'POST',request.path,request.body)}
 catch(error){return invalid(error instanceof Error?error.message:'Invalid completion scope')}
 const allowed=['centerId','studentId','runningClassId','localDate','teachingContextKey',
  ...(method==='POST'?['completed','expectedVersion']:[])];
 if(Object.keys(body).some(k=>!allowed.includes(k)))return invalid('Unexpected completion field');
 const assignmentId=id(matched[1]);
 const scope:TosAssignmentScope={centerId:id(body.centerId),studentId:id(body.studentId),
  runningClassId:id(body.runningClassId),localDate:canonicalLocalDate(text(body.localDate)),
  teachingContextKey:text(body.teachingContextKey)};
 if(scope.teachingContextKey!==scope.runningClassId+':'+scope.localDate)
  return invalid('Invalid Classroom occurrence');
 const authority=new TosMissionAssignmentAuthority(env.DB,access,principal,proof);
 // Authorization happens before any read of a Student's private Assignment state.
 await authority.authorize(ctx,scope,{operation:method==='POST'?'MUTATE':'READ'});
 const assignmentSvc=new StudentMissionAssignmentService(env.DB,{authorize:async(_permission,actor,center)=>{
  if(actor!==principal.userId||center!==scope.centerId)return invalid('Actor/Center mismatch');
  await authority.authorize(ctx,scope,{operation:'READ'});
 }});
 const record=await assignmentSvc.get(ctx,scope.centerId,assignmentId);
 if(!record||record.studentId!==scope.studentId||record.contextKey!==scope.teachingContextKey)
  throw new DomainError({code:ErrorCode.NotFound,message:'MISSION_ASSIGNMENT_NOT_FOUND',
   category:'not_found',httpStatus:404});
 const completion=new MissionCompletionService(env.DB,{authorize:async(permission,actor,center)=>{
  if(actor!==principal.userId||center!==scope.centerId)return invalid('Actor/Center mismatch');
  await authority.authorize(ctx,scope,{operation:permission==='COMPLETE'?'MUTATE':'READ'});
 }});
 try{
  if(method==='GET')return {status:200,body:{data:await completion.get(ctx,scope.centerId,assignmentId)}};
  if(body.completed!==true)return invalid('Only explicit checked Nhiệm vụ hoàn tất=true triggers completion');
  if(!Number.isSafeInteger(body.expectedVersion)||Number(body.expectedVersion)<0)
   return invalid('Completion expectedVersion required');
  const replay=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,
   body:{...body,...scope,actorUserId:principal.userId}});
  const done=await completion.complete(ctx,scope.centerId,assignmentId,{
   expectedVersion:body.expectedVersion as number,...replay,
  });
  return {status:200,body:{data:done}};
 }catch(error){return mapError(error)}
}
