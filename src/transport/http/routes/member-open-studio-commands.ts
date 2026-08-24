import type { RequestContext } from "../../../app/request-context";
import { OpenStudioCatalogReader } from "../../../modules/catalog/application/open-studio-catalog-reader";
import { OpenStudioSessionReader } from "../../../modules/delivery/application/open-studio-session-reader";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import { ParentStudentAccessService } from "../../../modules/identity/application/parent-student-access-service";
import { HouseMembershipService } from "../../../modules/membership/application/house-membership-service";
import { OpenStudioEligibilityMembershipReader, OpenStudioMembershipReader } from "../../../modules/membership/application/open-studio-membership-reader";
import { OpenStudioClaimAdmissionService } from "../../../modules/open-studio/application/open-studio-claim-admission-service";
import { OpenStudioClaimSettlementService } from "../../../modules/open-studio/application/open-studio-claim-settlement-service";
import { OpenStudioListingService } from "../../../modules/open-studio/application/open-studio-listing-service";
import { OpenStudioMemberCommandService } from "../../../modules/open-studio/application/open-studio-member-command-service";
import type { OpenStudioParticipantMode } from "../../../modules/open-studio/domain/open-studio";
import { OpenStudioAdmissionPlanner, type RegistrationDetails } from "../../../modules/participation/application/open-studio-admission-planner";
import { PolicyResolver } from "../../../modules/policy-center/application/policy-resolver";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../../command-replay-evidence";
import { MemberPrincipalResolver } from "../../member/member-principal";
import { boundedObjectBody, exactKeys } from "../bounded-json-body";

const MAX_COMMAND_BODY_BYTES = 16_384;
const NO_STORE_HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

type StudentProfileId = CanonicalId<"student_profile">;
type PassId = CanonicalId<"open_studio_pass">;
type ListingId = CanonicalId<"open_studio_listing">;
type ClaimId = CanonicalId<"open_studio_pass_claim">;

interface OwnerAdmissionBody {
  passId: PassId;
  listingId: ListingId;
  participantMode: "OWNER";
}

interface ExistingSiblingAdmissionBody {
  passId: PassId;
  listingId: ListingId;
  participantMode: "SIBLING";
  sibling: { kind: "EXISTING_STUDENT"; studentId: StudentProfileId; registration: RegistrationDetails };
}

interface PrecanonicalSiblingAdmissionBody {
  passId: PassId;
  listingId: ListingId;
  participantMode: "SIBLING";
  sibling: { kind: "REGISTRATION"; registration: RegistrationDetails };
}

interface GuestAdmissionBody {
  passId: PassId;
  listingId: ListingId;
  participantMode: "GUEST";
  guest: { kind: "REGISTRATION"; registration: RegistrationDetails };
}

type AdmissionBody = OwnerAdmissionBody | ExistingSiblingAdmissionBody | PrecanonicalSiblingAdmissionBody | GuestAdmissionBody;

export interface MemberOpenStudioCommandDependencies {
  resolver: Pick<MemberPrincipalResolver, "resolve" | "requireStudent">;
  commands: Pick<OpenStudioMemberCommandService,
    "evaluateMemberClaimEligibility" | "admitOwner" | "admitExistingSibling" |
    "admitPrecanonicalSibling" | "admitGuest" | "cancelMemberOpenStudioReservation">;
  clock: () => Date;
}

