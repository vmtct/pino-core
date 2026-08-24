import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { SyllabusPracticePage } from "../src/modules/catalog/domain/piano-catalog";
import type { ParentPrincipal } from "../src/modules/identity/domain/parent-auth";
import type { MediaAsset } from "../src/modules/media/domain/media-asset";
import type { ProtectedMemberMediaObject } from "../src/modules/media/application/protected-member-media-storage";
import { R2ProtectedMemberMediaStorage } from "../src/modules/media/infrastructure/r2/r2-protected-member-media-storage";
import { ProtectedPracticeMediaService } from "../src/modules/member-content/application/protected-practice-media-service";
import type { PianoContentAccessDecision } from "../src/modules/member-content/domain/member-content";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { toErrorResponse } from "../src/platform/errors/error-response";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { memberProtectedPracticeMedia, type MemberProtectedPracticeMediaDependencies } from "../src/transport/http/routes/member-protected-practice-media";

const at = "2026-09-10T10:00:00.000Z";
const parentId = createCanonicalId<"parent_user">();
const studentId = createCanonicalId<"student_profile">();
const itemId = createCanonicalId<"piano_repertoire_item">();
const pathId = createCanonicalId<"path_program">();
const pageId = createCanonicalId<"syllabus_practice_page">();
const syllabusId = createCanonicalId<"syllabus">();
const sheetId = createCanonicalId<"media_asset">();
const worksheetId = createCanonicalId<"media_asset">();
const rightHandId = createCanonicalId<"media_asset">();
const bucketIdentity = "pino-member-media-test";
const principal: ParentPrincipal = {
  principalType: "PARENT_USER",
  parentUserId: parentId,
  sessionId: createCanonicalId<"parent_auth_session">(),
};

