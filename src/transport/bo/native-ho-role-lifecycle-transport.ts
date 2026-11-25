import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { BoAccessRequest } from "./bo-transport";

/** PAP-2373: exact private commands; session provenance is supplied by the existing RPC entrypoint, never the request. */
export async function dispatchNativeHoRoleLifecycle(
  context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest,
  passwordSession: boolean,
): Promise<{status:number;body:{data:{id:string}}}|null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const create = path === "ho/system/roles/create";
  const archive = /^ho\/system\/roles\/([^/]+)\/archive$/.exec(path);
  if (!create && !archive) return null;
  if (context.environment !== "staging" || !passwordSession || principal.externalProvider !== "local_password") {
    throw new DomainError({code:ErrorCode.NotFound,message:"Role operation not found",category:"not_found",httpStatus:404});
  }
  await access.authorizeSurface(principal, "BO", {});
  await access.authorizeFounderHo(principal);
  if (request.method !== "POST") {
    throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Role lifecycle requires POST",category:"validation",httpStatus:405});
  }
  if (request.resource !== undefined || typeof request.idempotencyKey !== "string") {
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact lifecycle command and idempotency key required",category:"validation",httpStatus:400});
  }
  const id = create
    ? await access.createNativeHoCustomRole(context, principal, request.body, request.idempotencyKey)
    : await access.archiveNativeHoCustomRole(context, principal, archive?.[1] ?? "", request.body, request.idempotencyKey);
  return {status:create ? 201 : 200,body:{data:{id}}};
}
