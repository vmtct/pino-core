import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { StagingCenterAffiliationFixtureService } from "../../modules/identity/application/staging-center-affiliation-fixture-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

const invalid = (message: string): never => { throw new DomainError({
  code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400,
}); };
async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
export async function dispatchStagingCenterAffiliationFixture(
  env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest,
): Promise<{ status: number; body: { data: unknown } } | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (path !== "staging-fixtures/center-affiliations") return null;
  if (env.APP_ENV !== "staging" || context.environment !== "staging") {
    throw new DomainError({
      code: ErrorCode.AccessPermissionDenied, message: "Staging fixture endpoint unavailable",
      category: "forbidden", httpStatus: 403,
    });
  }
  if (request.method.toUpperCase() !== "POST") return invalid("Fixture endpoint requires POST");
  const raw = request.body;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid("Fixture command body required");
  const b = raw as Record<string, unknown>;
  if (Object.keys(b).sort().join(",") !== "centerId,expectedStudentVersion,studentId" ||
      typeof b.studentId !== "string" || typeof b.centerId !== "string" ||
      !Number.isSafeInteger(b.expectedStudentVersion) || (b.expectedStudentVersion as number) < 1)
    return invalid("Exact fixture fields and Student version required");
  if (typeof request.idempotencyKey !== "string" || !request.idempotencyKey.trim() ||
      request.idempotencyKey.length > 160)
    return invalid("Idempotency-Key header required");
  const studentId = parseCanonicalId<"student_profile">(b.studentId);
  const centerId = parseCanonicalId<"center">(b.centerId);
  await access.authorizeSurfaceEntry(principal, "BO");
  // Dedicated CENTER_ONLY mutation permission; no GLOBAL fallback on a
  // general profile/read/Pass-manage permission.
  await access.authorize(principal, "identity.staging_affiliation_fixture.manage", { centerId });
  await access.authorize(principal, "student.profile.view", { centerId });
  const service = new StagingCenterAffiliationFixtureService(env.DB);
  const data = await service.create(context, {
    studentId, centerId, actorId: principal.userId,
    expectedStudentVersion: b.expectedStudentVersion as number,
    idempotencyKeyHash: await digest(request.idempotencyKey.trim()),
    requestFingerprint: await digest(JSON.stringify({ studentId, centerId,
      expectedStudentVersion: b.expectedStudentVersion })),
  });
  return { status: data.reused ? 200 : 201, body: { data } };
}
