import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PayrollPeriodCancellationService} from "../../modules/workforce/application/payroll-period-cancellation-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";

/** PAP-1990 / PAP-1956: exact cancellation route mounted after MIG-0182 admission. */
export async function dispatchPayrollPeriodCancelCandidate(
 db:D1Database,ctx:RequestContext,access:Pick<AccessService,"authorizeSurface"|"authorize">,
 principal:AccessPrincipal,request:BoAccessRequest){
 const [name,queryString,...extra]=request.path.split("?");
 const match=/^workforce\/payroll\/periods\/([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/cancel$/.exec(name??"");
 if(!match)return null;
 if(request.method!=="POST")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"POST required",category:"validation",httpStatus:405});
 const query=new URLSearchParams(queryString??"");
 const center=query.get("centerId"),body=request.body;
 if(extra.length||!center||!isCanonicalId(center)||query.getAll("centerId").length!==1||
  [...query.keys()].some(k=>k!=="centerId")||request.resource?.centerId!==center||
  !body||typeof body!=="object"||Array.isArray(body))invalid();
 const input=body as Record<string,unknown>;
 if(Object.keys(input).some(k=>k!=="centerId"&&k!=="expectedVersion")||input.centerId!==center||
  typeof input.expectedVersion!=="number"||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||
  typeof request.idempotencyKey!=="string"||!/^[A-Za-z0-9._:-]{8,160}$/.test(request.idempotencyKey))invalid();
 const data=await new PayrollPeriodCancellationService(db,access).cancel(ctx,principal,
  parseCanonicalId<"center">(center),parseCanonicalId<"payroll_period">(match[1]!),input.expectedVersion,request.idempotencyKey);
 return {status:200,body:{data}};
}
function invalid():never{
 throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid payroll period cancellation request",category:"validation",httpStatus:400});
}