describe("F1C3B1 contextual protected-media resolver", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("streams all exact roles for FULL without generating a public URL", async () => {
    const fixture = services();
    for (const role of ["SHEET", "WORKSHEET", "RIGHT_HAND_WORKSHEET"] as const) {
      const result = await fixture.service.get(request(role));
      expect(result).toMatchObject({ mimeType: "image/webp", byteSize: 4 });
    }
    expect(fixture.storage.get).toHaveBeenCalledTimes(3);
    expect(fixture.students.requireParentCanAccessStudent).toHaveBeenCalledTimes(3);
    expect(vi.mocked(fixture.media.get).mock.calls.map(([id]) => id)).toEqual([sheetId, worksheetId, rightHandId]);
  });

  it("serves only the safe right-hand representation for PARTIAL_PREVIEW and BASELINE", async () => {
    for (const state of ["PARTIAL_PREVIEW", "BASELINE"] as const) {
      const fixture = services({ decision: access(state, { LATER_PAGES: "LOCKED", LEFT_HAND_GUIDANCE: "LOCKED" }) });
      await expect(fixture.service.get(request("RIGHT_HAND_WORKSHEET"))).resolves.toMatchObject({ mimeType: "image/webp" });
      await expect(fixture.service.get(request("WORKSHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_UNAVAILABLE", httpStatus: 404 });
      expect(fixture.storage.get).toHaveBeenCalledTimes(1);
    }
  });

  it("never falls back to the full worksheet when the safe representation is missing", async () => {
    const fixture = services({ page: { ...page(), rightHandWorksheetMediaAssetId: null }, decision: access("PARTIAL_PREVIEW", { LEFT_HAND_GUIDANCE: "LOCKED" }) });
    await expect(fixture.service.get(request("RIGHT_HAND_WORKSHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_UNAVAILABLE" });
    expect(fixture.media.get).not.toHaveBeenCalled();
    expect(fixture.storage.get).not.toHaveBeenCalled();
  });

  it("denies later pages, LOCKED_DISCOVERABLE, HIDDEN, and wrong repertoire context before storage", async () => {
    const cases = [
      services({ page: { ...page(), pageNumber: 2 }, decision: access("PARTIAL_PREVIEW", { LATER_PAGES: "LOCKED", LEFT_HAND_GUIDANCE: "LOCKED" }) }),
      services({ decision: access("LOCKED_DISCOVERABLE", { OPEN_VIEWER: "LOCKED", PAGE_1: "LOCKED", LATER_PAGES: "LOCKED", RIGHT_HAND_GUIDANCE: "LOCKED", LEFT_HAND_GUIDANCE: "LOCKED" }) }),
      services({ decision: access("HIDDEN", all("HIDDEN")) }),
      services({ syllabus: { ...syllabus(), pianoRepertoireItemId: createCanonicalId<"piano_repertoire_item">() } }),
    ];
    for (const fixture of cases) {
      await expect(fixture.service.get(request("SHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_UNAVAILABLE" });
      expect(fixture.storage.get).not.toHaveBeenCalled();
    }
  });

  it("rechecks Guardian and content authority on every request", async () => {
    const fixture = services();
    await fixture.service.get(request("SHEET"));
    vi.mocked(fixture.students.requireParentCanAccessStudent).mockRejectedValueOnce(new DomainError({ code: ErrorCode.ParentStudentAccessDenied, message: "denied", category: "forbidden", httpStatus: 403 }));
    await expect(fixture.service.get(request("SHEET"))).rejects.toMatchObject({ code: "PARENT_STUDENT_ACCESS_DENIED", httpStatus: 403 });
    expect(fixture.storage.get).toHaveBeenCalledTimes(1);

    vi.mocked(fixture.access.resolvePianoContentAccess).mockResolvedValueOnce(access("LOCKED_DISCOVERABLE", { OPEN_VIEWER: "LOCKED" }));
    await expect(fixture.service.get(request("SHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_UNAVAILABLE" });
    expect(fixture.storage.get).toHaveBeenCalledTimes(1);
  });

  it("fails closed for legacy PUBLIC, archived, wrong-bucket, disallowed MIME, missing object, and provider failure", async () => {
    const invalidAssets: MediaAsset[] = [
      asset({ deliveryClass: "PUBLIC" }),
      asset({ status: "archived", archivedAt: at }),
      asset({ bucket: "pino-media" }),
      asset({ mimeType: "application/pdf" }),
    ];
    for (const invalidAsset of invalidAssets) {
      const fixture = services({ asset: invalidAsset });
      await expect(fixture.service.get(request("SHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_UNAVAILABLE", httpStatus: 404 });
      expect(fixture.storage.get).not.toHaveBeenCalled();
    }

    const missing = services({ object: null });
    await expect(missing.service.get(request("SHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_UNAVAILABLE", httpStatus: 404 });
    const failed = services();
    vi.mocked(failed.storage.get).mockRejectedValueOnce(new Error("R2 diagnostic must stay private"));
    await expect(failed.service.get(request("SHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_STORAGE_UNAVAILABLE", httpStatus: 503, retryable: true });
  });

  it("rejects mismatched storage MIME metadata and absent bucket configuration", async () => {
    const mismatch = services({ object: mediaObject("image/png") });
    await expect(mismatch.service.get(request("SHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_UNAVAILABLE" });
    const unconfigured = services({ bucketIdentity: null });
    await expect(unconfigured.service.get(request("SHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_STORAGE_UNAVAILABLE", httpStatus: 503 });
    expect(unconfigured.storage.get).not.toHaveBeenCalled();
  });

  it("allows exactly webp, png, and jpeg while rejecting other canonical MIME types", async () => {
    for (const mimeType of ["image/webp", "image/png", "image/jpeg"]) {
      const fixture = services({ asset: asset({ mimeType }), object: mediaObject(mimeType) });
      await expect(fixture.service.get(request("SHEET"))).resolves.toMatchObject({ mimeType });
    }
    for (const mimeType of ["application/pdf", "audio/mpeg", "video/mp4", "image/svg+xml", "text/plain"]) {
      const fixture = services({ asset: asset({ mimeType }), object: mediaObject(mimeType) });
      await expect(fixture.service.get(request("SHEET"))).rejects.toMatchObject({ code: "MEMBER_CONTENT_MEDIA_UNAVAILABLE" });
      expect(fixture.storage.get).not.toHaveBeenCalled();
    }
  });

  it("passes the R2 ReadableStream through the private read-only adapter", async () => {
    const stream = body();
    const get = vi.fn(() => Promise.resolve({ body: stream, size: 4, httpMetadata: { contentType: "image/webp" } }));
    const adapter = new R2ProtectedMemberMediaStorage({ get } as unknown as R2Bucket);
    const object = await adapter.get("practice/sheet.webp");
    expect(object).toEqual({ body: stream, byteSize: 4, mimeType: "image/webp" });
    expect(get).toHaveBeenCalledWith("practice/sheet.webp");
    expect(adapter).not.toHaveProperty("put");
    expect(adapter).not.toHaveProperty("delete");
    expect(adapter).not.toHaveProperty("getPublicUrl");
  });
});

describe("F1C3B1 MEMBER protected-media HTTP", () => {
  it("streams the body with private security headers and no range, CORS, ETag, or provider metadata", async () => {
    const stream = body();
    const dependencies = routeDependencies(stream);
    const response = await call(routePath("SHEET"), dependencies);
    expect(response.status).toBe(200);
    expect(response.body).toBe(stream);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("content-length")).toBe("4");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    for (const header of ["accept-ranges", "content-range", "etag", "access-control-allow-origin", "content-disposition", "x-r2-request-id"]) expect(response.headers.get(header)).toBeNull();
  });

  it("authenticates before application resolution and exposes no raw MediaAsset route", async () => {
    const dependencies = routeDependencies(body());
    vi.mocked(dependencies.resolver.resolve).mockRejectedValueOnce(new DomainError({ code: ErrorCode.ParentAuthSessionInvalid, message: "Member authentication is required", category: "unauthorized", httpStatus: 401 }));
    expect((await call(routePath("SHEET"), dependencies)).status).toBe(401);
    expect(dependencies.media.get).not.toHaveBeenCalled();
    expect(await memberProtectedPracticeMedia(new Request(`https://core.test/v1/member/media/${sheetId}`), env, createRequestContext("development"), dependencies)).toBeNull();
  });

  it("allows GET only and rejects caller-supplied query authority", async () => {
    const dependencies = routeDependencies(body());
    expect((await call(routePath("SHEET"), dependencies, "HEAD")).status).toBe(405);
    expect((await call(`${routePath("SHEET")}?mediaAssetId=${sheetId}`, dependencies)).status).toBe(400);
    const ranged = await call(routePath("SHEET"), routeDependencies(body()), "GET", { range: "bytes=0-1" });
    expect(ranged.status).toBe(200);
    expect(ranged.headers.get("content-range")).toBeNull();
    expect(ranged.headers.get("accept-ranges")).toBeNull();
  });
});

function services(options: {
  page?: SyllabusPracticePage;
  syllabus?: ReturnType<typeof syllabus>;
  decision?: PianoContentAccessDecision;
  asset?: MediaAsset;
  object?: ProtectedMemberMediaObject | null;
  bucketIdentity?: string | null;
} = {}) {
  const students = { requireParentCanAccessStudent: vi.fn(() => Promise.resolve({ id: studentId, displayName: "Student" })) };
  const catalog = { getItem: vi.fn(() => Promise.resolve(item())), getPracticePage: vi.fn(() => Promise.resolve(options.page ?? page())) };
  const syllabi = { get: vi.fn(() => Promise.resolve(options.syllabus ?? syllabus())) };
  const accessService = { resolvePianoContentAccess: vi.fn(() => Promise.resolve(options.decision ?? access("FULL"))) };
  const media = { get: vi.fn((id: string) => { void id; return Promise.resolve(options.asset ?? asset()); }) };
  const storage = { get: vi.fn(() => Promise.resolve(options.object === undefined ? mediaObject("image/webp") : options.object)) };
  return {
    students,
    access: accessService,
    media,
    storage,
    service: new ProtectedPracticeMediaService(students, catalog, syllabi, accessService, media, storage, options.bucketIdentity === undefined ? bucketIdentity : options.bucketIdentity),
  };
}

function request(role: "SHEET" | "WORKSHEET" | "RIGHT_HAND_WORKSHEET") {
  return { principal, studentId, repertoireItemId: itemId, practicePageId: pageId, role, effectiveAt: at };
}

function item() {
  return { id: itemId, pathProgramId: pathId, code: "piece", title: "Piece", repertoireClass: "KHOI_HANH" as const, specialtyModuleId: null, progressionProfileId: createCanonicalId<"piano_progression_profile">(), thumbnailMediaAssetId: null, coverMediaAssetId: null, status: "PUBLISHED" as const, sortOrder: 1, version: 1, createdAt: at, updatedAt: at };
}

function page(): SyllabusPracticePage {
  return { id: pageId, syllabusId, pageNumber: 1, sheetMediaAssetId: sheetId, worksheetMediaAssetId: worksheetId, rightHandWorksheetMediaAssetId: rightHandId, layoutProfile: "PIANO_176_250_8_ROWS", sortOrder: 1, createdAt: at, updatedAt: at, version: 1 };
}

function syllabus() {
  return { id: syllabusId, pathProgramId: pathId, title: "Practice", shortDescription: null, publicDescription: null, skillSummary: null, keywords: null, ageMinMonths: null, ageMaxMonths: null, thumbnailMediaAssetId: null, coverMediaAssetId: null, specialtyModuleId: null, pianoRepertoireItemId: itemId, publicationStatus: "PUBLISHED" as const, sortOrder: 1, version: 1 };
}

function asset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return { id: sheetId, provider: "r2", bucket: bucketIdentity, objectKey: "practice/sheet.webp", mimeType: "image/webp", byteSize: 4, width: 1, height: 1, altText: null, checksumSha256: null, status: "ready", deliveryClass: "PROTECTED_MEMBER", createdAt: at, updatedAt: at, archivedAt: null, ...overrides };
}

function access(state: PianoContentAccessDecision["state"], overrides: Partial<PianoContentAccessDecision["capabilities"]> = {}): PianoContentAccessDecision {
  return { studentProfileId: studentId, pianoRepertoireItemId: itemId, state, capabilities: { ...all("ALLOWED"), ...overrides }, recommendedAction: "NONE", policy: { streamId: createCanonicalId<"policy_stream">(), versionId: createCanonicalId<"policy_version">(), version: 1 }, authorityReasons: state === "FULL" ? ["ACTIVE_PATH_SUBSCRIPTION"] : state === "BASELINE" ? ["HOUSE_BASELINE"] : state === "PARTIAL_PREVIEW" ? ["TARGETED_PREVIEW"] : ["LOCKED_PREMIUM"] };
}

function all(value: "ALLOWED" | "LOCKED" | "HIDDEN"): PianoContentAccessDecision["capabilities"] {
  return { VIEW_LIBRARY_CARD: value, OPEN_VIEWER: value, PAGE_1: value, LATER_PAGES: value, RIGHT_HAND_GUIDANCE: value, LEFT_HAND_GUIDANCE: value };
}

function body(): ReadableStream {
  return new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2, 3, 4])); controller.close(); } });
}

function mediaObject(mimeType: string): ProtectedMemberMediaObject {
  return { body: body(), byteSize: 4, mimeType };
}

function routeDependencies(stream: ReadableStream): MemberProtectedPracticeMediaDependencies {
  return {
    resolver: { resolve: vi.fn(() => Promise.resolve({ principal, context: createRequestContext("development") })) },
    media: { get: vi.fn(() => Promise.resolve({ body: stream, byteSize: 4, mimeType: "image/webp" as const })) },
    clock: () => new Date(at),
  };
}

function routePath(role: string): string {
  return `/v1/member/students/${studentId}/piano/repertoire/${itemId}/practice-pages/${pageId}/media/${role}`;
}

async function call(path: string, dependencies: MemberProtectedPracticeMediaDependencies, method = "GET", headers: Record<string, string> = {}): Promise<Response> {
  const context = createRequestContext("development");
  try {
    return (await memberProtectedPracticeMedia(new Request(`https://core.test${path}`, { method, headers: { ...headers, authorization: `Bearer ${"a".repeat(43)}` } }), env, context, dependencies)) ?? new Response(null, { status: 404 });
  } catch (error) {
    return toErrorResponse(error, context.requestId);
  }
}
