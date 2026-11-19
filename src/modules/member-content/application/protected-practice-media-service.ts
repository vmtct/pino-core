import type { PianoCatalogService } from "../../catalog/application/piano-catalog-service";
import type { SyllabusService } from "../../catalog/application/syllabus-service";
import type { PianoRepertoireItemId, SyllabusPracticePageId } from "../../catalog/domain/piano-catalog";
import type { ParentStudentAccessService } from "../../identity/application/parent-student-access-service";
import type { ParentPrincipal } from "../../identity/domain/parent-auth";
import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { MediaAssetService } from "../../media/application/media-asset-service";
import type { ProtectedMemberMediaObject, ProtectedMemberMediaStorage } from "../../media/application/protected-member-media-storage";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PianoContentAccessService } from "./piano-content-access-service";

export const PROTECTED_PRACTICE_MEDIA_ROLES = ["SHEET", "WORKSHEET", "RIGHT_HAND_WORKSHEET"] as const;
export type ProtectedPracticeMediaRole = typeof PROTECTED_PRACTICE_MEDIA_ROLES[number];
export const PROTECTED_MEMBER_MEDIA_MIME_TYPES = ["image/webp", "image/png", "image/jpeg"] as const;
export type ProtectedMemberMediaMimeType = typeof PROTECTED_MEMBER_MEDIA_MIME_TYPES[number];

export interface ProtectedPracticeMediaResult {
  body: ReadableStream;
  byteSize: number | null;
  mimeType: ProtectedMemberMediaMimeType;
}

export class ProtectedPracticeMediaService {
  constructor(
    private readonly students: Pick<ParentStudentAccessService, "requireParentCanAccessStudent">,
    private readonly catalog: Pick<PianoCatalogService, "getItem" | "getPracticePage">,
    private readonly syllabi: Pick<SyllabusService, "get">,
    private readonly access: Pick<PianoContentAccessService, "resolvePianoContentAccess">,
    private readonly mediaAssets: Pick<MediaAssetService, "get">,
    private readonly storage: ProtectedMemberMediaStorage,
    private readonly protectedBucketIdentity: string | null,
  ) {}

  async get(input: {
    principal: ParentPrincipal;
    studentId: StudentProfileId;
    repertoireItemId: PianoRepertoireItemId;
    practicePageId: SyllabusPracticePageId;
    role: ProtectedPracticeMediaRole;
    effectiveAt: string;
  }): Promise<ProtectedPracticeMediaResult> {
    await this.students.requireParentCanAccessStudent(input.principal.parentUserId, input.studentId, input.effectiveAt);

    const [item, page] = await Promise.all([
      this.catalog.getItem(input.repertoireItemId),
      this.catalog.getPracticePage(input.practicePageId),
    ]);
    if (!item || item.status !== "PUBLISHED" || !page) unavailable();

    const syllabus = await this.syllabi.get(page.syllabusId);
    if (!syllabus || syllabus.publicationStatus !== "PUBLISHED" || syllabus.pianoRepertoireItemId !== item.id || syllabus.pathProgramId !== item.pathProgramId) unavailable();

    const decision = await this.access.resolvePianoContentAccess({
      studentProfileId: input.studentId,
      pianoRepertoireItemId: item.id,
      effectiveAt: input.effectiveAt,
    });
    requireCapabilities(decision.capabilities, page.pageNumber, input.role);

    const mediaAssetId = input.role === "SHEET"
      ? page.sheetMediaAssetId
      : input.role === "WORKSHEET"
        ? page.worksheetMediaAssetId
        : page.rightHandWorksheetMediaAssetId;
    if (!mediaAssetId) unavailable();

    const asset = await this.mediaAssets.get(mediaAssetId);
    if (
      !asset
      || asset.objectKey.startsWith("piner/posts/")
      || asset.status !== "ready"
      || asset.deliveryClass !== "PROTECTED_MEMBER"
      || !isAllowedMime(asset.mimeType)
    ) unavailable();
    if (!this.protectedBucketIdentity) storageUnavailable();
    if (asset.bucket !== this.protectedBucketIdentity) unavailable();

    let object: ProtectedMemberMediaObject | null;
    try { object = await this.storage.get(asset.objectKey); }
    catch (cause) { storageUnavailable(cause); }
    if (!object) unavailable();
    if (object.mimeType !== null && (object.mimeType !== asset.mimeType || !isAllowedMime(object.mimeType))) unavailable();

    return { body: object.body, byteSize: object.byteSize, mimeType: asset.mimeType };
  }
}

function requireCapabilities(
  capabilities: Awaited<ReturnType<PianoContentAccessService["resolvePianoContentAccess"]>>["capabilities"],
  pageNumber: number,
  role: ProtectedPracticeMediaRole,
): void {
  if (capabilities.OPEN_VIEWER !== "ALLOWED") unavailable();
  if (capabilities[pageNumber === 1 ? "PAGE_1" : "LATER_PAGES"] !== "ALLOWED") unavailable();
  if (role === "RIGHT_HAND_WORKSHEET" && capabilities.RIGHT_HAND_GUIDANCE !== "ALLOWED") unavailable();
  if (role === "WORKSHEET" && (capabilities.RIGHT_HAND_GUIDANCE !== "ALLOWED" || capabilities.LEFT_HAND_GUIDANCE !== "ALLOWED")) unavailable();
}

function isAllowedMime(value: string): value is ProtectedMemberMediaMimeType {
  return (PROTECTED_MEMBER_MEDIA_MIME_TYPES as readonly string[]).includes(value);
}

function unavailable(): never {
  throw new DomainError({
    code: ErrorCode.MemberContentMediaUnavailable,
    message: "Protected practice media is unavailable",
    category: "not_found",
    httpStatus: 404,
  });
}

function storageUnavailable(cause?: unknown): never {
  throw new DomainError({
    code: ErrorCode.MemberContentMediaStorageUnavailable,
    message: "Protected practice media storage is unavailable",
    category: "infrastructure",
    httpStatus: 503,
    retryable: true,
    ...(cause === undefined ? {} : { cause }),
  });
}
