import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { BoExtraTimeReviewService, type ExtraTimeReviewInput } from "../../modules/workforce/application/bo-extra-time-review-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result={status:number;body:{data:unknown}};
export async function dispatchBoExtraTimeReview(
  env:Env,context:RequestContext,access:AccessService,
  principal:AccessPrincipal,request:BoAccessRequest,
):Promise<Result|null>{
  const [path,qs]=request.path.replace(/^\/+|\/+$/g,"").split("?",2);
  const collection=path==="workforce/payroll/extra-time/reviews";
  const detail=/^workforce\/payroll\/extra-time\/reviews\/([0-9a-f-]{36})$/.exec(path??"");
  const decide=/^workforce\/payroll\/extra-time\/reviews\/([0-9a-f-]{36})\/decision$/.exec(path??"");
  if(!collection&&!detail&&!decide)return null;
  const params=new URLSearchParams(qs??"");
  const body=request.body===undefined?{}:objectBody(request.body);
  const centerId=parseCanonicalId<"center">(required(body.centerId??params.get("centerId")??request.resource?.centerId));
  if(request.resource?.centerId&&centerId!==request.resource.centerId)invalid();
  const service=new BoExtraTimeReviewService(env.DB,access);
  const method=request.method.toUpperCase();
  if(collection&&method==="GET"){
    const filter=body.status??params.get("status");
    const status=filter===null||filter===undefined?undefined:required(filter);
    const page=await service.list(context,principal,centerId,
      required(body.startDate??params.get("startDate")),
      required(body.endDate??params.get("endDate")),
      status as Parameters<BoExtraTimeReviewService["list"]>[5],
      integer(body.limit??params.get("limit"),50),integer(body.offset??params.get("offset"),0));
    return {status:200,body:{data:page}};
  }
  if(detail&&method==="GET"){
    return {status:200,body:{data:await service.get(context,principal,centerId,detail[1]!)}};
  }
  if(decide&&method==="POST"){
    const type=required(body.decision);
    if(type!=="APPROVED"&&type!=="REJECTED")invalid();
    const input:ExtraTimeReviewInput={
      centerId,requestId:decide[1]!,decision:type,reason:required(body.reason),
      ...(body.approvedStartAt!==undefined?{approvedStartAt:required(body.approvedStartAt)}:{}),
      ...(body.approvedEndAt!==undefined?{approvedEndAt:required(body.approvedEndAt)}:{}),
    };
    const result=await service.decide(context,principal,input,required(request.idempotencyKey));
    return {status:201,body:{data:result}};
  }
  invalid();
}
function objectBody(raw:unknown):Record<string,unknown>{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))invalid();
  return raw as Record<string,unknown>;
}
function required(value:unknown):string{
  if(typeof value!=="string"||!value.trim())invalid();
  return value.trim();
}
function integer(value:unknown,fallback:number):number{
  if(value===null||value===undefined)return fallback;
  if(typeof value==="string"&&!/^\d{1,12}$/.test(value))invalid();
  if(typeof value!=="number"&&typeof value!=="string")invalid();
  const x=Number(value);if(!Number.isSafeInteger(x))invalid();return x;
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid extra-time review request",
    category:"validation",httpStatus:400});
}
