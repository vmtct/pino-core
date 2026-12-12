import {admitsHoM11Compatibility} from "../ho/m11-production-compatibility";
// PAP-2358 · WFM-STAFF. Private native HO read transport; unmounted.
import type {RequestContext} from "../../app/request-context";
import {HoManualStaffDirectoryReadService,type HoManualStaffDirectoryRow,type HoManualStaffDetail} from "../../app/ho-manual-staff-directory-read-service";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "./bo-transport";
type Authority=Pick<AccessService,"authorizeSurface"|"authorizeFounderHo">;
type Reader=Pick<HoManualStaffDirectoryReadService,"list"|"detail">;
const base="ho/workforce/manual-staff/directory";
export async function dispatchHoManualStaffDirectory(context:RequestContext,access:Authority,principal:AccessPrincipal,
 request:BoAccessRequest,passwordSession:boolean,reader:Reader,trustedEnv?:unknown):Promise<{status:200;body:{data:HoManualStaffDirectoryRow[]|HoManualStaffDetail|null}}|null>{
 const path=request.path;
 if(path!==base&&!path.startsWith(base+"/"))return null;
 if(!admitsHoM11Compatibility(context,principal,passwordSession,trustedEnv))
   throw new DomainError({code:ErrorCode.NotFound,message:"HO Staff directory not found",category:"not_found",httpStatus:404});
 await access.authorizeSurface(principal,"BO",{});
 await access.authorizeFounderHo(principal);
 if(request.method!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"HO Staff directory requires GET",category:"validation",httpStatus:405});
 if(request.resource!==undefined||request.body!==undefined||request.idempotencyKey!==undefined)
   throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact read request required",category:"validation",httpStatus:400});
 if(path===base)return {status:200,body:{data:await reader.list(principal)}};
 const id=path.slice(base.length+1);
 if(!isCanonicalId(id))throw new DomainError({code:ErrorCode.NotFound,message:"HO Staff directory not found",category:"not_found",httpStatus:404});
 return {status:200,body:{data:await reader.detail(principal,id)}};
}
export const createHoManualStaffDirectoryReader=(db:D1Database):Reader=>new HoManualStaffDirectoryReadService(db);
