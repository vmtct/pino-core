import type { RequestContext } from "../../../app/request-context";
import { PianoCatalogService } from "../../../modules/catalog/application/piano-catalog-service";
import { SyllabusService } from "../../../modules/catalog/application/syllabus-service";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import { ParentStudentAccessService } from "../../../modules/identity/application/parent-student-access-service";
import { PianoProgressService } from "../../../modules/learning-progress/application/piano-progress-service";
import { MemberContentMembershipReader } from "../../../modules/membership/application/member-content-membership-reader";
import { MediaAssetService } from "../../../modules/media/application/media-asset-service";
import type { ProtectedMemberMediaStorage } from "../../../modules/media/application/protected-member-media-storage";
import { R2ProtectedMemberMediaStorage } from "../../../modules/media/infrastructure/r2/r2-protected-member-media-storage";
import { MemberContentAuthorityService } from "../../../modules/member-content/application/member-content-authority-service";
import { PianoContentAccessService } from "../../../modules/member-content/application/piano-content-access-service";
import { ProtectedPracticeMediaService, type ProtectedPracticeMediaRole } from "../../../modules/member-content/application/protected-practice-media-service";
import { PolicyResolver } from "../../../modules/policy-center/application/policy-resolver";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { MemberPrincipalResolver } from "../../member/member-principal";

export interface MemberProtectedPracticeMediaDependencies {
  resolver: Pick<MemberPrincipalResolver, "resolve">;
  media: Pick<ProtectedPracticeMediaService, "get">;
  clock: () => Date;
}

interface FutureMemberMediaEnv {
  MEMBER_MEDIA?: R2Bucket;
  MEMBER_MEDIA_BUCKET_IDENTITY?: string;
}

export async function memberProtectedPracticeMedia(
  request: Request,
  env: Env,
  context: RequestContext,
  dependencies?: MemberProtectedPracticeMediaDependencies,
): Promise<Response | null> {
  const url = new URL(request.url);
  const match = /^\/v1\/member\/students\/([0-9a-f-]{36})\/piano\/repertoire\/([0-9a-f-]{36})\/practice-pages\/([0-9a-f-]{36})\/media\/(SHEET|WORKSHEET|RIGHT_HAND_WORKSHEET)$/.exec(url.pathname);
  if (!match) return null;
  if (request.method !== "GET") methodNotAllowed();
  if ([...url.searchParams.keys()].length > 0) invalid();

  const services = dependencies ?? defaults(env);
  const effectiveAt = services.clock().toISOString();
  const member = await services.resolver.resolve(request, context, effectiveAt);
  const result = await services.media.get({
    principal: member.principal,
    studentId: id<"student_profile">(match[1]!),
    repertoireItemId: id<"piano_repertoire_item">(match[2]!),
    practicePageId: id<"syllabus_practice_page">(match[3]!),
    role: match[4] as ProtectedPracticeMediaRole,
    effectiveAt,
  });
  const headers = new Headers({
    "content-type": result.mimeType,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
  if (result.byteSize !== null && Number.isSafeInteger(result.byteSize) && result.byteSize >= 0) {
    headers.set("content-length", String(result.byteSize));
  }
  return new Response(result.body, { status: 200, headers });
}

function defaults(env: Env): MemberProtectedPracticeMediaDependencies {
  const clock = () => new Date();
  const auth = new ParentAuthService(env.DB, { deliver: () => Promise.reject(new Error("Protected media routes do not deliver OTP")) }, clock);
  const students = new ParentStudentAccessService(env.DB);
  const catalog = new PianoCatalogService(env.DB);
  const progress = new PianoProgressService(env.DB, catalog);
  const access = new PianoContentAccessService(catalog, progress, new MemberContentMembershipReader(env.DB), new MemberContentAuthorityService(env.DB), new PolicyResolver(env.DB));
  const future = env as Env & FutureMemberMediaEnv;
  const storage: ProtectedMemberMediaStorage = future.MEMBER_MEDIA
    ? new R2ProtectedMemberMediaStorage(future.MEMBER_MEDIA)
    : { get: () => Promise.reject(new Error("MEMBER_MEDIA binding is not configured")) };
  const bucketIdentity = future.MEMBER_MEDIA_BUCKET_IDENTITY?.trim() || null;
  return {
    resolver: new MemberPrincipalResolver(auth, students),
    media: new ProtectedPracticeMediaService(students, catalog, new SyllabusService(env.DB), access, new MediaAssetService(env.DB), storage, bucketIdentity),
    clock,
  };
}

function id<T extends string>(value: string) {
  try { return parseCanonicalId<T>(value); }
  catch (cause) { invalid(cause); }
}

function invalid(cause?: unknown): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Protected media request is invalid", category: "validation", httpStatus: 400, ...(cause === undefined ? {} : { cause }) });
}

function methodNotAllowed(): never {
  throw new DomainError({ code: ErrorCode.MethodNotAllowed, message: "Method is not allowed for this MEMBER media route", category: "validation", httpStatus: 405 });
}
