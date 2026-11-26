/** PAP-2404 / PNR-APP-HUB — unmounted HO Editorial authorization.
 * The dispatcher must supply a verified server surface and authenticated principal.
 * These proposed permission names are not a registry entry or a grant.
 */
import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

export const HO_EDITORIAL_PERMISSION = Object.freeze({
 view:"piner.post.ho_view",
 manage:"piner.post.ho_manage",
} as const);
type Access = Pick<AccessService,"authorizeFounderHo"|"authorize">;
type Action = "read"|"manage";
function denied():never {
 throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Authenticated HO Editorial authority required",category:"forbidden",httpStatus:403});
}
export class HoEditorialAuthority {
 constructor(private readonly access:Access){}
 async require(ctx:RequestContext,principal:AccessPrincipal,surface:string,action:Action):Promise<void> {
  if(surface!=="HO"||ctx.environment!=="staging"||principal.externalProvider!=="local_password"||
   !isCanonicalId(principal.userId)||!principal.externalSubject||
   ctx.actor?.actorType!=="user"||ctx.actor.support||
   ctx.actor.actorId!==principal.userId||ctx.actor.subject!==principal.externalSubject||
   (action!=="read"&&action!=="manage"))denied();
  await this.access.authorizeFounderHo(principal);
  await this.access.authorize(principal,HO_EDITORIAL_PERMISSION.view,{});
  if(action==="manage")await this.access.authorize(principal,HO_EDITORIAL_PERMISSION.manage,{});
 }
}
