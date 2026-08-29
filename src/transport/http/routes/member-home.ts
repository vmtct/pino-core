import type { RequestContext } from "../../../app/request-context";
import { OpenStudioCatalogReader } from "../../../modules/catalog/application/open-studio-catalog-reader";
import { PathProgramService } from "../../../modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../../../modules/catalog/application/piano-catalog-service";
import { SyllabusService } from "../../../modules/catalog/application/syllabus-service";
import { OpenStudioSessionReader } from "../../../modules/delivery/application/open-studio-session-reader";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import type { ParentOtpDeliveryPort } from "../../../modules/identity/application/parent-otp-delivery-port";
import { ParentStudentAccessService } from "../../../modules/identity/application/parent-student-access-service";
import { MemberJourneyService } from "../../../modules/learner-journey/application/member-journey-service";
import { PianoProgressService } from "../../../modules/learning-progress/application/piano-progress-service";
import { MemberContentAuthorityService } from "../../../modules/member-content/application/member-content-authority-service";
import { MemberContentReadService } from "../../../modules/member-content/application/member-content-read-service";
import { MemberRetainedValueReader } from "../../../modules/member-content/application/member-retained-value-reader";
import { PianoContentAccessService } from "../../../modules/member-content/application/piano-content-access-service";
import { HouseMembershipService } from "../../../modules/membership/application/house-membership-service";
import { MemberContentMembershipReader } from "../../../modules/membership/application/member-content-membership-reader";
import { OpenStudioEligibilityMembershipReader, OpenStudioMembershipReader } from "../../../modules/membership/application/open-studio-membership-reader";
import { SubscriptionService } from "../../../modules/membership/application/subscription-service";
import { MemberExploreOpportunityReader } from "../../../modules/open-studio/application/member-explore-opportunity-reader";
import { OpenStudioClaimAdmissionService } from "../../../modules/open-studio/application/open-studio-claim-admission-service";
import { OpenStudioListingService } from "../../../modules/open-studio/application/open-studio-listing-service";
import { OpenStudioMemberPassReader } from "../../../modules/open-studio/application/open-studio-member-pass-reader";
import { OpenStudioAdmissionPlanner } from "../../../modules/participation/application/open-studio-admission-planner";
import { MemberPhysicalTouchpointReader } from "../../../modules/participation/application/member-physical-touchpoint-reader";
import { AuthorizedMemberRecoveryReader, MemberHomeService } from "../../../modules/piner-home/application/member-home-service";
import { PolicyResolver } from "../../../modules/policy-center/application/policy-resolver";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { MemberPrincipalResolver } from "../../member/member-principal";

export interface MemberHomeRouteDependencies {
  resolver: Pick<MemberPrincipalResolver, "resolve" | "requireStudent">;
  home: Pick<MemberHomeService, "readForStudent">;
  clock: () => Date;
}

export async function memberHome(
  request: Request,
  env: Pick<Env, "DB" | "APP_ENV">,
  context: RequestContext,
  dependencies?: MemberHomeRouteDependencies,
): Promise<Response | null> {
  const url = new URL(request.url);
  const match = /^\/v1\/member\/students\/([^/]+)\/home$/.exec(url.pathname);
  if (!match) return null;
  if (request.method !== "GET") methodNotAllowed();
  if (url.search) invalid("Home read does not accept query parameters");

  const services = dependencies ?? defaultDependencies(env);
  const asOf = services.clock().toISOString();
  const member = await services.resolver.resolve(request, context, asOf);
  const studentId = canonicalStudentId(match[1]!);
  const student = await services.resolver.requireStudent(member.principal, studentId, asOf);
  const projection = await services.home.readForStudent(student, asOf);
  return json({ data: projection });
}

function defaultDependencies(env: Pick<Env, "DB" | "APP_ENV">): MemberHomeRouteDependencies {
  const clock = () => new Date();
  const delivery: ParentOtpDeliveryPort = { deliver: () => deliveryUnavailable() };
  const auth = new ParentAuthService(env.DB, delivery, clock);
  const students = new ParentStudentAccessService(env.DB);
  const paths = new PathProgramService(env.DB, clock);
  const catalog = new PianoCatalogService(env.DB, clock);
  const progress = new PianoProgressService(env.DB, catalog, clock);
  const subscriptions = new SubscriptionService(env.DB, clock);
  const houseMemberships = new HouseMembershipService(env.DB, clock);
  const passes = new OpenStudioMemberPassReader(env.DB);
  const policy = new PolicyResolver(env.DB);
  const contentAccess = new PianoContentAccessService(
    catalog,
    progress,
    new MemberContentMembershipReader(env.DB),
    new MemberContentAuthorityService(env.DB),
    policy,
  );
  const contentReads = new MemberContentReadService(
    env.DB,
    paths,
    catalog,
    new SyllabusService(env.DB),
    progress,
    contentAccess,
    houseMemberships,
    passes,
  );
  const listings = new OpenStudioListingService(
    env.DB,
    new OpenStudioCatalogReader(env.DB),
    new OpenStudioSessionReader(env.DB),
    clock,
  );
  const admissions = new OpenStudioClaimAdmissionService(
    env.DB,
    listings,
    policy,
    new OpenStudioMembershipReader(env.DB),
    new OpenStudioEligibilityMembershipReader(env.DB),
    new OpenStudioAdmissionPlanner(env.DB, clock),
    clock,
  );
  const journey = new MemberJourneyService({
    paths,
    membership: subscriptions,
    pianoCatalog: catalog,
    pianoProgress: progress,
  });
  const home = new MemberHomeService({
    recovery: new AuthorizedMemberRecoveryReader(),
    touchpoints: new MemberPhysicalTouchpointReader(env.DB),
    journey,
    explore: new MemberExploreOpportunityReader(houseMemberships, passes, listings, admissions),
    retained: new MemberRetainedValueReader(contentReads, paths),
  });
  return {
    resolver: new MemberPrincipalResolver(auth, students),
    home,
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
    message: "Method is not allowed for this member Home route",
    category: "validation",
    httpStatus: 405,
  });
}

function deliveryUnavailable(): never {
  throw new DomainError({
    code: ErrorCode.ParentAuthDeliveryFailed,
    message: "Parent authentication delivery is unavailable",
    category: "infrastructure",
    httpStatus: 503,
  });
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
