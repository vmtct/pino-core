import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal,StaffMemberAccessProof} from '../../modules/access-control/domain/types';
import {projectTosEligibleMissions} from './tos-eligible-mission-transport';
import {SessionFreeClassroomTodayService} from '../../modules/participation/application/session-free-classroom-today-service';
import {MissionCatalogService} from '../../modules/learning-mission/application/mission-catalog-service';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import type {TosLearningRequest} from './tos-transport';

/** Staff TOS Mission lookup is strictly read-only; HO owns global catalog authoring. */
export async function dispatchTosMissionRead(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:TosLearningRequest,staffProof:StaffMemberAccessProof|null=null,projector:Pick<SessionFreeClassroomTodayService,'projectDay'>=new SessionFreeClassroomTodayService(env.DB)):Promise<{status:number;body:{data:unknown}}|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const path=url.pathname.replace(/^\/+|\/+$/g,'');
 if(path==='learning/missions/eligible'){
  if(request.method.toUpperCase()!=='GET')throw new DomainError({code:ErrorCode.InvalidInput,message:'TOS eligible Mission list is read-only',category:'validation',httpStatus:405});
  // Team OS facade forwards URL search params in request.body, not request.path.
  const body=request.body&&typeof request.body==='object'&&!Array.isArray(request.body)
   ?request.body as Record<string,unknown>:{};
  const raw=(key:string):unknown=>url.searchParams.has(key)?url.searchParams.get(key):body[key];
  const required=(key:string)=>{const value=raw(key);if(typeof value!=='string'||!value.trim())throw new DomainError({code:ErrorCode.InvalidInput,message:'Missing '+key,category:'validation',httpStatus:400});return value.trim()};
  const number=(key:string,fallback:number)=>{const value=raw(key);return value===undefined?fallback:Number(value)};
  const limit=number('limit',50);
  const offset=number('offset',0);
  const data=await projectTosEligibleMissions(env.DB,context,access,principal,staffProof,{
   centerId:required('centerId'),runningClassId:required('runningClassId'),studentId:required('studentId'),
   localDate:required('localDate'),teachingContextKey:required('teachingContextKey'),limit,offset,
  },projector);
  return {status:200,body:{data}};
 }
 if(path!=='learning/missions'&&!/^learning\/missions\/[0-9a-f-]{36}$/.test(path))return null;
 // The legacy global catalog reader is BO/HO-owned. Staff TOS must use only /eligible.
 if(principal.staffMemberId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'TOS Staff requires scoped eligible Missions',category:'forbidden',httpStatus:403});
 if(request.method.toUpperCase()!=='GET')throw new DomainError({code:ErrorCode.InvalidInput,message:'TOS Mission catalog is read-only',category:'validation',httpStatus:405});
 const svc=new MissionCatalogService(env.DB,{authorize:async(permission,actor)=>{
  if(permission!=='READ'||context.actor?.actorType!=='user'||actor!==principal.userId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Mission reader actor mismatch',category:'forbidden',httpStatus:403});
  await access.authorizeSurface(principal,'TOS',principal.staffMemberId?{targetStaffMemberId:principal.staffMemberId}:{},staffProof);
  await access.authorize(principal,'catalog.learning.view',{});
 }});
 if(path!=='learning/missions'){
  const missionId=parseCanonicalId<'learning_mission'>(path.split('/')[2]!);
  const value=await svc.get(context,missionId,'PINO Afterschool');
  return value?{status:200,body:{data:value}}:{status:404,body:{data:null}};
 }
 const limit=url.searchParams.has('limit')?Number(url.searchParams.get('limit')):50;
 const offset=url.searchParams.has('offset')?Number(url.searchParams.get('offset')):0;
 const filters={...(url.searchParams.has('search')?{search:url.searchParams.get('search')!}:{}),status:'ACTIVE' as const,consumerCategory:'PINO Afterschool' as const};
 return {status:200,body:{data:await svc.list(context,limit,offset,filters)}};
}
