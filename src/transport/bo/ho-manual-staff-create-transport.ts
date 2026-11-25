// PAP-2358 · HO Manual Staff Creation / WFM-STAFF.
// Private exact command; actual session provenance is passed by existing BO RPC, not the caller.
import type { RequestContext } from "../../app/request-context";
import { ManualStaffRecordService, type ManualStaffRecordResult } from "../../app/manual-staff-record-service";
import type { ManualStaffLoginPolicy } from "../../app/manual-staff-account";
import { readManualStaffLoginPolicy } from "../../app/manual-staff-login-policy";
import { normalizeManualStaffCreateIntent } from "../../app/manual-staff-create-intent";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { BoAccessRequest } from "./bo-transport";

type Authority=Pick<AccessService,"authorizeSurface"|"authorizeFounderHo">;
type Command=Pick<ManualStaffRecordService,"execute">;
export async function dispatchHoManualStaffCreate(
  context:RequestContext, access:Authority, principal:AccessPrincipal,
  request:BoAccessRequest, passwordSession:boolean, service:Command,
):Promise<{status:201;body:{data:ManualStaffRecordResult}}|null>{
  if(request.path.replace(/^\/+|\/+$/g,"")!=="ho/workforce/manual-staff/create")return null;
  if(context.environment!=="staging"||!passwordSession||principal.externalProvider!=="local_password")
    throw new DomainError({code:ErrorCode.NotFound,message:"Manual Staff operation not found",category:"not_found",httpStatus:404});
  await access.authorizeSurface(principal,"BO",{});
  await access.authorizeFounderHo(principal);
  if(request.method!=="POST")
    throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Manual Staff creation requires POST",category:"validation",httpStatus:405});
  if(request.resource!==undefined||typeof request.idempotencyKey!=="string"||!request.idempotencyKey.trim()||request.idempotencyKey.length>200)
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact command and Idempotency-Key required",category:"validation",httpStatus:400});
  const data=await service.execute(context,principal,request.body,request.idempotencyKey);
  return {status:201,body:{data}};
}
// Explicit server-owned login policy only; never derives a role from incoming body.
export function createHoManualStaffCommand(db:D1Database,policy?:ManualStaffLoginPolicy):Command {
  return new ManualStaffRecordService(db,undefined,policy);
}

// PAP-2358: candidate factory for separately admitted Staging login provisioning.
// The mounted default factory above remains record-only until a verified Role handoff.
// Dispatch checks actual password-session/Founder provenance before execute is reached.
export function createHoManualStaffResolvedCommand(db:D1Database,options:{admitted:boolean;pepper:string|undefined}):Command{
  return {async execute(context,principal,input,key){
    const intent=normalizeManualStaffCreateIntent(input);
    const policy=intent.login&&context.environment==="staging"&&principal.externalProvider==="local_password"
      ?await readManualStaffLoginPolicy(db,options.admitted,options.pepper):undefined;
    return new ManualStaffRecordService(db,undefined,policy).execute(context,principal,input,key);
  }};
}