export async function memberOpenStudioCommands(
  request: Request,
  env: Env,
  context: RequestContext,
  dependencies?: MemberOpenStudioCommandDependencies,
): Promise<Response | null> {
  const url = new URL(request.url);
  const eligibilityMatch = /^\/v1\/member\/students\/([0-9a-f-]{36})\/open-studio\/claim-eligibility$/.exec(url.pathname);
  const admissionMatch = /^\/v1\/member\/students\/([0-9a-f-]{36})\/open-studio\/admissions$/.exec(url.pathname);
  const cancellationMatch = /^\/v1\/member\/students\/([0-9a-f-]{36})\/open-studio\/claims\/([0-9a-f-]{36})\/cancel$/.exec(url.pathname);
  if (!eligibilityMatch && !admissionMatch && !cancellationMatch) return null;

  const services = dependencies ?? defaultDependencies(env);
  const effectiveAt = services.clock().toISOString();
  const sponsorStudentId = canonicalId<"student_profile">((eligibilityMatch ?? admissionMatch ?? cancellationMatch)![1]!);
  const member = await services.resolver.resolve(request, context, effectiveAt);
  await services.resolver.requireStudent(member.principal, sponsorStudentId, effectiveAt);

  if (eligibilityMatch && request.method === "GET") {
    exactQuery(url.searchParams, ["passId", "listingId", "participantMode", "siblingStudentId"]);
    const passId = canonicalId<"open_studio_pass">(requiredQuery(url.searchParams, "passId"));
    const listingId = canonicalId<"open_studio_listing">(requiredQuery(url.searchParams, "listingId"));
    const participantMode = mode(requiredQuery(url.searchParams, "participantMode"));
    const siblingValue = url.searchParams.get("siblingStudentId");
    if (siblingValue && participantMode !== "SIBLING") invalid("Sibling Student is only valid for SIBLING eligibility");
    const siblingStudentId = siblingValue ? canonicalId<"student_profile">(siblingValue) : null;
    const result = await services.commands.evaluateMemberClaimEligibility({
      parentUserId: member.principal.parentUserId,
      sponsorStudentId,
      passId,
      listingId,
      participantMode,
      siblingStudentId,
      effectiveAt,
    });
    return json({ data: { passId, listingId, ...result } });
  }

  if (admissionMatch && request.method === "POST") {
    assertNoQuery(url);
    const rawBody = await boundedObjectBody(request, MAX_COMMAND_BODY_BYTES);
    const body = admissionBody(rawBody);
    const replay = await commandReplayEvidence({
      method: request.method,
      path: url.pathname,
      idempotencyKey: request.headers.get("Idempotency-Key"),
      body: rawBody,
    });
    const base = {
      parentUserId: member.principal.parentUserId,
      sponsorStudentId,
      passId: body.passId,
      listingId: body.listingId,
      effectiveAt,
      idempotencyKeyHash: replay.idempotencyKeyHash,
    };
    const result = body.participantMode === "OWNER"
      ? await services.commands.admitOwner(member.context, base)
      : body.participantMode === "GUEST"
        ? await services.commands.admitGuest(member.context, { ...base, registrationDetails: body.guest.registration })
        : body.sibling.kind === "EXISTING_STUDENT"
          ? await services.commands.admitExistingSibling(member.context, { ...base, siblingStudentId: body.sibling.studentId, registrationDetails: body.sibling.registration })
          : await services.commands.admitPrecanonicalSibling(member.context, { ...base, registrationDetails: body.sibling.registration });
    return json({ data: commandResult(result) }, 201);
  }

  if (cancellationMatch && request.method === "POST") {
    assertNoQuery(url);
    const rawBody = await boundedObjectBody(request, MAX_COMMAND_BODY_BYTES);
    exactKeys(rawBody, ["reason"], "Cancellation contains unsupported fields");
    const reason = boundedString(rawBody.reason, 500, "Cancellation reason is invalid");
    const replay = await commandReplayEvidence({
      method: request.method,
      path: url.pathname,
      idempotencyKey: request.headers.get("Idempotency-Key"),
      body: rawBody,
    });
    const result = await services.commands.cancelMemberOpenStudioReservation(member.context, {
      parentUserId: member.principal.parentUserId,
      claimId: canonicalId<"open_studio_pass_claim">(cancellationMatch[2]!),
      effectiveAt,
      reason,
      idempotencyKeyHash: replay.idempotencyKeyHash,
    });
    return json({ data: commandResult(result) });
  }

  methodNotAllowed();
}

