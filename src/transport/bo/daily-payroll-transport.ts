import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DailyPayrollService, type DailyOverrideInput } from "../../modules/workforce/application/daily-payroll-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result={status:number;body:{data:unknown}};
export async function dispatchDailyPayrollTransport(
  env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,
):Promise<Result|null>{
  const [path,queryString] = request.path.replace(/^\/+|\/+$/g,"").split("?",2);
  const collection=path==="workforce/payroll/daily";
  const detail=/^workforce\/payroll\/daily\/([0-9a-f-]{36})\/(\d{4}-\d{2}-\d{2})$/.exec(path??"");
  const overrides=/^workforce\/payroll\/daily\/([0-9a-f-]{36})\/(\d{4}-\d{2}-\d{2})\/overrides$/.exec(path??"");
  if(!collection&&!detail&&!overrides)return null;
  const query=new URLSearchParams(queryString??"");
  const body=request.body===undefined?{}:objectBody(request.body);
  const centerId=parseCanonicalId<"center">(required(body.centerId??query.get("centerId")??request.resource?.centerId));
  if(request.resource?.centerId&&centerId!==request.resource.centerId)invalid();
  const service=new DailyPayrollService(env.DB,access);
  const method=request.method.toUpperCase();
  if(collection && method==="GET"){
    const staffValue=body.staffMemberId??query.get("staffMemberId");
    const staffMemberId=staffValue===null||staffValue===undefined?undefined:
      parseCanonicalId<"staff_member">(required(staffValue));
    const page=await service.list(context,principal,{
      centerId,startDate:required(body.startDate??query.get("startDate")),
      endDate:required(body.endDate??query.get("endDate")),
      ...(staffMemberId?{staffMemberId}:{}),
      limit:integer(body.limit??query.get("limit"),50),offset:integer(body.offset??query.get("offset"),0),
    });
    return {status:200,body:{data:page}};
  }
  if(detail&&method==="GET"){
    const row=await service.get(context,principal,centerId,
      parseCanonicalId<"staff_member">(detail[1]!),detail[2]!);
    return {status:200,body:{data:row}};
  }
  if(overrides&&method==="POST"){
    const input:DailyOverrideInput={
      paidMinutes:integer(body.paidMinutes,-1),amountMinor:integer(body.amountMinor,-1),
      reason:required(body.reason),expectedVersion:integer(body.expectedVersion,-1),
      expectedBaseFingerprint:required(body.expectedBaseFingerprint),
    };
    const row=await service.override(context,principal,centerId,
      parseCanonicalId<"staff_member">(overrides[1]!),overrides[2]!,input,required(request.idempotencyKey));
    return {status:201,body:{data:row}};
  }
  invalid();
}
function objectBody(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=="object"||Array.isArray(value))invalid();
  return value as Record<string,unknown>;
}
function required(value:unknown):string{
  if(typeof value!=="string"||!value.trim())invalid();
  return value.trim();
}
function integer(value:unknown,defaultValue:number):number{
  if(value===undefined||value===null)return defaultValue;
  if(typeof value!=="number"&&typeof value!=="string")invalid();
  if(typeof value==="string"&&!/^\d{1,12}$/.test(value))invalid();
  const parsed=Number(value);
  if(!Number.isSafeInteger(parsed))invalid();
  return parsed;
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid daily payroll request",category:"validation",httpStatus:400});
}
