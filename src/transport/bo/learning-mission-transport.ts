import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {MissionCatalogService} from '../../modules/learning-mission/application/mission-catalog-service';
import {projectMissionTags} from '../../modules/learning-mission/application/mission-tag-projection';
import {MissionDefinitionError} from '../../modules/learning-mission/domain/mission-definition';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import type {BoAccessRequest} from './bo-transport';

interface Result{status:number;body:{data:unknown}}
/** PAP-1206: BO retains authorized lookup only; HO owns global authoring. */
export async function dispatchLearningMissionTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
 const url=new URL(request.path.replace(/^\/+/,''),'https://local.invalid/');
 const path=url.pathname.replace(/^\/+|\/+$/g,'');
 if(path!=='learning/missions'&&!/^learning\/missions\/[0-9a-f-]{36}$/.test(path))return null;
 const method=request.method.toUpperCase();
 if(method!=='GET')throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'BO Mission catalog is read-only',category:'forbidden',httpStatus:403});
 const authorizeReader=async():Promise<boolean>=>{
   if(context.actor?.actorType!=='user')throw new MissionDefinitionError('MISSION_ACTOR_REQUIRED');
   if(context.actor.actorId!==principal.userId)throw new MissionDefinitionError('MISSION_ACTOR_MISMATCH');
   // PAP-1267 / Epic PAP-1188: a Center-scoped BO Manager may read the
   // GLOBAL Mission catalog *for assignment selection*, without gaining
   // GLOBAL curriculum/catalog read or MissionDefinition write authority.
   await access.authorizeSurfaceEntry(principal,'BO');
   try{
     await access.authorize(principal,'catalog.learning.view',{});
     return false;
   }catch(error){
     if(!(error instanceof DomainError)||error.code!==ErrorCode.AccessPermissionDenied)throw error;
     // Both the actual BO entry Center and Assignment view Center must overlap.
     // No caller-controlled Center and no privilege escalation to catalog edit.
     await access.getAuthorizedBoFeatureCenterScope(principal,'student.mission_assignment.view');
     return true;
   }
 };
 const detail=path==='learning/missions'?null:parseCanonicalId<'learning_mission'>(path.split('/')[2]!);
 try{
  const assignmentOnly=await authorizeReader();
  const service=new MissionCatalogService(env.DB,{authorize:(permission,actor)=>{
   if(permission!=='READ'||actor!==principal.userId)throw new MissionDefinitionError('MISSION_ACTOR_MISMATCH');
   return Promise.resolve();
  }});
  const consumerCategory=assignmentOnly?'PINO Afterschool' as const:undefined;
  if(!detail&&method==='GET'){
   if(url.searchParams.getAll('category').length>1)throw new MissionDefinitionError('MISSION_CATEGORY_INVALID');
   const limit=url.searchParams.has('limit')?Number(url.searchParams.get('limit')):50,offset=url.searchParams.has('offset')?Number(url.searchParams.get('offset')):0;
   return {status:200,body:{data:await projectMissionTags(env.DB,context.environment,await service.list(context,limit,offset,{...(url.searchParams.has('search')?{search:url.searchParams.get('search')!}:{}),...(url.searchParams.has('status')?{status:url.searchParams.get('status') as 'ACTIVE'|'INACTIVE'}:{}),...(url.searchParams.has('level')?{level:Number(url.searchParams.get('level'))}:{}),...(url.searchParams.has('pathProgramId')?{pathProgramId:url.searchParams.get('pathProgramId')!}:{}),...(url.searchParams.has('category')?{category:url.searchParams.get('category')!}:{}),...(consumerCategory?{consumerCategory}:{})}))}};
  }
  if(detail&&method==='GET'){const value=await service.get(context,detail,consumerCategory);if(!value)throw new MissionDefinitionError('MISSION_NOT_FOUND');return {status:200,body:{data:(await projectMissionTags(env.DB,context.environment,[value]))[0]}};}
  throw new MissionDefinitionError('MISSION_METHOD_NOT_ALLOWED');
 }catch(error){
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