function defaultDependencies(env: Env): MemberOpenStudioCommandDependencies {
  const clock = () => new Date();
  const parentAuth = new ParentAuthService(env.DB, { deliver: () => Promise.reject(new Error("OTP delivery is not used by MEMBER commands")) }, clock);
  const students = new ParentStudentAccessService(env.DB);
  const listings = new OpenStudioListingService(env.DB, new OpenStudioCatalogReader(env.DB), new OpenStudioSessionReader(env.DB), clock);
  const admissions = new OpenStudioClaimAdmissionService(
    env.DB,
    listings,
    new PolicyResolver(env.DB),
    new OpenStudioMembershipReader(env.DB),
    new OpenStudioEligibilityMembershipReader(env.DB),
    new OpenStudioAdmissionPlanner(env.DB, clock),
    clock,
  );
  return {
    resolver: new MemberPrincipalResolver(parentAuth, students),
    commands: new OpenStudioMemberCommandService(
      students,
      new HouseMembershipService(env.DB, clock),
      admissions,
      new OpenStudioClaimSettlementService(env.DB, clock),
    ),
    clock,
  };
}

function admissionBody(body: Record<string, unknown>): AdmissionBody {
  const participantMode = mode(body.participantMode);
  if (participantMode === "OWNER") {
    exactKeys(body, ["passId", "listingId", "participantMode"], "OWNER admission contains unsupported fields");
    return { passId: idFromBody<"open_studio_pass">(body.passId), listingId: idFromBody<"open_studio_listing">(body.listingId), participantMode };
  }
  if (participantMode === "SIBLING") {
    exactKeys(body, ["passId", "listingId", "participantMode", "sibling"], "SIBLING admission contains unsupported fields");
    const sibling = object(body.sibling, "Sibling payload is invalid");
    if (sibling.kind === "EXISTING_STUDENT") {
      exactKeys(sibling, ["kind", "studentId", "registration"], "Existing SIBLING payload contains unsupported fields");
      return {
        passId: idFromBody<"open_studio_pass">(body.passId),
        listingId: idFromBody<"open_studio_listing">(body.listingId),
        participantMode,
        sibling: { kind: "EXISTING_STUDENT", studentId: idFromBody<"student_profile">(sibling.studentId), registration: registration(sibling.registration) },
      };
    }
    if (sibling.kind === "REGISTRATION") {
      exactKeys(sibling, ["kind", "registration"], "Pre-canonical SIBLING payload contains unsupported fields");
      return {
        passId: idFromBody<"open_studio_pass">(body.passId),
        listingId: idFromBody<"open_studio_listing">(body.listingId),
        participantMode,
        sibling: { kind: "REGISTRATION", registration: registration(sibling.registration) },
      };
    }
    invalid("Sibling kind is invalid");
  }
  exactKeys(body, ["passId", "listingId", "participantMode", "guest"], "GUEST admission contains unsupported fields");
  const guest = object(body.guest, "Guest payload is invalid");
  exactKeys(guest, ["kind", "registration"], "GUEST payload contains unsupported fields");
  if (guest.kind !== "REGISTRATION") invalid("Guest kind is invalid");
  return {
    passId: idFromBody<"open_studio_pass">(body.passId),
    listingId: idFromBody<"open_studio_listing">(body.listingId),
    participantMode,
    guest: { kind: "REGISTRATION", registration: registration(guest.registration) },
  };
}

