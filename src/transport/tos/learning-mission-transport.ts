import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {MissionCatalogService} from '../../modules/learning-mission/application/mission-catalog-service';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import type {TosLearningRequest} from './tos-transport';

/** Staff TOS Mission lookup is strictly read-only; HO owns global catalog authoring. */
export async function dispatchTosMissionRead(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:TosLearningRequest):Promise<{status:number;body:{data:unknown}}|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const path=url.pathname.replace(/^\/+|\/+$/g,'');
 if(path!=='learning/missions'&&!/^learning\/missions\/[0-9a-f-]{36}$/.test(path))return null;
 if(request.method.toUpperCase()!=='GET')throw new DomainError({code:ErrorCode.InvalidInput,message:'TOS Mission catalog is read-only',category:'validation',httpStatus:405});
 const svc=new MissionCatalogService(env.DB,{authorize:async(permission,actor)=>{
  if(permission!=='READ'||context.actor?.actorType!=='user'||actor!==principal.userId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Mission reader actor mismatch',category:'forbidden',httpStatus:403});
  await access.authorizeSurface(principal,'TOS',principal.staffMemberId?{targetStaffMemberId:principal.staffMemberId}:{});
  await access.authorize(principal,'catalog.learning.view',{});
 }});
 if(path!=='learning/missions'){
  const missionId=parseCanonicalId<'learning_mission'>(path.split('/')[2]!);
  const value=await svc.get(context,missionId);
  return value?{status:200,body:{data:value}}:{status:404,body:{data:null}};
 }
 const limit=url.searchParams.has('limit')?Number(url.searchParams.get('limit')):50;
 const offset=url.searchParams.has('offset')?Number(url.searchParams.get('offset')):0;
 const filters={...(url.searchParams.has('search')?{search:url.searchParams.get('search')!}:{}),status:'ACTIVE' as const};
 return {status:200,body:{data:await svc.list(context,limit,offset,filters)}};
}
