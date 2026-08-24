import { asPublicAnonymousRequestContext, type RequestContext } from "../../../app/request-context";
import { OpenStudioCatalogReader } from "../../../modules/catalog/application/open-studio-catalog-reader";
import { PathProgramService } from "../../../modules/catalog/application/path-program-service";
import { CenterService } from "../../../modules/center/application/center-service";
import { D1CenterRepository } from "../../../modules/center/infrastructure/d1/center-repository";
import { OpenStudioSessionReader } from "../../../modules/delivery/application/open-studio-session-reader";
import { OpenStudioEligibilityMembershipReader, OpenStudioMembershipReader } from "../../../modules/membership/application/open-studio-membership-reader";
import { OpenStudioClaimAdmissionService } from "../../../modules/open-studio/application/open-studio-claim-admission-service";
import { OpenStudioListingService } from "../../../modules/open-studio/application/open-studio-listing-service";
import type { OpenStudioExperienceType } from "../../../modules/open-studio/domain/open-studio";
import { OpenStudioAdmissionPlanner, type RegistrationDetails } from "../../../modules/participation/application/open-studio-admission-planner";
import { PolicyResolver } from "../../../modules/policy-center/application/policy-resolver";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../../command-replay-evidence";

const COLLECTION_PATH = "/v1/open-studio/listings";
const ACQUISITION_PATH = "/v1/open-studio/public-acquisitions";
const MAX_REQUEST_BYTES = 16_384;

interface PublicListingProjection {
  listing: {
    id: CanonicalId<"open_studio_listing">;
    bookingOpensAt: string | null;
    bookingClosesAt: string | null;
  };
  session: {
    id: CanonicalId<"session">;
    centerId: CanonicalId<"center">;
    localDate: string;
    scheduledStartsAt: string;
    scheduledEndsAt: string;
  };
  pathProgramId: CanonicalId<"path_program">;
  syllabus: { id: CanonicalId<"syllabus">; title: string };
  experienceType: OpenStudioExperienceType;
  specialtyModuleId: CanonicalId<"specialty_module"> | null;
  windowPhase: "BEFORE_WINDOW" | "OPEN" | "AFTER_WINDOW";
  bookable: boolean;
}

export interface PublicOpenStudioListingDto {
  id: CanonicalId<"open_studio_listing">;
  experienceType: OpenStudioExperienceType;
  session: {
    id: CanonicalId<"session">;
    localDate: string;
    scheduledStartsAt: string;
    scheduledEndsAt: string;
  };
  center: {
    id: CanonicalId<"center">;
    key: string;
    displayName: string;
    timeZone: string;
  };
  path: {
    id: CanonicalId<"path_program">;
    code: string;
    displayName: string;
  };
  syllabus: { id: CanonicalId<"syllabus">; title: string };
  specialtyModuleId: CanonicalId<"specialty_module"> | null;
  bookingWindow: {
    opensAt: string | null;
    closesAt: string | null;
    phase: "BEFORE_WINDOW" | "OPEN" | "AFTER_WINDOW";
  };
  bookable: boolean;
}

export async function publicOpenStudio(
  request: Request,
  env: Env,
  context: RequestContext,
  clock: () => Date = () => new Date(),
): Promise<Response | null> {
  const url = new URL(request.url);
  const listingMatch = /^\/v1\/open-studio\/listings\/([0-9a-f-]{36})$/.exec(url.pathname);
  const isCollection = url.pathname === COLLECTION_PATH;
  const isAcquisition = url.pathname === ACQUISITION_PATH;
  if (!isCollection && !listingMatch && !isAcquisition) return null;

  const publicContext = asPublicAnonymousRequestContext(context);
  const catalog = new OpenStudioCatalogReader(env.DB);
  const listings = new OpenStudioListingService(env.DB, catalog, new OpenStudioSessionReader(env.DB), clock);
  const effectiveAt = clock().toISOString();

  if (isCollection && request.method === "GET") {
    const projections = await listings.listPublishedOpenStudioListings(effectiveAt);
    return json({ data: await Promise.all(projections.map((projection) => publicListingDto(env.DB, projection))) });
  }

  if (listingMatch && request.method === "GET") {
    const listingId = canonicalId<"open_studio_listing">(listingMatch[1]!);
    const projection = await listings.getPublishedOpenStudioListing(listingId, effectiveAt);
    if (!projection) notFound();
    return json({ data: await publicListingDto(env.DB, projection) });
  }

  if (isAcquisition && request.method === "POST") {
    const body = await boundedObjectBody(request);
    exactKeys(body, ["listingId", "displayName", "birthYear", "birthMonth", "birthDay", "birthPrecision", "guardianDisplayName", "contactType", "contactValue"]);
    const registrationDetails = registrationInput(body);
    const replay = await commandReplayEvidence({ method: request.method, path: url.pathname, idempotencyKey: request.headers.get("Idempotency-Key"), body });
    const service = new OpenStudioClaimAdmissionService(
      env.DB,
      listings,
      new PolicyResolver(env.DB),
      new OpenStudioMembershipReader(env.DB),
      new OpenStudioEligibilityMembershipReader(env.DB),
      new OpenStudioAdmissionPlanner(env.DB, clock),
      clock,
    );
    const listingId = canonicalId<"open_studio_listing">(string(body.listingId));
    const result = await service.admitPublicAcquisition(publicContext, {
      ...replay,
      listingId,
      effectiveAt,
      actor: { kind: "PUBLIC_ANONYMOUS" },
      registrationDetails,
    });
    const projection = await listings.getPublishedOpenStudioListing(listingId, effectiveAt);
    if (!projection) notFound();
    return json({
      data: {
        registrationId: result.registrationId,
        status: "CONFIRMED",
        listing: { id: projection.listing.id, experienceType: projection.experienceType },
        session: {
          id: projection.session.id,
          localDate: projection.session.localDate,
          scheduledStartsAt: projection.session.scheduledStartsAt,
          scheduledEndsAt: projection.session.scheduledEndsAt,
        },
      },
    }, 201);
  }

  methodNotAllowed();
}

