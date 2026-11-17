import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PayrollPeriodService } from "../../modules/workforce/application/payroll-period-service";
import { cancellationMetadata, enrichCancellationPage } from "../../modules/workforce/application/payroll-period-cancellation-projection";
import { dispatchPayrollPeriodCancelCandidate } from "./payroll-period-cancel-candidate";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result = {status:number;body:{data:unknown}};
export async function dispatchPayrollPeriodTransport(
  env:Env,context:RequestContext,access:AccessService,
  principal:AccessPrincipal,request:BoAccessRequest
):Promise<Result|null> {
  const cancellation=await dispatchPayrollPeriodCancelCandidate(env.DB,context,access,principal,request);
  if(cancellation)return cancellation;
  const path=request.path.replace(/^\/+|\/+$/g,"");
  const [name,queryString] = path.split("?",2);
  const collection=name==="workforce/payroll/periods";
  const detail=/^workforce\/payroll\/periods\/([0-9a-f-]{36})$/.exec(name??"");
  const history=/^workforce\/payroll\/periods\/([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/history$/.exec(name??"");
  if(!collection&&!detail&&!history) return null;
  const method=request.method.toUpperCase();
  const query=new URLSearchParams(queryString??"");
  const body=request.body===undefined?{}:objectBody(request.body);
  // PAP-1998: reject ambiguous explicit scope, including duplicate identical values.
  if(query.getAll("centerId").length>1) invalid();
  const centerId=parseCanonicalId<"center">(required(body.centerId??query.get("centerId")??request.resource?.centerId));
  if(query.has("centerId")&&query.get("centerId")!==centerId) invalid();
  if(request.resource?.centerId && request.resource.centerId!==centerId) invalid();
  const service=new PayrollPeriodService(env.DB,access);
  if(history){
    if(method!=="GET"||request.body!==undefined||query.getAll("centerId").length!==1||
      query.get("centerId")!==centerId||[...query.keys()].some(k=>!["centerId","limit","offset"].includes(k))||
      query.getAll("limit").length>1||query.getAll("offset").length>1) invalid();
    return {status:200,body:{data:await service.history(principal,centerId,parseCanonicalId<"payroll_period">(history[1]!),
      numberParam(query.get("limit"),50),numberParam(query.get("offset"),0))}};
  }
  if(collection&&method==="GET") {
    const limit=numberParam(body.limit??query.get("limit"),50);
    const offset=numberParam(body.offset??query.get("offset"),0);
    return {status:200,body:{data:await enrichCancellationPage(env.DB,await service.list(principal,centerId,limit,offset))}};
  }
  if(collection&&method==="POST") {
    const row=await service.create(context,principal,centerId,fields(body),required(request.idempotencyKey));
    return {status:201,body:{data:row}};
  }
  if(detail&&method==="GET") {
    const id=parseCanonicalId<"payroll_period">(detail[1]!);
    return {status:200,body:{data:await cancellationMetadata(env.DB,await service.getForBoRead(principal,centerId,id))}};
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
  return {startDate:required(body.startDate),endDate:required(body.endDate)};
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
