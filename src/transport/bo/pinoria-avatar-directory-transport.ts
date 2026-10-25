import { avatarDirectoryInput, PinoriaAvatarDirectoryReadService } from "../../app/pinoria-avatar-directory-read-service";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { BoAccessRequest } from "./bo-transport";

export async function dispatchPinoriaAvatarDirectoryTransport(env: Env, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest) {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (path !== "pinoria/avatars" && !path.startsWith("pinoria/avatars/")) return null;
  const authorize = async () => {
    await access.validatePrincipal(principal);
    await access.authorizeSurface(principal, "BO", {});
    await access.authorize(principal, "pinoria.avatar.directory.view", {});
  };
  await authorize();
  if (path !== "pinoria/avatars" || request.method.toUpperCase() !== "GET") {
    throw new DomainError({ code: ErrorCode.NotFound, message: "Avatar directory operation not found", category: "not_found", httpStatus: 404 });
  }
  if (request.resource !== undefined) throw new DomainError({ code: ErrorCode.InvalidInput, message: "Avatar directory does not accept caller-selected scope", category: "validation", httpStatus: 400 });
  const input = avatarDirectoryInput(request.body);
  const page = await new PinoriaAvatarDirectoryReadService(env.DB, env.STAFF_PASSWORD_PEPPER ?? "", env.APP_ENV).page(input, principal.userId);
  await authorize();
  return { status: 200, body: { data: page } };
}
