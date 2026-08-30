import type { RequestContext } from "../../../app/request-context";
import { OpenStudioCatalogReader } from "../../../modules/catalog/application/open-studio-catalog-reader";
import { OpenStudioSessionReader } from "../../../modules/delivery/application/open-studio-session-reader";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import { ParentStudentAccessService } from "../../../modules/identity/application/parent-student-access-service";
import { HouseMembershipService } from "../../../modules/membership/application/house-membership-service";
import { OpenStudioEligibilityMembershipReader, OpenStudioMembershipReader } from "../../../modules/membership/application/open-studio-membership-reader";
import { MemberExploreOpportunityReader } from "../../../modules/open-studio/application/member-explore-opportunity-reader";
import { MemberOpenStudioExploreReader } from "../../../modules/open-studio/application/member-open-studio-explore-reader";
import { OpenStudioClaimAdmissionService } from "../../../modules/open-studio/application/open-studio-claim-admission-service";
import { OpenStudioListingService } from "../../../modules/open-studio/application/open-studio-listing-service";
import { OpenStudioMemberPassReader } from "../../../modules/open-studio/application/open-studio-member-pass-reader";
import { OpenStudioAdmissionPlanner } from "../../../modules/participation/application/open-studio-admission-planner";
import { PolicyResolver } from "../../../modules/policy-center/application/policy-resolver";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { MemberPrincipalResolver } from "../../member/member-principal";

export interface MemberOpenStudioRouteDependencies {
  resolver: Pick<MemberPrincipalResolver, "resolve" | "requireStudent">;
  explore: Pick<MemberOpenStudioExploreReader, "forStudent">;
  clock: () => Date;
}
export async function memberOpenStudio(
  request: Request,
  env: Env,
  context: RequestContext,
  dependencies?: MemberOpenStudioRouteDependencies,
): Promise<Response | null> {
  const url = new URL(request.url);
  const match = /^\/v1\/member\/students\/([^/]+)\/open-studio$/.exec(url.pathname);
  if (!match) return null;
  if (request.method !== "GET") methodNotAllowed();
  if (url.search) invalid("Open Studio Explore read does not accept query parameters");

  const services = dependencies ?? defaultDependencies(env);
  const asOf = services.clock().toISOString();
  const member = await services.resolver.resolve(request, context, asOf);
  const studentId = canonicalStudentId(match[1]!);
  const student = await services.resolver.requireStudent(member.principal, studentId, asOf);
  const projection = await services.explore.forStudent(student.id, asOf);
  return json({ data: { student, ...projection, asOf } });
}

function defaultDependencies(env: Env): MemberOpenStudioRouteDependencies {
  const clock = () => new Date();
  const auth = new ParentAuthService(env.DB, { deliver: () => Promise.reject(new Error("OTP delivery is not used by MEMBER reads")) }, clock);
  const students = new ParentStudentAccessService(env.DB);
  const memberships = new HouseMembershipService(env.DB, clock);
  const passes = new OpenStudioMemberPassReader(env.DB);
  const listings = new OpenStudioListingService(
    env.DB,
    new OpenStudioCatalogReader(env.DB),
    new OpenStudioSessionReader(env.DB),
    clock,
  );
  const admissions = new OpenStudioClaimAdmissionService(
    env.DB,
    listings,
    new PolicyResolver(env.DB),
    new OpenStudioMembershipReader(env.DB),
    new OpenStudioEligibilityMembershipReader(env.DB),
    new OpenStudioAdmissionPlanner(env.DB, clock),
    clock,
  );
  const opportunities = new MemberExploreOpportunityReader(memberships, passes, listings, admissions);
  return {
    resolver: new MemberPrincipalResolver(auth, students),
    explore: new MemberOpenStudioExploreReader(env.DB, opportunities),
    clock,
  };
}

function canonicalStudentId(value: string) {
  try { return parseCanonicalId<"student_profile">(value); }
  catch (cause) { invalid("Canonical Student id is invalid", cause); }
}
function invalid(message: string, cause?: unknown): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400, ...(cause === undefined ? {} : { cause }) });
}

function methodNotAllowed(): never {
  throw new DomainError({
    code: ErrorCode.MethodNotAllowed,
    message: "Method is not allowed for this member Open Studio route",
    category: "validation",
    httpStatus: 405,
  });
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
