import { createRequestContext } from "../../app/request-context";
import { preflightAccessRuntime } from "../../modules/access-control/application/access-runtime-preflight";
import { AccessService } from "../../modules/access-control/application/access-service";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { dispatchGardenCatalog } from "./pinoria-garden-catalog-transport";
import { dispatchHoWorldTransport } from "./pinoria-world-transport";
import { dispatchHoPersonTransport } from "./person-directory-transport";
import { dispatchHoLearningSpaceRead } from "./learning-space-read-transport";
import { dispatchHoLearningSpaceWrite } from "./learning-space-write-transport";
import { dispatchHoProductPlan } from "./product-plan-transport";
import type { BoAccessRequest, BoAccessResponse } from "../bo/bo-transport";

/** Private service binding only; BO Core API never dispatches this path. */
export async function executeHoWorldPasswordSession(env:Env,request:BoAccessRequest,token:string):Promise<BoAccessResponse>{
  const context=createRequestContext(env.APP_ENV);
  try {
    preflightAccessRuntime(env.DB,context);
    const principal=await new StaffPasswordService(env.DB,env.STAFF_PASSWORD_PEPPER??"").resolve(token);
    const access=new AccessService(env.DB);
    await access.validatePrincipal(principal);
    const actorContext={...context,actor:{actorType:"user" as const,actorId:principal.userId,subject:principal.externalSubject,email:principal.email}};
    const response=await dispatchGardenCatalog(env.DB,actorContext,access,principal,request,env.APP_ENV==="staging")
      ??await dispatchHoProductPlan(env,actorContext,access,principal,request,true)??await dispatchHoLearningSpaceWrite(env,actorContext,access,principal,request,true)??await dispatchHoLearningSpaceRead(env,actorContext,access,principal,request,true)??await dispatchHoPersonTransport(env,access,principal,request)??await dispatchHoWorldTransport(env,actorContext,access,principal,request);
    if(!response)throw new DomainError({code:ErrorCode.NotFound,message:"HO World route not found",category:"not_found",httpStatus:404});
    return{status:response.status,body:response.body,requestId:context.requestId};
  }catch(error){
    const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"HO World service unavailable",category:"internal",httpStatus:500,cause:error});
    return{status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,requestId:context.requestId}},requestId:context.requestId};
  }
}
