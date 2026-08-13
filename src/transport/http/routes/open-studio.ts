import type { RequestContext } from "../../../app/request-context";
import { RegistrationService } from "../../../modules/delivery/application/registration-service";
import { DeliveryRepository } from "../../../modules/delivery/infrastructure/d1/delivery-repository";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";

export async function openStudio(request:Request,env:Env,context:RequestContext):Promise<Response>{
  const url=new URL(request.url); const repository=new DeliveryRepository(env.DB); const now=new Date();
  if(request.method==='GET'&&url.pathname==='/v1/open-studio/sessions'){const until=new Date(now.valueOf()+60*24*60*60*1000).toISOString();return Response.json({sessions:await repository.listPublic(now.toISOString(),until)});}
  const match=/^\/v1\/open-studio\/sessions\/([^/]+)$/.exec(url.pathname);
  if(request.method==='GET'&&match){let id:string;try{id=parseCanonicalId(match[1]!);}catch{throw notFound();}const session=await repository.getPublic(id,now.toISOString());if(!session)throw notFound();return Response.json({session});}
  if(request.method==='POST'&&url.pathname==='/v1/open-studio/registrations'){
    const key=request.headers.get('idempotency-key');if(!key)throw invalid();
    const contentLength=Number(request.headers.get('content-length'));if(!Number.isFinite(contentLength)||contentLength<=0||contentLength>16_384)throw invalid();
    const body=await request.json().catch(()=>null) as Record<string,unknown>|null;if(!body||typeof body.sessionId!=='string'||typeof body.contactName!=='string'||typeof body.phone!=='string'||typeof body.childName!=='string')throw invalid();
    let authenticatedParentId;const authorization=request.headers.get('authorization');if(authorization?.startsWith('Bearer '))authenticatedParentId=(await new ParentAuthService(env.DB).authenticate(authorization.slice(7))).parentId;
    const canonicalStudentId=typeof body.canonicalStudentId==='string'?parseCanonicalId<"student">(body.canonicalStudentId):undefined;
    const result=await new RegistrationService(env.DB).submit(context,{sessionId:parseCanonicalId<"session">(body.sessionId),contactName:body.contactName,phone:body.phone,childName:body.childName,...(typeof body.email==='string'?{email:body.email}:{}),...(typeof body.childDateOfBirth==='string'?{childDateOfBirth:body.childDateOfBirth}:{}),...(authenticatedParentId?{authenticatedParentId}:{}),...(canonicalStudentId?{canonicalStudentId}:{})},key,now);
    return Response.json({registration:result},{status:201,headers:{'cache-control':'no-store'}});
  }
  throw notFound();
}
function invalid():DomainError{return new DomainError({code:ErrorCode.InvalidInput,message:"The request contains invalid data",category:"validation",httpStatus:400});}function notFound():DomainError{return new DomainError({code:ErrorCode.NotFound,message:"The requested resource was not found",category:"not_found",httpStatus:404});}
