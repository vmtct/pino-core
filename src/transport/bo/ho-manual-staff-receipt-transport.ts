import {admitsHoM11Compatibility} from "../ho/m11-production-compatibility";
// PAP-2358 · WFM-STAFF. Private unmounted historical receipt route.
import type { RequestContext } from "../../app/request-context";
import { ManualStaffReceiptReadService, type ManualStaffReadback } from "../../app/manual-staff-receipt-read-service";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { BoAccessRequest } from "./bo-transport";
type Authority=Pick<AccessService,"authorizeSurface"|"authorizeFounderHo">;
type Reader=Pick<ManualStaffReceiptReadService,"read">;
export async function dispatchHoManualStaffReceipt(
  context:RequestContext,access:Authority,principal:AccessPrincipal,request:BoAccessRequest,passwordSession:boolean,service:Reader,trustedEnv?:unknown
):Promise<{status:200;body:{data:ManualStaffReadback}}|null>{
  if(request.path.replace(/^\/+|\/+$/g,"")!=="ho/workforce/manual-staff/create/receipt")return null;
  if(!admitsHoM11Compatibility(context,principal,passwordSession,trustedEnv))
    throw new DomainError({code:ErrorCode.NotFound,message:"Manual Staff operation not found",category:"not_found",httpStatus:404});
  await access.authorizeSurface(principal,"BO",{});
  await access.authorizeFounderHo(principal);
  if(request.method!=="POST")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Manual Staff receipt requires POST",category:"validation",httpStatus:405});
  const body=request.body;
  if(request.resource!==undefined||typeof request.idempotencyKey!=="string"||!request.idempotencyKey.trim()||request.idempotencyKey.length>200||
    !body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==1||!Object.hasOwn(body,"centerId"))
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact receipt Center and Idempotency-Key required",category:"validation",httpStatus:400});
  const data=await service.read(principal,(body as Record<string,unknown>).centerId,request.idempotencyKey);
  return {status:200,body:{data}};
}
export function createHoManualStaffReceiptReader(db:D1Database):Reader{return new ManualStaffReceiptReadService(db);}
