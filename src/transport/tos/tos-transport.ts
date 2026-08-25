import {createRequestContext} from "../../app/request-context";
import {AccessService} from "../../modules/access-control/application/access-service";
import {preflightAccessRuntime} from "../../modules/access-control/application/access-runtime-preflight";
import type {VerifiedAccessIdentity} from "../../modules/access-control/domain/types";
import {ArrivalDeskService} from "../../modules/participation/application/arrival-desk-service";
import {WorkforceStaffMemberAccessProofProvider} from "../../modules/workforce/application/staff-member-access-proof-provider";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import {dispatchDayOfLearningTransport,type DayOfLearningRequest} from "./day-of-learning-transport";

export type TosLearningRequest=DayOfLearningRequest;
export interface TosLearningResponse{status:number;body:unknown;requestId:string}

export async function executeTosLearningRequest(env:Env,request:TosLearningRequest,identity:VerifiedAccessIdentity):Promise<TosLearningResponse>{
  const context=createRequestContext(env.APP_ENV);
  try{
    await preflightAccessRuntime(env.DB,context);
    const access=new AccessService(env.DB),principal=await access.resolvePrincipal(identity);
    const proof=principal.staffMemberId?await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(principal.staffMemberId):null;
    await access.authorizeSurface(principal,"TOS",principal.staffMemberId?{targetStaffMemberId:principal.staffMemberId}:{},proof);
    const path=request.path.replace(/^\/+|\/+$/g,"");
    if(request.method.toUpperCase()==="GET"&&path==="arrival-desk"){
      const body=objectBody(request.body),centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"student.arrival.manage",{centerId});
      return{status:200,body:{data:await new ArrivalDeskService(env.DB).project(centerId,requiredString(body.localDate))},requestId:context.requestId};
    }
    const result=await dispatchDayOfLearningTransport(env,{...context,actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject,email:principal.email}},access,principal,request,"TOS");
    if(!result)notFound();
    return{status:result.status,body:result.body,requestId:context.requestId};
  }catch(error){
    const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"TOS day-of learning operation failed",category:"internal",httpStatus:500,cause:error});
    return{status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,details:failure.details,requestId:context.requestId}},requestId:context.requestId};
  }
}
function objectBody(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function requiredString(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"TOS day-of learning operation not found",category:"not_found",httpStatus:404});}
