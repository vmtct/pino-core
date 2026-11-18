import { createRequestContext } from "../../app/request-context";
import { preflightAccessRuntime } from "../../modules/access-control/application/access-runtime-preflight";
import { AccessService } from "../../modules/access-control/application/access-service";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import {dispatchHoPlsWishConfig} from "./pls-wish-config-transport";
import { dispatchPinoriaItemTransport } from "./pinoria-item-transport";
import type { BoAccessRequest, BoAccessResponse } from "../bo/bo-transport";

/** Private service binding only; BO Core API never dispatches this path. */
export async function executeHoPinoriaItemPasswordSession(env:Env,request:BoAccessRequest,token:string):Promise<BoAccessResponse>{
  const context=createRequestContext(env.APP_ENV);
  try {
    preflightAccessRuntime(env.DB,context);
    const principal=await new StaffPasswordService(env.DB,env.STAFF_PASSWORD_PEPPER??"").resolve(token);
    const access=new AccessService(env.DB);
    await access.validatePrincipal(principal);
    const actorContext={...context,actor:{actorType:"user" as const,actorId:principal.userId,subject:principal.externalSubject,email:principal.email}};
    const response=await dispatchHoPlsWishConfig(env,actorContext,access,principal,request)??await dispatchPinoriaItemTransport(env,actorContext,access,principal,request);
    if(!response)throw new DomainError({code:ErrorCode.NotFound,message:"HO Item route not found",category:"not_found",httpStatus:404});
    return{status:response.status,body:response.body,requestId:context.requestId};
  }catch(error){
    const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"HO Item service unavailable",category:"internal",httpStatus:500,cause:error});
    return{status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,requestId:context.requestId}},requestId:context.requestId};
  }
}
