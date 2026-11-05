/**
 * PAP-1406 / PAP-220 — Center-bound BO Staff Registration TDD read adapter.
 * Distinct from the legacy GLOBAL Staff Registration/Access review endpoints.
 * Only pending list/detail; this module cannot mutate Staff or Access.
 */
import { StaffCenterRegistrationQueueReader } from "../../app/staff-registration-center-queue-reader";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { BoAccessRequest } from "./bo-transport";

const root = "workforce/staff-center-registration-requests";

export async function dispatchStaffCenterRegistrationReadTransport(
  env: Pick<Env, "DB">,
  access: Pick<AccessService, "getAuthorizedBoFeatureCenterScope">,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<{ status: number; body: { data: unknown } } | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (path !== root && !path.startsWith(root + "/")) return null;

  // Mutations are handled only by the separately governed Staff-only writer.
  if (request.method.toUpperCase() !== "GET") {
    throw invalid("Staff registration Center reader supports GET only");
  }
  const match = path === root ? null : /^workforce\/staff-center-registration-requests\/([0-9a-f-]{36})$/.exec(path);
  if (path !== root && !match) {
    throw invalid("Invalid Staff registration read path");
  }
  // Never infer a Center from the principal's first entitlement, a query body,
  // a global directory, or a selected UI row.
  if (!request.resource || Object.keys(request.resource).some(key => key !== "centerId")
    || !request.resource.centerId || request.body !== undefined) {
    throw invalid("Explicit Staff registration Center resource is required");
  }
  const reader = new StaffCenterRegistrationQueueReader(env.DB, access);
  const data = match
    ? await reader.getPending(principal, request.resource.centerId, match[1])
    : await reader.listPending(principal, request.resource.centerId);
  return { status: 200, body: { data } };
}

function invalid(message: string): DomainError {
  return new DomainError({
    code: ErrorCode.InvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
  });
}
