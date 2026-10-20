import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { StaffExtraTimeRequestService } from "../../modules/workforce/application/staff-extra-time-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { DayOfLearningRequest } from "./day-of-learning-transport";

type Result={status:number;body:{data:unknown}};
export async function dispatchTosExtraTimeRequest(
  env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,
  request:DayOfLearningRequest,
):Promise<Result|null>{
  const [path,queryString]=request.path.replace(/^\/+|\/+$/g,"").split("?",2);
  if(path!=="workforce/payroll/extra-time")return null;
  const body=request.body===undefined?{}:objectBody(request.body);
  const q=new URLSearchParams(queryString??"");
  const centerId=parseCanonicalId<"center">(required(body.centerId??q.get("centerId")));
  const service=new StaffExtraTimeRequestService(env.DB,access);
  const method=request.method.toUpperCase();
  if(method==="GET"){
    const date=body.workDate??q.get("workDate");
    return {status:200,body:{data:await service.list(principal,centerId,
      date===null||date===undefined?undefined:required(date),
      int(body.limit??q.get("limit"),50),int(body.offset??q.get("offset"),0))}};
  }
  if(method==="POST"){
    const result=await service.create(context,principal,{
      centerId,assignmentId:parseCanonicalId<"shift_assignment">(required(body.assignmentId)),
      workDate:required(body.workDate),startAt:required(body.startAt),
      endAt:required(body.endAt),reason:required(body.reason),
    },required(request.idempotencyKey));
    return {status:201,body:{data:result}};
  }
  invalid();
}
function objectBody(x:unknown):Record<string,unknown>{
  if(!x||typeof x!=="object"||Array.isArray(x))invalid();
  return x as Record<string,unknown>;
}
function required(x:unknown):string{
  if(typeof x!=="string"||!x.trim())invalid();
  return x.trim();
}
function int(x:unknown,otherwise:number):number{
  if(x===null||x===undefined)return otherwise;
  if(typeof x!=="string"&&typeof x!=="number")invalid();
  if(typeof x==="string"&&!/^\d{1,8}$/.test(x))invalid();
  const value=Number(x);
  if(!Number.isSafeInteger(value))invalid();
  return value;
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid TOS extra-time request",category:"validation",httpStatus:400});
}
