import type { RequestContext } from "../../../app/request-context";
import { PathProgramService } from "../../../modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../../../modules/catalog/application/piano-catalog-service";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import type { ParentOtpDeliveryPort } from "../../../modules/identity/application/parent-otp-delivery-port";
import { ParentStudentAccessService } from "../../../modules/identity/application/parent-student-access-service";
import { MemberJourneyService } from "../../../modules/learner-journey/application/member-journey-service";
import { PianoProgressService } from "../../../modules/learning-progress/application/piano-progress-service";
import { SubscriptionService } from "../../../modules/membership/application/subscription-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { MemberPrincipalResolver } from "../../member/member-principal";

export interface MemberJourneyRouteDependencies {
  resolver: Pick<MemberPrincipalResolver, "resolve" | "requireStudent">;
  journey: Pick<MemberJourneyService, "readForStudent">;
  clock: () => Date;
}

export async function memberJourney(
  request: Request,
  env: Pick<Env, "DB" | "APP_ENV">,
  context: RequestContext,
  dependencies?: MemberJourneyRouteDependencies,
): Promise<Response | null> {
  const url = new URL(request.url);
  const match = /^\/v1\/member\/students\/([^/]+)\/journey$/.exec(url.pathname);
  if (!match) return null;
  if (request.method !== "GET") methodNotAllowed();
  if (url.search) invalid("Journey read does not accept query parameters");

  const services = dependencies ?? defaultDependencies(env);
  const asOf = services.clock().toISOString();
  const member = await services.resolver.resolve(request, context, asOf);
  const studentId = canonicalStudentId(match[1]!);
  const student = await services.resolver.requireStudent(member.principal, studentId, asOf);
  const projection = await services.journey.readForStudent(student, asOf);
  return json({ data: projection });
}

function defaultDependencies(env: Pick<Env, "DB" | "APP_ENV">): MemberJourneyRouteDependencies {
  const clock = () => new Date();
  const delivery: ParentOtpDeliveryPort = { deliver: () => deliveryUnavailable() };
  const auth = new ParentAuthService(env.DB, delivery, clock);
  const students = new ParentStudentAccessService(env.DB);
  const pianoCatalog = new PianoCatalogService(env.DB, clock);
  return {
    resolver: new MemberPrincipalResolver(auth, students),
    journey: new MemberJourneyService({
      paths: new PathProgramService(env.DB, clock),
      membership: new SubscriptionService(env.DB, clock),
      pianoCatalog,
      pianoProgress: new PianoProgressService(env.DB, pianoCatalog, clock),
    }),
    clock,
  };
}
function canonicalStudentId(value: string) {
  try { return parseCanonicalId<"student_profile">(value); }
  catch (cause) { invalid("Canonical Student id is invalid", cause); }
}

function invalid(message: string, cause?: unknown): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
    ...(cause === undefined ? {} : { cause }),
  });
}

function methodNotAllowed(): never {
  throw new DomainError({
    code: ErrorCode.MethodNotAllowed,
    message: "Method is not allowed for this member Journey route",
    category: "validation",
    httpStatus: 405,
  });
}

function deliveryUnavailable(): never {
  throw new DomainError({ code: ErrorCode.ParentAuthDeliveryFailed, message: "Parent authentication delivery is unavailable", category: "infrastructure", httpStatus: 503 });
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
