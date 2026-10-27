import type { RequestContext } from "../../app/request-context";
import { StaffPrivateDataService } from "../../app/staff-private-data-service";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { StaffCompensationService } from "../../modules/workforce/application/staff-compensation-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

/**
 * BO is a read-only consumer of private compensation history.
 * Salary-rate create/correct authority belongs to HO (PAP-996), even when
 * a BO principal also has a broad Staff or compensation entitlement.
 */
export async function dispatchStaffCompensationTransport(
  env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<{status:number;body:{data:unknown}}|null> {
  const parts=request.path.split("/").filter(Boolean);
  if(parts.length!==5&&parts.length!==6) return null;
  if(parts[0]!=="workforce"||parts[1]!=="staff-records"||parts[3]!=="private"||parts[4]!=="compensation") return null;
  const method=request.method.toUpperCase();
  // Deny at the transport boundary, BEFORE actor grants, body parsing or D1 reads.
  // No BO permission combination may turn this into a salary-rate write route.
  if(method==="POST") throw new DomainError({
    code:ErrorCode.AccessPermissionDenied,
    message:"Staff compensation rate mutations are HO-only",
    category:"forbidden",
    httpStatus:403,
  });
  if(method!=="GET"||parts.length!==5) invalid();
  const staffId=parseCanonicalId<"staff_member">(parts[2]!);
  const centerId=request.resource?.centerId?parseCanonicalId<"center">(request.resource.centerId):undefined;
  await access.authorizeSurface(principal,"BO",centerId?{centerId}:{});
  const piiEnv=env as Env&{STAFF_REGISTRATION_PII_KEY?:string};
  const privateData=new StaffPrivateDataService(env.DB,access,piiEnv.STAFF_REGISTRATION_PII_KEY,env.STAFF_DOCUMENTS);
  const service=new StaffCompensationService(env.DB,privateData,access);
  return {status:200,body:{data:await service.list(context,principal,staffId,centerId)}};
}
function invalid():never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid compensation operation",category:"validation",httpStatus:400});
}
