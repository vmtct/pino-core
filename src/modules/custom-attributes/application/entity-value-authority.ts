/** PAP-1668 / PAP-1665 PLT-ATTR. Server-only action admission.
 * Scope membership is independently verified by the persistence adapter.
 */
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { getPermissionDefinition, isPermissionApplicableToSurface } from "../../access-control/domain/permission-registry";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import type { EntityType, Surface } from "../domain/attribute-definition-contract";

type Action="READ"|"WRITE";
const nativeRead=["student.profile.view","membership.subscription.view"] as const;
const nativeAuthority={
 Student:{read:nativeRead,write:"student.custom_attribute.manage"},
 Parent:{read:[...nativeRead,"identity.parent_directory.view"],write:"identity.parent_custom_attribute.manage"},
} as const;

function denied():never{
 throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Custom attribute action is not permitted",category:"forbidden",httpStatus:403});
}

export async function authorizeEntityValueAction(
 access:AccessService,principal:AccessPrincipal,
 target:{entityType:EntityType;entityId:string;centerId:string;surface:Surface},
 action:Action,at=new Date().toISOString(),
):Promise<void>{
 if(target.surface!=="BO"||!Object.prototype.hasOwnProperty.call(nativeAuthority,target.entityType)||
    (action!=="READ"&&action!=="WRITE")||principal.externalProvider==="support")denied();
 if(!isCanonicalId(target.entityId)||!isCanonicalId(target.centerId))
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Canonical entity and selected Center are required",category:"validation",httpStatus:400});
 const mapping=nativeAuthority[target.entityType as keyof typeof nativeAuthority];
 const keys=action==="WRITE"?[...mapping.read,mapping.write]:mapping.read;
 await access.validatePrincipal(principal);
 const resource={centerId:parseCanonicalId<"center">(target.centerId)};
 await access.authorizeSurface(principal,"BO",resource,null,at);
 for(const key of keys){
  const definition=getPermissionDefinition(key);
  if(!definition||!isPermissionApplicableToSurface(definition,"BO"))denied();
  await access.authorize(principal,key,resource,at);
 }
}