async function publicListingDto(db: D1Database, projection: PublicListingProjection): Promise<PublicOpenStudioListingDto> {
  const [center, path] = await Promise.all([
    new CenterService(new D1CenterRepository(db)).getCenter(projection.session.centerId),
    new PathProgramService(db).get(projection.pathProgramId),
  ]);
  if (!center || !path) notFound();
  return {
    id: projection.listing.id,
    experienceType: projection.experienceType,
    session: {
      id: projection.session.id,
      localDate: projection.session.localDate,
      scheduledStartsAt: projection.session.scheduledStartsAt,
      scheduledEndsAt: projection.session.scheduledEndsAt,
    },
    center: { id: center.id, key: center.key, displayName: center.displayName, timeZone: center.timeZone },
    path: { id: path.id, code: path.code, displayName: path.displayName },
    syllabus: { id: projection.syllabus.id, title: projection.syllabus.title },
    specialtyModuleId: projection.specialtyModuleId,
    bookingWindow: {
      opensAt: projection.listing.bookingOpensAt,
      closesAt: projection.listing.bookingClosesAt,
      phase: projection.windowPhase,
    },
    bookable: projection.bookable,
  };
}

function registrationInput(body: Record<string, unknown>): RegistrationDetails {
  return {
    displayName: string(body.displayName),
    birthYear: integer(body.birthYear),
    birthMonth: integer(body.birthMonth),
    birthDay: body.birthDay === undefined || body.birthDay === null ? null : integer(body.birthDay),
    birthPrecision: birthPrecision(body.birthPrecision),
    ...(body.guardianDisplayName === undefined ? {} : { guardianDisplayName: nullableString(body.guardianDisplayName) }),
    contactType: contactType(body.contactType),
    contactValue: string(body.contactValue),
  };
}

async function boundedObjectBody(request: Request): Promise<Record<string, unknown>> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) invalid("Request body is too large");
  if (!request.body) invalid("Request body must be valid JSON");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > MAX_REQUEST_BYTES) {
      await reader.cancel();
      invalid("Request body is too large");
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  text += decoder.decode();
  let value: unknown;
  try { value = JSON.parse(text); } catch { invalid("Request body must be valid JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request body must be an object");
  return value as Record<string, unknown>;
}

function exactKeys(body: Record<string, unknown>, allowed: readonly string[]): void {
  const extras = Object.keys(body).filter((key) => !allowed.includes(key));
  if (extras.length > 0) invalid("Public acquisition contains unsupported fields");
}

function canonicalId<T extends string>(value: string): CanonicalId<T> {
  try { return parseCanonicalId<T>(value); } catch (cause) { invalid("Canonical ID is invalid", cause); }
}

function string(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid("Required string is missing");
  return value.trim();
}

function nullableString(value: unknown): string | null { return value === null ? null : string(value); }
function integer(value: unknown): number { if (!Number.isSafeInteger(value)) invalid("Integer field is invalid"); return Number(value); }
function birthPrecision(value: unknown): "YEAR_MONTH" | "FULL_DATE" { if (value !== "YEAR_MONTH" && value !== "FULL_DATE") invalid("Birth precision is invalid"); return value; }
function contactType(value: unknown): "PHONE" | "EMAIL" { if (value !== "PHONE" && value !== "EMAIL") invalid("Contact type is invalid"); return value; }

function invalid(message: string, cause?: unknown): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400, ...(cause === undefined ? {} : { cause }) });
}
function notFound(): never { throw new DomainError({ code: ErrorCode.NotFound, message: "Open Studio Listing was not found", category: "not_found", httpStatus: 404 }); }
function methodNotAllowed(): never { throw new DomainError({ code: ErrorCode.MethodNotAllowed, message: "Method is not allowed for this public Open Studio route", category: "validation", httpStatus: 405 }); }
function json(body: unknown, status = 200): Response { return Response.json(body, { status, headers: { "cache-control": "no-store" } }); }
