// PAP-2098: scoped existing private access-admin transport, never a generic grant API.
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { CUTOVER_POLICY, currentCutoverAdmission, requireReviewedCutoverAdmission, type CutoverBinding } from "../../modules/access-control/application/custom-attribute-cutover/admission";
import { previewCutover, executeAdmittedCutoverCandidate } from "../../modules/access-control/application/custom-attribute-cutover/pap2098-custom-attribute-cutover-executor";
import type { BoAccessRequest } from "./bo-transport";
export async function dispatchCustomAttributeCutover(db: D1Database | undefined, context: RequestContext,
  access: AccessService, principal: AccessPrincipal, request: BoAccessRequest, path: string, bindings?: CutoverBinding) {
  if(path!=="access/custom-attribute-cutover/preview"&&path!=="access/custom-attribute-cutover/execute")return null;
  if(!db||context.environment!=="staging"||principal.externalProvider==="support"||context.actor?.actorType!=="user"||context.actor.support){
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staging authenticated Founder required",category:"forbidden",httpStatus:403});
  }
  await access.authorizeFounderHo(principal);
  if(path.endsWith("/preview")&&request.method==="GET"&&request.body===undefined){
    return {status:200,body:{data:await previewCutover(db,context,principal)}};
  }
  const body=request.body;
  if(path.endsWith("/execute")&&request.method==="POST"&&body&&typeof body==="object"&&!Array.isArray(body)
    &&Object.keys(body).length===2&&"policy" in body&&body.policy===CUTOVER_POLICY&&"digest" in body){
    const admission=requireReviewedCutoverAdmission(context,principal,body.digest,currentCutoverAdmission(bindings),new Date().toISOString());
    return {status:200,body:{data:await executeAdmittedCutoverCandidate(db,context,principal,admission.digest,admission)}};
  }
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact cutover command required",category:"validation",httpStatus:400});
}
