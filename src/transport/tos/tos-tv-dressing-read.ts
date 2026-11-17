/** PAP-2041 / PAP-650: explicitly admitted read-only Dressing Avatar projection.
 * Only this logical TV route, never arbitrary Self, inventory, or raw asset reads.
 */
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { StaffMemberAccessProof } from "../../modules/workforce/domain/staff-member";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { PinoriaDressingAvatarReadService } from "../../modules/pinoria/application/pinoria-dressing-avatar-read-service";
import { PinoriaTvProjectionPolicyService } from "../../modules/pinoria/application/pinoria-tv-projection-policy-service";
import { PinoriaTvLogicalVisibilityService } from "../../modules/pinoria/application/pinoria-tv-logical-visibility-service";
import { readHouseAmbientInstance } from "../../modules/pinoria/application/pinoria-tv-published-policy-read";
import { parseHouseAmbientInstanceRef } from "../../modules/pinoria/domain/house-ambient-instance-ref";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { TosLearningRequest } from "./tos-transport";

export const DRESSING_READ_PATH = "pinoria/tv-policies/house-ambient/dressing";
const denied = (): never => { throw new DomainError({
  code: ErrorCode.AccessPermissionDenied, message: "Dressing Avatar viewer not authorized",
  category: "forbidden", httpStatus: 403,
}); };
const invalid = (): never => { throw new DomainError({
  code: ErrorCode.InvalidInput, message: "Exact selected Center, House Ambient Policy and Visit required",
  category: "validation", httpStatus: 400,
}); };
export async function dispatchTosTvDressingRead(
  env: Env, access: Pick<AccessService,"authorizeSurface"|"authorize">,
  principal: AccessPrincipal, request: TosLearningRequest,
  proof: StaffMemberAccessProof | null, support: boolean,
): Promise<{status:number;body:unknown}|null> {
  if (request.path.replace(/^\/+|\/+$/g,"") !== DRESSING_READ_PATH) return null;
  if (request.method.toUpperCase() !== "GET") throw new DomainError({
    code: ErrorCode.MethodNotAllowed, message: "Dressing Avatar is read only",
    category:"validation", httpStatus:405,
  });
  if (support || !principal.staffMemberId || !proof?.active ||
      proof.staffMemberId !== principal.staffMemberId) return denied();
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) return invalid();
  const q=request.body as Record<string,unknown>;
  if (Object.keys(q).length!==3 || typeof q.centerId!=="string" || typeof q.visitId!=="string" ||
      typeof q.policyRef!=="string" || !isCanonicalId(q.centerId) || !isCanonicalId(q.visitId)) return invalid();
  const instance=parseHouseAmbientInstanceRef(q.policyRef);
  if (!instance) return invalid();
  const centerId=parseCanonicalId<"center">(q.centerId),visitId=parseCanonicalId<"student_visit">(q.visitId);
  if (instance.centerId!==centerId) return denied();
  const staffId=principal.staffMemberId,policyRef=q.policyRef;
  const staffProofs=new WorkforceStaffMemberAccessProofProvider(env.DB);
  const policies=new PinoriaTvProjectionPolicyService(env.DB);
  const visibility=new PinoriaTvLogicalVisibilityService(env.DB);
  const service=new PinoriaDressingAvatarReadService(env.DB,env.MEDIA);
  const scope={centerId,visitId};
  const authorize=async (actual: Readonly<typeof scope>):Promise<void>=>{
    if (actual.centerId!==centerId || actual.visitId!==visitId) return denied();
    const currentProof=await staffProofs.getProof(staffId);
    if (!currentProof?.active || currentProof.staffMemberId!==staffId) return denied();
    await access.authorizeSurface(principal,"TOS",{centerId},currentProof);
    await access.authorize(principal,"pinoria.tv.published.view",{centerId});
    await access.authorize(principal,"pinoria.tv.dressing.view",{centerId});
    const policy=await readHouseAmbientInstance(policies,visibility,policyRef,centerId);
    const arrival=policy.configuration.events.ARRIVAL;
    // Dressing is a sub-scene of Arrival, not the withdrawn commerce QUICK_CHOICE.
    if (!arrival.enabled || (policy.configuration.quietMode && arrival.suppressInQuietMode)) return denied();
  };
  const items=await service.read(scope,authorize);
  return {status:200,body:{data:{centerId,policyRef,visitId,items}}};
}