function registration(value: unknown): RegistrationDetails {
  const body = object(value, "Registration identity is invalid");
  exactKeys(body, ["displayName", "birthYear", "birthMonth", "birthDay", "birthPrecision", "guardianDisplayName", "contactType", "contactValue"], "Registration identity contains unsupported fields");
  const birthPrecision = precision(body.birthPrecision);
  const birthDay = body.birthDay === undefined || body.birthDay === null ? null : integer(body.birthDay, "Birth day is invalid");
  if (birthPrecision === "YEAR_MONTH" && birthDay !== null) invalid("YEAR_MONTH birth identity must not include a birth day");
  if (birthPrecision === "FULL_DATE" && birthDay === null) invalid("FULL_DATE birth identity requires a birth day");
  return {
    displayName: boundedString(body.displayName, 200, "Display name is invalid"),
    birthYear: integer(body.birthYear, "Birth year is invalid"),
    birthMonth: integer(body.birthMonth, "Birth month is invalid"),
    birthDay,
    birthPrecision,
    ...(body.guardianDisplayName === undefined ? {} : { guardianDisplayName: nullableBoundedString(body.guardianDisplayName, 200, "Guardian display name is invalid") }),
    contactType: contactType(body.contactType),
    contactValue: boundedString(body.contactValue, 320, "Contact value is invalid"),
  };
}

function commandResult(result: {
  claimId: ClaimId;
  reservation: { id: string; type: string; status: string };
  status: string;
  listingId: ListingId;
  sessionId: CanonicalId<"session">;
  participantMode: OpenStudioParticipantMode;
  cancellationResult?: string;
}) {
  return {
    claimId: result.claimId,
    reservation: { id: result.reservation.id, type: result.reservation.type, status: result.reservation.status },
    claimStatus: result.status,
    listingId: result.listingId,
    session: { id: result.sessionId },
    participantMode: result.participantMode,
    ...(result.cancellationResult === undefined ? {} : { cancellationResult: result.cancellationResult }),
  };
}

function exactQuery(query: URLSearchParams, allowed: readonly string[]): void {
  for (const key of query.keys()) if (!allowed.includes(key) || query.getAll(key).length !== 1) invalid("Query contains unsupported or repeated fields");
}
function assertNoQuery(url: URL): void { if (url.search) invalid("Command route does not accept query parameters"); }
function requiredQuery(query: URLSearchParams, key: string): string { return boundedString(query.get(key), 100, `${key} is required`); }
function mode(value: unknown): OpenStudioParticipantMode { if (value !== "OWNER" && value !== "SIBLING" && value !== "GUEST") invalid("Participant mode is invalid"); return value; }
function precision(value: unknown): "YEAR_MONTH" | "FULL_DATE" { if (value !== "YEAR_MONTH" && value !== "FULL_DATE") invalid("Birth precision is invalid"); return value; }
function contactType(value: unknown): "PHONE" | "EMAIL" { if (value !== "PHONE" && value !== "EMAIL") invalid("Contact type is invalid"); return value; }
function integer(value: unknown, message: string): number { if (!Number.isSafeInteger(value)) invalid(message); return Number(value); }
function object(value: unknown, message: string): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) invalid(message); return value as Record<string, unknown>; }
function boundedString(value: unknown, maximum: number, message: string): string { if (typeof value !== "string" || !value.trim() || value.length > maximum) invalid(message); return value.trim(); }
function nullableBoundedString(value: unknown, maximum: number, message: string): string | null { return value === null ? null : boundedString(value, maximum, message); }
function idFromBody<T extends string>(value: unknown): CanonicalId<T> { return canonicalId<T>(boundedString(value, 36, "Canonical ID is invalid")); }
function canonicalId<T extends string>(value: string): CanonicalId<T> { try { return parseCanonicalId<T>(value); } catch (cause) { invalid("Canonical ID is invalid", cause); } }
function invalid(message: string, cause?: unknown): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400, ...(cause === undefined ? {} : { cause }) }); }
function methodNotAllowed(): never { throw new DomainError({ code: ErrorCode.MethodNotAllowed, message: "Method is not allowed for this MEMBER Open Studio route", category: "validation", httpStatus: 405 }); }
function json(body: unknown, status = 200): Response { return Response.json(body, { status, headers: NO_STORE_HEADERS }); }
