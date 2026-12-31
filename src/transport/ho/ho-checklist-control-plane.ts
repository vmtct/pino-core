/** PAP-2439: private HO Checklist password-session boundary. */
import {shiftChecklist} from "./shift-checklist";
import {createRequestContext} from "../../app/request-context";
import {AccessService} from "../../modules/access-control/application/access-service";
import {StaffPasswordService} from "../../modules/access-control/application/staff-password-service";
import {preflightAccessRuntime} from "../../modules/access-control/application/access-runtime-preflight";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {dispatchChecklistConfiguration} from "../bo/checklist-configuration-transport";
import type {BoAccessRequest,BoAccessResponse} from "../bo/bo-transport";

export async function executeHoChecklistPasswordSession(env:Env,request:BoAccessRequest,token:string):Promise<BoAccessResponse>{
 const context=createRequestContext(env.APP_ENV);
 try{
  if(context.environment!=="development"&&context.environment!=="staging")throw new DomainError({code:ErrorCode.NotFound,message:"Checklist operation not found",category:"not_found",httpStatus:404});
  preflightAccessRuntime(env.DB,context);
  const principal=await new StaffPasswordService(env.DB,env.STAFF_PASSWORD_PEPPER??"").resolve(token);
  const access=new AccessService(env.DB);
  await access.validatePrincipal(principal);
  const actorContext={...context,actor:{actorType:"user" as const,actorId:principal.userId,subject:principal.externalSubject,email:principal.email}};
  if(request.path==="ho/checklist/shifts")return {...await shiftChecklist(env,actorContext,principal,request),requestId:context.requestId};
  const response=await dispatchChecklistConfiguration(env,actorContext,access,principal,request,"HO",true);
  if(!response)throw new DomainError({code:ErrorCode.NotFound,message:"Checklist operation not found",category:"not_found",httpStatus:404});
  return {...response,requestId:context.requestId};
 }catch(error){
  const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"HO Checklist service unavailable",category:"internal",httpStatus:500,cause:error});
  return {status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,requestId:context.requestId}},requestId:context.requestId};
 }
}
