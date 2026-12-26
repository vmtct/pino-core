import {learnerPlans} from "../../modules/learning-mission/application/subscription-specialty-mission-eligibility";
import {lessonRegistry} from '../../modules/learning-mission/application/lesson-registry';
import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal,StaffMemberAccessProof} from '../../modules/access-control/domain/types';
import {StudentMissionAssignmentService} from '../../modules/learning-mission/application/student-mission-assignment-service';
import {TosMissionAssignmentAuthority,type TosAssignmentScope,type AssignmentClassroomProjector} from '../../modules/learning-mission/application/tos-mission-assignment-authority';
import {StudentMissionAssignmentError,type StudentMissionAssignmentRecord} from '../../modules/learning-mission/domain/student-mission-assignment';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import {canonicalLocalDate} from '../../modules/delivery/domain/calendar-exclusion';
import {commandReplayEvidence} from '../command-replay-evidence';
import type {TosLearningRequest} from './tos-transport';

export interface TosAssignmentCreate extends TosAssignmentScope {missionId:string;expectedVersion:0;contextLabel?:string|null}
export interface TosAssignmentContextChange extends TosAssignmentScope {expectedVersion:number;contextLabel:string|null}
export interface TosAssignmentCancel extends TosAssignmentScope {expectedVersion:number;reason:string}
export interface TosAssignmentList extends TosAssignmentScope {status?:'ASSIGNED'|'CANCELLED';limit?:number;offset?:number}
export interface TosAssignmentResponse {status:number;body:{pathways?:Awaited<ReturnType<typeof learnerPlans>>;data:StudentMissionAssignmentRecord|StudentMissionAssignmentRecord[]}}
const scopeKeys=['studentId','centerId','runningClassId','localDate','teachingContextKey'];
const invalid=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});};
function string(value:unknown):string{
 if(typeof value!=='string'||!value.trim())return invalid('Assignment string required');
 return value.trim();
}
function id(value:unknown):string{
 try{return parseCanonicalId(string(value));}catch{return invalid('Canonical assignment ID required');}
}
function bounded(row:StudentMissionAssignmentRecord|null,scope:TosAssignmentScope):StudentMissionAssignmentRecord{
 if(!row||row.studentId!==scope.studentId||row.centerId!==scope.centerId)
  throw new DomainError({code:ErrorCode.NotFound,message:'MISSION_ASSIGNMENT_NOT_FOUND',category:'not_found',httpStatus:404});
 return row;
}
function mapError(error:unknown):never{
 if(!(error instanceof StudentMissionAssignmentError))throw error;
 const forbidden=/ACTOR_REQUIRED|STUDENT_CENTER_MISMATCH/.test(error.code);
 const missing=/NOT_FOUND|REPLAY_NOT_FOUND/.test(error.code);
 const conflict=/VERSION_CONFLICT|DUPLICATE_ACTIVE|TERMINAL|MISSION_UNAVAILABLE/.test(error.code);
 throw new DomainError({code:forbidden?ErrorCode.AccessPermissionDenied:missing?ErrorCode.NotFound:conflict?ErrorCode.Conflict:ErrorCode.InvalidInput,
  message:error.code,category:forbidden?'forbidden':missing?'not_found':conflict?'conflict':'validation',
  httpStatus:forbidden?403:missing?404:conflict?409:400,cause:error});
}

