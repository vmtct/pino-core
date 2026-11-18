import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PayrollAdjustmentService } from "../../modules/workforce/application/payroll-adjustment-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result={status:number;body:{data:unknown}};
const route=/^workforce\/payroll\/periods\/([0-9a-f-]{36})\/staff\/([0-9a-f-]{36})\/adjustments$/;
export async function dispatchPayrollAdjustmentTransport(env:Env,context:RequestContext,
 access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
 const [name,qs]=request.path.replace(/^\/+|\/+$/g,"").split("?",2);
 const matched=route.exec(name??"");
 if(!matched)return null;
 const query=new URLSearchParams(qs??"");
 const body=request.body===undefined?{}:objectBody(request.body);
 const centerId=parseCanonicalId<"center">(required(body.centerId??query.get("centerId")??request.resource?.centerId));
 if(request.resource?.centerId&&request.resource.centerId!==centerId)invalid();
 const periodId=parseCanonicalId<"payroll_period">(matched[1]!);
 const staffId=parseCanonicalId<"staff_member">(matched[2]!);
 const service=new PayrollAdjustmentService(env.DB,access);
 if(request.method.toUpperCase()==="GET")
  return {status:200,body:{data:await service.list(principal,centerId,periodId,staffId)}};
 if(request.method.toUpperCase()==="POST"){
  const amount=body.amountMinor;
  if(typeof amount!=="number")invalid();
  const category=body.category===undefined||body.category===null?null:required(body.category);
  const reversal=body.reversesAdjustmentId===undefined||body.reversesAdjustmentId===null
   ?null:parseCanonicalId<"payroll_adjustment">(required(body.reversesAdjustmentId));
  return {status:201,body:{data:await service.add(context,principal,centerId,
    periodId,staffId,amount,required(body.reason),category,
    required(request.idempotencyKey),reversal,body.expectedFingerprint===undefined?undefined:required(body.expectedFingerprint))}};
 }
 invalid();
}
function objectBody(v:unknown):Record<string,unknown>{
 if(!v||typeof v!=="object"||Array.isArray(v))invalid();
 return v as Record<string,unknown>;
}
function required(v:unknown):string{
 if(typeof v!=="string"||!v.trim())invalid();
 return v.trim();
}
function invalid():never{
 throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid payroll adjustment request",
  category:"validation",httpStatus:400});
}