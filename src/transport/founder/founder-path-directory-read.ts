/** PAP-1594 / PAP-1592 / HO-PATH-READ: four commercial Path identities, read-only.
 * Never use BO admission or expose staging fixture Paths as curriculum canon.
 */
import { createRequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { FounderRequest, FounderResponse } from "./founder-transport";

const canonicalCodes = ["artchitect", "pianohouse", "little-piner-art", "little-piner-piano"] as const;
type PathRow = { id: string; code: string; display_name: string; status: string; version: number; created_at: string; updated_at: string };
type Access = Pick<AccessService, "authorizeFounderHo" | "authorize">;

export async function dispatchFounderPathDirectoryRead(
  env: Env, request: FounderRequest, principal: AccessPrincipal, access: Access,
): Promise<FounderResponse | null> {
  if (request.path !== "learning/paths") return null;
  await access.authorizeFounderHo(principal);
  if (request.method.toUpperCase() !== "GET") throw new DomainError({
    code: ErrorCode.MethodNotAllowed, message: "Path directory is read only", category: "validation", httpStatus: 405,
  });
  if (request.body !== undefined && (typeof request.body !== "object" || request.body === null ||
      Array.isArray(request.body) || Object.keys(request.body).length > 0)) throw new DomainError({
    code: ErrorCode.InvalidInput, message: "Unsupported Path filters", category: "validation", httpStatus: 400,
  });
  await access.authorize(principal, "catalog.learning.manage", {});
  // Core D1 is the sole catalog source. Never mutate, clone, or stage-filter rows by fabricated IDs.
  const paths = await env.DB.prepare(
    "SELECT id,code,display_name,status,version,created_at,updated_at FROM path_programs WHERE code IN (?,?,?,?) ORDER BY display_name,id",
  ).bind(...canonicalCodes).all<PathRow>();
  const data = { paths: paths.results.map(row => ({
    id: row.id, code: row.code, displayName: row.display_name, status: row.status,
    version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
    createdByUserName: null, // No persisted created_by in path_programs; never infer.
  })) };
  return { status: 200, body: { data }, requestId: createRequestContext(env.APP_ENV).requestId };
}
