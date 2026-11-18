/**
 * PAP-1518 / PAP-1491 SPEC-UNLOCK — BO Subscription Specialty Grant.
 * Backend authorization is independent of all FE selected-Center hints.
 */
import type {RequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal,AccessResourceContext} from '../../modules/access-control/domain/types';
import {SubscriptionSpecialtyGrantService} from '../../modules/membership/application/subscription-specialty-grant-service';
import {SubscriptionSpecialtyCompletionService} from '../../modules/membership/application/subscription-specialty-completion-service';
import {commandReplayEvidence} from '../command-replay-evidence';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId,isCanonicalId} from '../../platform/ids/canonical-id';
import type {BoAccessRequest} from './bo-transport';

function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function forbidden(message:string):never{
 throw new DomainError({code:ErrorCode.AccessPermissionDenied,message,category:'forbidden',httpStatus:403});
}
function bodyObject(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))invalid('SUBSCRIPTION_SPECIALTY_BODY_REQUIRED');
 return value as Record<string,unknown>;
}
export async function dispatchSubscriptionSpecialtyGrantTransport(
 env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest
):Promise<{status:number;body:{data:unknown}}|null>{
 const path=request.path.replace(/^\/+|\/+$/g,'').split('?')[0]!;
 const list=/^subscriptions\/([0-9a-f-]{36})\/specialties$/.exec(path);
 const detail=/^subscriptions\/([0-9a-f-]{36})\/specialties\/([0-9a-f-]{36})$/.exec(path);
 const create=/^subscriptions\/([0-9a-f-]{36})\/specialty-grants$/.exec(path);
 const completion=/^subscriptions\/([0-9a-f-]{36})\/specialty-grants\/([0-9a-f-]{36})\/completion$/.exec(path);
 if(!list&&!detail&&!create&&!completion)return null;
 const method=request.method.toUpperCase();
 if(((list||detail)&&method!=='GET')||(create&&method!=='POST')||(completion&&method!=='PATCH'))
   invalid('SUBSCRIPTION_SPECIALTY_METHOD_NOT_ALLOWED');
 if(!request.resource?.centerId||!isCanonicalId(request.resource.centerId))
   invalid('SUBSCRIPTION_SPECIALTY_SELECTED_CENTER_REQUIRED');
 if(request.resource.runningClassId)invalid('SUBSCRIPTION_SPECIALTY_RUNNING_CLASS_NOT_APPLICABLE');
 const centerId=parseCanonicalId<'center'>(request.resource.centerId);
 const subscriptionId=list?.[1]??detail?.[1]??create?.[1]??completion?.[1]??'';
 if(!isCanonicalId(subscriptionId))invalid('SUBSCRIPTION_SPECIALTY_ID_INVALID');
 const service=new SubscriptionSpecialtyGrantService(env.DB);
 // Avoid even reading a subject belonging to another Center. Historical NULL
 // ownership never gets inferred from an active selected Center or Student.
 const subject=await service.subject(subscriptionId,centerId);
 if(request.resource.pathId&&request.resource.pathId!==subject.pathProgramId)
   forbidden('SUBSCRIPTION_SPECIALTY_PATH_SCOPE_MISMATCH');
 const resource:AccessResourceContext={
  centerId,pathId:parseCanonicalId<'path_program'>(subject.pathProgramId)
 };
 const founder=await access.hasFounderCenterAuthority(principal,centerId);
 if(!founder){
  await access.authorizeSurface(principal,'BO',resource);
  await access.authorize(principal,method==='GET'?'membership.subscription.view':'membership.subscription.manage',resource);
 }
 if(method==='GET'){
  if(request.body!==undefined&&Object.keys(bodyObject(request.body)).length)
   invalid('SUBSCRIPTION_SPECIALTY_GET_BODY_NOT_ALLOWED');
  if(request.path.includes('?'))invalid('SUBSCRIPTION_SPECIALTY_QUERY_NOT_SUPPORTED');
  if(detail){
   if(!isCanonicalId(detail[2]!))invalid('SUBSCRIPTION_SPECIALTY_ID_INVALID');
   return {status:200,body:{data:await service.readLinkedDetail(subject,detail[2])}};
  }
  return {status:200,body:{data:await service.read(subject)}};
 }
 const body=bodyObject(request.body);
 const replay=await commandReplayEvidence({
  method,path,idempotencyKey:request.idempotencyKey,
  body:{...body,__selectedCenterId:centerId}
 });
 if(completion){
  const completionService=new SubscriptionSpecialtyCompletionService(env.DB);
  return {status:200,body:{data:await completionService.complete(
   context,principal.userId,subject,completion[2]!,body,replay)}};
 }
 return {status:201,body:{data:await service.grant(context,principal.userId,subject,body,replay)}};
}
