/**
 * PAP-1682 / PAP-1676 MISSION-ASSIGNMENT.
 * BO has read-only completion projection and ONE narrowly permissioned Manager Reopen command.
 * Does not restore generic Assignment Create/Edit/Cancel.
 */
import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {MissionCompletionService} from '../../modules/learning-mission/application/mission-completion-service';
import {MissionCompletionContractError} from '../../modules/learning-mission/domain/mission-completion-signal';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import {commandReplayEvidence} from '../command-replay-evidence';
import type {BoAccessRequest} from './bo-transport';

const invalid=(message:string):never=>{throw new DomainError({
 code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400,
})};
const canonical=(value:unknown):string=>{if(typeof value!=='string')return invalid('Canonical ID required');
 try{return parseCanonicalId(value)}catch{return invalid('Canonical ID required')}
};
const mapped=(error:unknown):never=>{
 if(!(error instanceof MissionCompletionContractError))throw error;
 const code=error.code;
 const forbidden=/ACTOR_REQUIRED/.test(code),missing=/NOT_FOUND/.test(code);
 const conflict=/VERSION_CONFLICT|ALREADY_COMPLETED|NOT_COMPLETED|TERMINAL/.test(code);
 throw new DomainError({code:forbidden?ErrorCode.AccessPermissionDenied:
  missing?ErrorCode.NotFound:conflict?ErrorCode.Conflict:ErrorCode.InvalidInput,
  message:code,category:forbidden?'forbidden':missing?'not_found':conflict?'conflict':'validation',
  httpStatus:forbidden?403:missing?404:conflict?409:400,cause:error});
};
export async function dispatchBoMissionCompletion(
 env:Env,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,
):Promise<{status:number;body:{data:unknown}}|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const route=url.pathname.replace(/^\/+|\/+$/g,'');
 const matched=/^learning\/mission-assignments\/([0-9a-f-]{36})\/(execution|completion-history|reopen)$/.exec(route);
 if(!matched)return null;
 const method=request.method.toUpperCase();
 const write=matched[2]==='reopen';
 if(write?method!=='POST':method!=='GET')return invalid('Unsupported completion operation');
 await access.authorizeSurfaceEntry(principal,'BO');
 const data=request.body==null?{}:request.body;
 if(typeof data!=='object'||Array.isArray(data))return invalid('Completion body must be an object');
 const body=data as Record<string,unknown>;
 const qs=url.searchParams;
 if([...qs.keys()].some(k=>!['centerId','limit','offset'].includes(k)||qs.getAll(k).length!==1))
  return invalid('Unsupported completion query');
 if(write&&url.search)return invalid('Reopen command fields must be in JSON body');
 const allowed=write?['centerId','reason','expectedVersion']:['centerId'];
 if(Object.keys(body).some(k=>!allowed.includes(k)))return invalid('Unexpected completion field');
 if(qs.has('centerId')&&body.centerId!==undefined)return invalid('Ambiguous Center');
 const centerId=canonical(body.centerId??qs.get('centerId'));
 const assignmentId=canonical(matched[1]);
 const op=write?'REOPEN':'READ';
 const service=new MissionCompletionService(env.DB,{authorize:async(permission,actor,center)=>{
  if(actor!==principal.userId||center!==centerId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,
   message:'Completion actor/Center mismatch',category:'forbidden',httpStatus:403});
  await access.authorizeSurface(principal,'BO',{centerId:parseCanonicalId<'center'>(center)});
  await access.authorize(principal,permission==='REOPEN'?'student.mission_assignment.manage':
   'student.mission_assignment.view',{centerId:parseCanonicalId<'center'>(center)});
 }});
 try{
  if(!write){
   if(matched[2]==='execution')
    return {status:200,body:{data:await service.get(ctx,centerId,assignmentId)}};
   const limit=qs.has('limit')?Number(qs.get('limit')):50,
    offset=qs.has('offset')?Number(qs.get('offset')):0;
   return {status:200,body:{data:await service.listEvents(ctx,centerId,assignmentId,limit,offset)}};
  }
  if(!Number.isSafeInteger(body.expectedVersion)||Number(body.expectedVersion)<1)
   return invalid('Reopen expectedVersion required');
  if(typeof body.reason!=='string'||body.reason.trim().length<10||body.reason.trim().length>500)
   return invalid('Reopen requires a reason (10–500 characters)');
  // The operator is derived from authenticated principal, not supplied by BO client.
  const proof=await commandReplayEvidence({method,path:route,idempotencyKey:request.idempotencyKey,
   body:{...body,centerId,actorUserId:principal.userId}});
  return {status:200,body:{data:await service.reopen(ctx,centerId,assignmentId,{
   expectedVersion:body.expectedVersion as number,reason:body.reason,...proof,
  })}};
 }catch(error){return mapped(error)}
}
