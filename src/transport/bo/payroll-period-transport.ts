import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PayrollPeriodService } from "../../modules/workforce/application/payroll-period-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result = {status:number;body:{data:unknown}};
export async function dispatchPayrollPeriodTransport(
  env:Env,context:RequestContext,access:AccessService,
  principal:AccessPrincipal,request:BoAccessRequest
):Promise<Result|null> {
  const path=request.path.replace(/^\/+|\/+$/g,"");
  const [name,queryString] = path.split("?",2);
  const collection=name==="workforce/payroll/periods";
  const detail=/^workforce\/payroll\/periods\/([0-9a-f-]{36})$/.exec(name??"");
  if(!collection&&!detail) return null;
  const method=request.method.toUpperCase();
  const query=new URLSearchParams(queryString??"");
  const body=request.body===undefined?{}:objectBody(request.body);
  const centerId=parseCanonicalId<"center">(required(body.centerId??query.get("centerId")??request.resource?.centerId));
  if(request.resource?.centerId && request.resource.centerId!==centerId) invalid();
  const service=new PayrollPeriodService(env.DB,access);
  if(collection&&method==="GET") {
    const limit=numberParam(body.limit??query.get("limit"),50);
    const offset=numberParam(body.offset??query.get("offset"),0);
    return {status:200,body:{data:await service.list(principal,centerId,limit,offset)}};
  }
  if(collection&&method==="POST") {
    const row=await service.create(context,principal,centerId,fields(body),required(request.idempotencyKey));
    return {status:201,body:{data:row}};
  }
  if(detail&&method==="GET") {
    const id=parseCanonicalId<"payroll_period">(detail[1]!);
    return {status:200,body:{data:await service.getForBoRead(principal,centerId,id)}};
  }
  if(detail&&method==="PATCH") {
    const id=parseCanonicalId<"payroll_period">(detail[1]!);
    const row=await service.edit(context,principal,centerId,id,fields(body),numberParam(body.expectedVersion,-1));
    return {status:200,body:{data:row}};
  }
  invalid();
}
function objectBody(value:unknown):Record<string,unknown> {
  if(!value||typeof value!=="object"||Array.isArray(value)) invalid();
  return value as Record<string,unknown>;
}
function required(value:unknown):string {
  if(typeof value!=="string"||!value.trim()) invalid();
  return value.trim();
}
function fields(body:Record<string,unknown>) {
  return {name:required(body.name),startDate:required(body.startDate),endDate:required(body.endDate)};
}
function numberParam(value:unknown,fallback:number):number {
  if(value===undefined||value===null) return fallback;
  if(typeof value==="string" && !/^\d{1,8}$/.test(value)) invalid();
  if(typeof value!=="string" && typeof value!=="number") invalid();
  const parsed=Number(value);
  if(!Number.isSafeInteger(parsed)) invalid();
  return parsed;
}
function invalid():never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid payroll period request",category:"validation",httpStatus:400});
}
