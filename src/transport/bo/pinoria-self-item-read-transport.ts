// PAP-1299: bounded BO Self ownership read; explicit Center and permission required.
import { PinoriaSelfItemOwnershipReadService } from "../../modules/pinoria/application/pinoria-self-item-ownership-read-service";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

export async function dispatchPinoriaSelfItemReadTransport(
  env:Env, access:AccessService, principal:AccessPrincipal, request:BoAccessRequest
) {
  const path=request.path.replace(/^\/+|\/+$/g,"");
  if(!path.startsWith("pinoria/selfs/"))return null;
  const match=/^pinoria\/selfs\/([0-9a-f-]{36})\/(items|catalog)$/.exec(path);
  if(!match||request.method.toUpperCase()!=="GET")
    throw new DomainError({code:ErrorCode.NotFound,message:"Self Item read operation not found",category:"not_found",httpStatus:404});
  if(!request.resource||Object.keys(request.resource).some(k=>k!=="centerId")||!request.resource.centerId)
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Explicit Center scope is required",category:"validation",httpStatus:400});
  let selfId,centerId;
  try {
    selfId=parseCanonicalId<"pinoria_self">(match[1]!);
    centerId=parseCanonicalId<"center">(request.resource.centerId);
  }catch{
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Self or Center ID",category:"validation",httpStatus:400});
  }
  const scope={centerId};
  const authorize=async()=>{
    await access.validatePrincipal(principal);
    await access.authorizeSurface(principal,"BO",scope);
    await access.authorize(principal,"pinoria.self.item.view",scope);
  };
  await authorize();
  const service=new PinoriaSelfItemOwnershipReadService(env.DB);
  const data=match[2]==="items"
    ?await service.owned(selfId,centerId)
    :await service.catalog(selfId,centerId);
  await authorize();
  return {status:200,body:{data}};
}
