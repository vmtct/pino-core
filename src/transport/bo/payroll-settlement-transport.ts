import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PayrollSettlementService } from "../../modules/workforce/application/payroll-settlement-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result = {status:number;body:{data:unknown}};
const uuid="[0-9a-f-]{36}";
const periodCollection=new RegExp("^workforce/payroll/periods/("+uuid+")/settlements$");
const staffPreview=new RegExp("^workforce/payroll/periods/("+uuid+")/staff/("+uuid+")/preview$");
const staffFinalize=new RegExp("^workforce/payroll/periods/("+uuid+")/staff/("+uuid+")/finalize$");
const paidRoute=new RegExp("^workforce/payroll/settlements/("+uuid+")/paid$");

export async function dispatchPayrollSettlementTransport(
  env:Env, context:RequestContext,access:AccessService,
  principal:AccessPrincipal,request:BoAccessRequest,
):Promise<Result|null>{
  const [name,queryString]=request.path.replace(/^\/+|\/+$/g,"").split("?",2);
  const period=periodCollection.exec(name??"");
  const preview=staffPreview.exec(name??"");
  const finalize=staffFinalize.exec(name??"");
  const paid=paidRoute.exec(name??"");
  if(!period&&!preview&&!finalize&&!paid)return null;
  const query=new URLSearchParams(queryString??"");
  const body=request.body===undefined?{}:objectBody(request.body);
  const centerId=parseCanonicalId<"center">(required(body.centerId??query.get("centerId")??request.resource?.centerId));
  if(request.resource?.centerId&&request.resource.centerId!==centerId)invalid();
  const service=new PayrollSettlementService(env.DB,access);
  const method=request.method.toUpperCase();
  if(period&&method==="GET"){
    const id=parseCanonicalId<"payroll_period">(period[1]!);
    return {status:200,body:{data:await service.periodAggregate(principal,centerId,id)}};
  }
  if(preview&&method==="GET"){
    const periodId=parseCanonicalId<"payroll_period">(preview[1]!);
    const staffId=parseCanonicalId<"staff_member">(preview[2]!);
    return {status:200,body:{data:await service.preview(context,principal,centerId,periodId,staffId)}};
  }
  if(finalize&&method==="POST"){
    const periodId=parseCanonicalId<"payroll_period">(finalize[1]!);
    const staffId=parseCanonicalId<"staff_member">(finalize[2]!);
    return {status:201,body:{data:await service.finalize(context,principal,centerId,
      periodId,staffId,required(body.expectedFingerprint),warningList(body.acknowledgedWarnings),
      required(request.idempotencyKey))}};
  }
  if(paid&&method==="POST"){
    const id=parseCanonicalId<"payroll_staff_settlement">(paid[1]!);
    return {status:201,body:{data:await service.markPaid(context,principal,centerId,id,
      required(body.paymentDate),required(body.paymentReference),
      required(request.idempotencyKey))}};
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
function warningList(value:unknown):string[]{
  if(!Array.isArray(value)||value.some(x=>typeof x!=="string"))invalid();
  return value as string[];
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid payroll settlement request",
    category:"validation",httpStatus:400});
}
