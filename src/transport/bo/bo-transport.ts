import { createRequestContext } from "../../app/request-context";
import { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessResourceContext, VerifiedAccessIdentity } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export interface BoAccessRequest {
  method: string;
  path: string;
  resource?: {
    centerId?: string;
    pathId?: string;
    runningClassId?: string;
  };
  body?: unknown;
}

export interface BoAccessResponse {
  status: number;
  body: unknown;
  requestId: string;
}

export async function executeBoAccessRequest(
  env: Env,
  request: BoAccessRequest,
  identity: VerifiedAccessIdentity,
): Promise<BoAccessResponse> {
  const context = createRequestContext(env.APP_ENV);
  try {
    const method = request.method.toUpperCase();
    const path = request.path.replace(/^\/+|\/+$/g, "");
    if (method !== "GET" || path !== "context") notFound();

    const access = new AccessService(env.DB);
    const principal = await access.resolvePrincipal(identity);
    await access.authorizeSurface(principal, "BO", boResourceContext(request.resource));

    return {
      status: 200,
      body: {
        data: {
          userId: principal.userId,
          email: principal.email,
          staffMemberId: principal.staffMemberId,
          surface: "BO",
          entitled: true,
        },
      },
      requestId: context.requestId,
    };
  } catch (error) {
    const failure = error instanceof DomainError
      ? error
      : new DomainError({
        code: ErrorCode.Internal,
        message: "BO entitlement lookup failed",
        category: "internal",
        httpStatus: 500,
        cause: error,
      });
    return {
      status: failure.httpStatus,
      body: { error: { code: failure.code, message: failure.message, requestId: context.requestId } },
      requestId: context.requestId,
    };
  }
}

function boResourceContext(resource: BoAccessRequest["resource"]): AccessResourceContext {
  if (!resource) return {};
  return {
    ...(resource.centerId === undefined ? {} : { centerId: parseCanonicalId<"center">(resource.centerId) }),
    ...(resource.pathId === undefined ? {} : { pathId: parseCanonicalId<"path_program">(resource.pathId) }),
    ...(resource.runningClassId === undefined
      ? {}
      : { runningClassId: parseCanonicalId<"running_class">(resource.runningClassId) }),
  };
}

function notFound(): never {
  throw new DomainError({
    code: ErrorCode.NotFound,
    message: "BO operation not found",
    category: "not_found",
    httpStatus: 404,
  });
}
