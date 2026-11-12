/** PAP-1751 / PNR-TV: authenticated Staff-only Center-filtered TV metadata, never Viewer. */
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {StaffMemberAccessProof} from "../../modules/workforce/domain/staff-member";
import {PinoriaTvLogicalVisibilityService,canonicalCenter} from "../../modules/pinoria/application/pinoria-tv-logical-visibility-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {TosLearningRequest} from "./tos-transport";

const invalid=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});};
export async function dispatchTosTvLogicalVisibility(
 env:Env,access:Pick<AccessService,"authorizeSurface"|"authorize">,
 principal:AccessPrincipal,request:TosLearningRequest,proof:StaffMemberAccessProof|null,
):Promise<{status:number;body:unknown}|null>{
 if(request.path.replace(/^\/+|\/+$/g,"")!=="pinoria/tv-policies/visible")return null;
 if(request.method.toUpperCase()!=="GET")throw new DomainError({
  code:ErrorCode.MethodNotAllowed,message:"TV visibility metadata is read only on TOS",category:"validation",httpStatus:405});
 if(!principal.staffMemberId||!proof||!proof.active||proof.staffMemberId!==principal.staffMemberId)
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Active Staff identity required",category:"forbidden",httpStatus:403});
 const body=request.body;
 if(!body||typeof body!=="object"||Array.isArray(body))return invalid("Center context required");
 const query=body as Record<string,unknown>;
 if(Object.keys(query).length!==1||typeof query.centerId!=="string")return invalid("Only selected Center ID is permitted");
 const centerId=canonicalCenter(query.centerId);
 // Both surface and separate feature permission must match selected Center.
 await access.authorizeSurface(principal,"TOS",{centerId},proof);
 await access.authorize(principal,"pinoria.tv.visibility.list",{centerId});
 const data=await new PinoriaTvLogicalVisibilityService(env.DB).listForCenter(centerId);
 return {status:200,body:{data:{centerId,policies:data}}};
}