/** PAP-1487: same Core IDs/writer as BO; independent TOS Staff and Center authorization. */
export async function dispatchTosStudentMissionAssignments(
 env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:TosLearningRequest,
 proof:StaffMemberAccessProof|null,projector?:AssignmentClassroomProjector,
):Promise<TosAssignmentResponse|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const route=url.pathname.replace(/^\/+|\/+$/g,'');
 const match=/^learning\/mission-assignments(?:\/([0-9a-f-]{36})(?:\/(context|cancel))?)?$/.exec(route);
 if(!match)return null;
 const method=request.method.toUpperCase(),assignmentId=match[1]?id(match[1]):null;
 const read=method==='GET'&&!match[2];
 const create=method==='POST'&&!assignmentId;
 const update=method==='PUT'&&assignmentId&&match[2]==='context';
 const cancel=method==='POST'&&assignmentId&&match[2]==='cancel';
 if(!read&&!create&&!update&&!cancel)return invalid('Unsupported TOS assignment operation');
 if(request.body!=null&&(typeof request.body!=='object'||Array.isArray(request.body)))return invalid('Assignment object required');
 const body={...(request.body as Record<string,unknown>|undefined)};
 if(!read&&url.search)return invalid('Mutation fields must be in body');
 for(const key of url.searchParams.keys()){
  if(url.searchParams.getAll(key).length!==1||Object.hasOwn(body,key))return invalid('Ambiguous assignment field');
  body[key]=url.searchParams.get(key);
 }
 const allowed=[...scopeKeys,...(read&&!assignmentId?['status','limit','offset','pathways']:[]),
  ...(create?['missionId','expectedVersion','contextLabel']:[]),...(update?['expectedVersion','contextLabel']:[]),...(cancel?['expectedVersion','reason']:[])];
 if(Object.keys(body).some(key=>!allowed.includes(key)))return invalid('Unexpected assignment field');
 const scope:TosAssignmentScope={centerId:id(body.centerId),studentId:id(body.studentId),runningClassId:id(body.runningClassId),
  localDate:canonicalLocalDate(string(body.localDate)),teachingContextKey:string(body.teachingContextKey)};
 if(scope.teachingContextKey!==scope.runningClassId+':'+scope.localDate)return invalid('Invalid assignment occurrence key');
 const authority=new TosMissionAssignmentAuthority(env.DB,access,principal,proof,projector);
 await authority.authorize(ctx,scope);
 const missionId=create?id(body.missionId):undefined;
 const mutationAuthorization=create?{operation:'CREATE_ACCESS' as const}:{operation:'MUTATE' as const};
 const service=new StudentMissionAssignmentService(env.DB,{authorize:async(permission,actor,center)=>{
  if(actor!==principal.userId||center!==scope.centerId)throw new StudentMissionAssignmentError('MISSION_ASSIGNMENT_ACTOR_REQUIRED');
  await authority.authorize(ctx,scope,permission==='MANAGE'?mutationAuthorization:{operation:'READ'});
 },authorizeNewAssignment:async(newMissionId)=>{
  const guard=await authority.authorize(ctx,scope,{operation:'CREATE',missionId:newMissionId});
  if(!guard)throw new StudentMissionAssignmentError('MISSION_ASSIGNMENT_MISSION_UNAVAILABLE');
  return guard;
 }});
 const ok=(data:StudentMissionAssignmentRecord|StudentMissionAssignmentRecord[],status=200):TosAssignmentResponse=>({status,body:{data}});
 try{
  if(read){
   if(assignmentId)return ok(bounded(await service.get(ctx,scope.centerId,assignmentId),scope));
   if(body.pathways!==undefined){
    if(body.pathways!=='1'||env.APP_ENV!=='staging'||ctx.environment!=='staging'||!env.LESSON_CONTENT)return invalid('Pathways unavailable');
    await authority.authorize(ctx,scope,{operation:'READ'});
    return {status:200,body:{data:[],pathways:await learnerPlans(env.DB,env.LESSON_CONTENT,scope)}};
   }
   const limit=body.limit===undefined?50:Number(body.limit),offset=body.offset===undefined?0:Number(body.offset);
   if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||offset>10000)
    return invalid('Invalid assignment page');
   if(body.status!==undefined&&body.status!=='ASSIGNED'&&body.status!=='CANCELLED')return invalid('Invalid assignment status');
   const rows=await service.list(ctx,scope.centerId,{studentId:scope.studentId,limit,offset,
    ...(body.status===undefined?{}:{status:body.status})});
   if(env.APP_ENV!=='staging'||ctx.environment!=='staging'||!env.LESSON_CONTENT||!rows.some(r=>r.status==='ASSIGNED'))return ok(rows);
   const registry=await lessonRegistry(env.LESSON_CONTENT).catch(()=>null);
   return ok(rows.map(row=>{
    if(row.status!=='ASSIGNED')return row;
    return {...row,...(registry?.entries.has(row.missionId)?{lessonAvailable:true}:{})};
   }));
  }
  if(!Number.isSafeInteger(body.expectedVersion)||(create?body.expectedVersion!==0:(body.expectedVersion as number)<1))
   return invalid('Expected assignment version required');
  if(update&&!Object.hasOwn(body,'contextLabel'))return invalid('contextLabel required');
  if(!create){
   const existing=bounded(await service.get(ctx,scope.centerId,assignmentId!),scope);
   if(existing.contextKey!==scope.teachingContextKey)throw new DomainError({code:ErrorCode.AccessPermissionDenied,
    message:'MISSION_ASSIGNMENT_CONTEXT_DENIED',category:'forbidden',httpStatus:403});
  }
  await authority.authorize(ctx,scope,mutationAuthorization);
  const replay=await commandReplayEvidence({method,path:route,idempotencyKey:request.idempotencyKey,
   body:{...body,...scope,actorUserId:principal.userId}});
  if(create)return ok(await service.create(ctx,{...scope,missionId:missionId!,contextKey:scope.teachingContextKey,
   ...(body.contextLabel===undefined?{}:{contextLabel:body.contextLabel as string|null}),...replay}),201);
  if(update)return ok(await service.update(ctx,scope.centerId,assignmentId,{expectedVersion:body.expectedVersion as number,
   contextLabel:body.contextLabel as string|null,...replay}));
  return ok(await service.cancel(ctx,scope.centerId,assignmentId!,{expectedVersion:body.expectedVersion as number,
   cancelReason:string(body.reason),...replay}));
 }catch(error){return mapError(error);}
}
