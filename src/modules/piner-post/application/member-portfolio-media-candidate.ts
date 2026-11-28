/**
 * PAP-2388 / PNR-APP-HUB. Unmounted metadata consistency candidate only.
 * Fresh server-owned facts are required both before and after the existing
 * pinned-byte verifier. This is NOT a publication or member access decision.
 * No storage calls, route admission, public URL or persisted grant.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { POST_MEDIA_MAX_BYTES, type PostImageMime } from "./post-image-integrity";
import type { AfterschoolScopeCandidate } from "./member-portfolio-scope-candidate";

type PostFact = Readonly<{
  id: string;
  studentId: string;
  personId: string;
  centerId: string;
  programKey: string;
  version: number;
}>;

type AssetFact = Readonly<{
  id: string;
  provider: string;
  deliveryClass: string;
  status: string;
  bucket: string;
  objectKey: string;
  mimeType: string;
  byteSize: number;
  checksumSha256: string;
}>;

type AttachmentFact = Readonly<{
  id: string;
  postId: string;
  studentId: string;
  centerId: string;
  state: string;
  version: number;
  mediaAssetId: string;
  bucket: string;
  objectKey: string;
  mimeType: string;
  byteSize: number;
  checksumSha256: string;
  storageEtag: string;
  storageVersion: string;
}>;

export type PortfolioMediaFacts = Readonly<{
  post: PostFact;
  attachment: AttachmentFact;
  asset: AssetFact;
}>;

export type PortfolioMediaDescriptorCandidate = Readonly<{
  attachmentId: string;
  mimeType: PostImageMime;
  byteSize: number;
}>;

function validVersion(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

function isPostMime(value: string): value is PostImageMime {
  return value === "image/jpeg" || value === "image/png" || value === "image/webp";
}

function valid(scope: AfterschoolScopeCandidate, expectedBucket: string, facts: PortfolioMediaFacts): boolean {
  const { post, attachment: a, asset: m } = facts;
  return scope.programKey === "AFTERSCHOOL" &&
    [post.id, scope.studentId, scope.personId, post.centerId, a.id, m.id].every(isCanonicalId) &&
    post.programKey === scope.programKey && post.studentId === scope.studentId &&
    post.personId === scope.personId &&
    validVersion(post.version) && validVersion(a.version) &&
    a.postId === post.id && a.studentId === post.studentId && a.centerId === post.centerId &&
    a.state === "READY" && m.status === "ready" && m.provider === "r2" &&
    m.deliveryClass === "PROTECTED_MEMBER" && a.mediaAssetId === m.id &&
    typeof expectedBucket === "string" && expectedBucket.length >= 3 &&
    expectedBucket.length <= 64 && a.bucket === expectedBucket && m.bucket === a.bucket &&
    a.objectKey === "piner/posts/" + a.id && m.objectKey === a.objectKey &&
    isPostMime(a.mimeType) && m.mimeType === a.mimeType &&
    Number.isSafeInteger(a.byteSize) && a.byteSize >= 1 && a.byteSize <= POST_MEDIA_MAX_BYTES &&
    m.byteSize === a.byteSize && /^[0-9a-f]{64}$/.test(a.checksumSha256) &&
    m.checksumSha256 === a.checksumSha256 &&
    typeof a.storageEtag === "string" && a.storageEtag.length > 0 &&
    typeof a.storageVersion === "string" && a.storageVersion.length > 0;
}

/** Both complete sets must be valid; compare the canonical mutable/immutable facts. */
export function projectStablePortfolioMediaCandidate(
  scope: AfterschoolScopeCandidate,
  expectedBucket: string,
  before: PortfolioMediaFacts,
  after: PortfolioMediaFacts,
): PortfolioMediaDescriptorCandidate | null {
  if (!valid(scope, expectedBucket, before) || !valid(scope, expectedBucket, after)) return null;
  const a = before.attachment, b = after.attachment;
  if (before.post.id !== after.post.id || before.post.version !== after.post.version || before.post.centerId !== after.post.centerId ||
      a.id !== b.id || a.version !== b.version || a.mediaAssetId !== b.mediaAssetId ||
      a.bucket !== b.bucket || a.objectKey !== b.objectKey ||
      a.mimeType !== b.mimeType || a.byteSize !== b.byteSize ||
      a.checksumSha256 !== b.checksumSha256 ||
      a.storageEtag !== b.storageEtag || a.storageVersion !== b.storageVersion ||
      !isPostMime(b.mimeType)) return null;
  return Object.freeze({ attachmentId: b.id, mimeType: b.mimeType, byteSize: b.byteSize });
}
