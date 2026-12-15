/** PAP-2865 / PAP-1676: unmounted native HO read-only Assignment projection.
 * FounderControlPlane is the only intended caller; no BO facade or writer admission.
 */
import {createRequestContext} from '../../app/request-context';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {StudentMissionAssignmentService} from '../../modules/learning-mission/application/student-mission-assignment-service';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import type {FounderRequest,FounderResponse} from './founder-transport';

type Access=Pick<AccessService,'authorizeFounderHo'|'authorize'>;
const root='learning/mission-assignments';
const detail=/^learning\/mission-assignments\/([0-9a-f-]{36})$/;
const invalid=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});};
const absent=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:'Assignment or selected Center not found',category:'not_found',httpStatus:404});};
function canonical(value:unknown,label:string){
 if(typeof value!=='string')return invalid(label+' required');
 try{return parseCanonicalId(value);}catch{return invalid(label+' invalid');}
}
function page(value:unknown,defaultValue:number,min:number,max:number){
 if(value===undefined)return defaultValue;
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)return invalid('Invalid Assignment pagination');
 return value;
}

export async function dispatchFounderMissionAssignmentRead(
 env:Env,request:FounderRequest,principal:AccessPrincipal,access:Access,
):Promise<FounderResponse|null>{
 const match=detail.exec(request.path);
 if(request.path!==root&&!match)return null;
 if(env.APP_ENV!=='staging')return absent();
 // Explicit native Founder admission; never use BO surface entitlement or support identity.
 await access.authorizeFounderHo(principal);
 if(request.method.toUpperCase()!=='GET')throw new DomainError({
  code:ErrorCode.MethodNotAllowed,message:'HO Assignment read only',category:'validation',httpStatus:405,
 });
 const raw=request.body===undefined?{}:request.body;
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return invalid('Invalid Assignment filters');
 const query=raw as Record<string,unknown>;
 const allowed=match?['centerId']:['centerId','studentId','missionId','status','limit','offset'];
 if(Object.keys(query).some(key=>!allowed.includes(key)))return invalid('Unsupported Assignment filter');
 const centerId=parseCanonicalId<'center'>(canonical(query.centerId,'centerId'));
 const assignmentId=match?canonical(match[1],'assignmentId'):null;
 const status=query.status;
 if(status!==undefined&&status!=='ASSIGNED'&&status!=='CANCELLED')return invalid('Invalid Assignment status');
 const filters:NonNullable<Parameters<StudentMissionAssignmentService['list']>[2]>={
  ...(query.studentId===undefined?{}:{studentId:canonical(query.studentId,'studentId')}),
  ...(query.missionId===undefined?{}:{missionId:canonical(query.missionId,'missionId')}),
  ...(status===undefined?{}:{status}),
  limit:page(query.limit,50,1,100),offset:page(query.offset,0,0,10000),
 };
 const ctx=createRequestContext(env.APP_ENV);
 ctx.actor={actorType:'user',actorId:principal.userId,subject:principal.externalSubject,email:principal.email};
 const service=new StudentMissionAssignmentService(env.DB,{
  async authorize(verb,actor,center){
   if(verb!=='READ'||actor!==principal.userId||center!==centerId)throw new DomainError({
    code:ErrorCode.AccessPermissionDenied,message:'Assignment read scope denied',category:'forbidden',httpStatus:403,
   });
   await access.authorize(principal,'student.mission_assignment.view',{centerId});
   const selected=await env.DB.prepare("SELECT 1 AS present FROM centers WHERE id=? AND status='active' LIMIT 1").bind(centerId).first<{present:number}>();
   if(!selected)return absent();
  },
 });
 const data=assignmentId?await service.get(ctx,centerId,assignmentId):await service.list(ctx,centerId,filters);
 if(data===null)return absent();
 return {status:200,body:{data},requestId:ctx.requestId};
}
