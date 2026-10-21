import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PinoriaTvSocialDialogueConfigService, type TvConfigScope } from "../../modules/pinoria/application/pinoria-tv-social-dialogue-config-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result = { status: number; body: { data: unknown } };
type Permission = "pinoria.tv.config.view" | "pinoria.tv.config.manage" | "pinoria.tv.config.publish";
const invalid = (message: string): never => {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
};
function payload(request: BoAccessRequest): Record<string, unknown> {
  return request.body && typeof request.body === "object" && !Array.isArray(request.body)
    ? request.body as Record<string, unknown> : {};
}
function scopeOf(value: unknown): TvConfigScope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("TV config scope required");
  const raw = value as Record<string, unknown>;
  if (raw.kind === "DEFAULT" && Object.keys(raw).length === 1) return { kind: "DEFAULT" };
  if (raw.kind === "CENTER" && typeof raw.centerId === "string" && Object.keys(raw).length === 2) {
    return { kind: "CENTER", centerId: parseCanonicalId<"center">(raw.centerId) };
  }
  return invalid("Invalid TV config scope");
}
function revisionOf(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return invalid("expectedRevision must be a nonnegative integer");
  return value;
}
function versionIdOf(value: unknown) {
  if (typeof value !== "string") return invalid("Version ID required");
  return parseCanonicalId<"pinoria_tv_config_version">(value);
}
async function authorize(access: AccessService, principal: AccessPrincipal, scope: TvConfigScope, permission: Permission) {
  await access.authorizeSurfaceEntry(principal, "BO");
  await access.authorize(principal, permission, scope.kind === "CENTER" ? { centerId: scope.centerId } : {});
}
/**
 * PAP-664 BO-only private config APIs.
 * No presentation endpoint may call draft/publish/revert without these checks.
 */
export async function dispatchPinoriaTvDialogueTransport(
  env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest,
): Promise<Result | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (!path.startsWith("pinoria/tv-config/dialogue/")) return null;
  const method = request.method.toUpperCase(), data = payload(request);
  const service = new PinoriaTvSocialDialogueConfigService(env.DB);
  const ok = (data: unknown): Result => ({ status: 200, body: { data } });

  if (path === "pinoria/tv-config/dialogue/active" && method === "GET") {
    if (typeof data.centerId !== "string") return invalid("centerId required");
    const centerId = parseCanonicalId<"center">(data.centerId);
    await authorize(access, principal, { kind: "CENTER", centerId }, "pinoria.tv.config.view");
    return ok(await service.active(centerId));
  }
  const scope = scopeOf(data.scope);
  if (method === "GET" && path === "pinoria/tv-config/dialogue/head") {
    await authorize(access, principal, scope, "pinoria.tv.config.view");
    return ok(await service.head(scope));
  }
  if (method === "GET" && path === "pinoria/tv-config/dialogue/versions") {
    await authorize(access, principal, scope, "pinoria.tv.config.view");
    return ok(await service.versions(scope));
  }
  if (method === "GET" && path === "pinoria/tv-config/dialogue/version") {
    await authorize(access, principal, scope, "pinoria.tv.config.view");
    return ok(await service.version(scope, versionIdOf(data.versionId)));
  }
  if (method === "POST" && path === "pinoria/tv-config/dialogue/drafts") {
    await authorize(access, principal, scope, "pinoria.tv.config.manage");
    if (!("configuration" in data)) return invalid("configuration required");
    const saved = await service.draft(scope, revisionOf(data.expectedRevision), data.configuration, principal.userId, context);
    return { status: 201, body: { data: saved } };
  }
  if (method === "POST" && (path === "pinoria/tv-config/dialogue/publish" || path === "pinoria/tv-config/dialogue/revert")) {
    await authorize(access, principal, scope, "pinoria.tv.config.publish");
    const revision = revisionOf(data.expectedRevision), versionId = versionIdOf(data.versionId);
    return ok(path.endsWith("/revert") ? await service.revert(scope, revision, versionId, context)
      : await service.publish(scope, revision, versionId, context));
  }
  return invalid("Unsupported TV config command");
}
