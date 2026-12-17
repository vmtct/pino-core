/** PAP-2524: dedicated BO field-only candidate; not mounted. */
import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import type {MissionLessonMappingRepository} from '../../modules/learning-mission/application/mission-lesson-mapping-repository';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import {commandReplayEvidence} from '../command-replay-evidence';
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:'LESSON_MAPPING_INVALID',category:'validation',httpStatus:400});};
const id=(x:unknown)=>{if(typeof x!=='string')return invalid();try{return parseCanonicalId(x);}catch{return invalid();}};
export async function dispatchBoMissionLessonMappingCandidate(
 repo:MissionLessonMappingRepository,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,
 request:{method:string;path:string;body?:unknown;idempotencyKey?:string},
):Promise<{status:number;body:unknown}|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const match=/^\/learning\/missions\/([0-9a-f-]{36})\/lesson-source$/.exec(url.pathname);
 if(!match)return null;
 await access.authorizeSurfaceEntry(principal,'BO');
 const missionId=id(match[1]),method=request.method.toUpperCase();
 if(method==='GET'){
  if(request.body!==null&&request.body!==undefined||url.searchParams.size!==1||url.searchParams.getAll('centerId').length!==1)return invalid();
  const data=await repo.readForEditor(ctx,principal,id(url.searchParams.get('centerId')),missionId);
  return data?{status:200,body:{data}}:{status:404,body:{error:{code:'LESSON_MAPPING_UNAVAILABLE'}}};
 }
 if(method!=='PATCH'||url.search||!request.body||typeof request.body!=='object'||Array.isArray(request.body))return invalid();
 const b=request.body as Record<string,unknown>;
 if(Object.keys(b).length!==3||!['centerId','reference','expectedVersion'].every(k=>Object.hasOwn(b,k))||
  b.reference!==null&&typeof b.reference!=='string'||typeof b.expectedVersion!=='number'||!Number.isSafeInteger(b.expectedVersion)||b.expectedVersion<0)return invalid();
 const centerId=id(b.centerId),expectedVersion=b.expectedVersion;
 const reference=b.reference as string|null;
 const evidence=await commandReplayEvidence({method,path:url.pathname,idempotencyKey:request.idempotencyKey,body:{centerId,missionId,reference,expectedVersion,actorUserId:principal.userId}});
 const data=await repo.update(ctx,principal,centerId,missionId,{reference,expectedVersion,...evidence});
 return {status:200,body:{data:{missionId:data.missionId,reference:data.reference,version:data.version}}};
}
