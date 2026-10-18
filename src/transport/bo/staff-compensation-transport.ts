import type { RequestContext } from "../../app/request-context";
import { StaffPrivateDataService } from "../../app/staff-private-data-service";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { StaffCompensationService } from "../../modules/workforce/application/staff-compensation-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

export async function dispatchStaffCompensationTransport(
  env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<{status:number;body:{data:unknown}}|null> {
  const parts=request.path.split("/").filter(Boolean);
  if(parts.length!==5&&parts.length!==6) return null;
  if(parts[0]!=="workforce"||parts[1]!=="staff-records"||parts[3]!=="private"||parts[4]!=="compensation") return null;
  const method=request.method.toUpperCase();
  if(method!=="GET"&&method!=="POST") invalid();
  if(method==="GET"&&parts.length!==5) invalid();
  const staffId=parseCanonicalId<"staff_member">(parts[2]!);
  const centerId=request.resource?.centerId?parseCanonicalId<"center">(request.resource.centerId):undefined;
  await access.authorizeSurface(principal,"BO",centerId?{centerId}:{});
  const piiEnv=env as Env&{STAFF_REGISTRATION_PII_KEY?:string};
  const privateData=new StaffPrivateDataService(env.DB,access,piiEnv.STAFF_REGISTRATION_PII_KEY,env.STAFF_DOCUMENTS);
  const service=new StaffCompensationService(env.DB,privateData,access);
  if(method==="GET") return {status:200,body:{data:await service.list(context,principal,staffId,centerId)}};
  const body=request.body;
  if(!body||typeof body!=="object"||Array.isArray(body)) invalid();
  const values=body as Record<string,unknown>;
  if(typeof values.amountMinor!=="number") invalid();
  if(parts.length===5){
    if(typeof values.effectiveFrom!=="string") invalid();
    if(values.note!==undefined&&values.note!==null&&typeof values.note!=="string") invalid();
    const result=await service.create(context,principal,staffId,{
      effectiveFrom:values.effectiveFrom,amountMinor:values.amountMinor,
      ...(values.note===undefined?{}:{note:values.note as string|null}),
    },centerId);
    return {status:201,body:{data:result}};
  }
  if(typeof values.expectedVersion!=="number") invalid();
  if(values.note!==undefined&&values.note!==null&&typeof values.note!=="string") invalid();
  const result=await service.correct(context,principal,staffId,
    parseCanonicalId<"staff_compensation">(parts[5]!),{
      amountMinor:values.amountMinor,expectedVersion:values.expectedVersion,
      ...(values.note===undefined?{}:{note:values.note as string|null}),
    },centerId);
  return {status:200,body:{data:result}};
}
function invalid():never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid compensation operation",category:"validation",httpStatus:400});
}
