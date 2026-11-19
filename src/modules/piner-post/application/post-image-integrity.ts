/** PAP-2173 / PNR-APP-HUB: internal private image integrity, not a delivery endpoint. */
import type { ProtectedMemberMediaObject } from "../../media/application/protected-member-media-storage";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export const POST_MEDIA_LIMIT = 5;
export const POST_MEDIA_MAX_BYTES = 5 * 1024 * 1024;
export type PostImageMime = "image/jpeg" | "image/png" | "image/webp";
export type VerifiedPostImage = { mimeType: PostImageMime; byteSize: number; checksumSha256: string };
function invalid(): never {
  throw new DomainError({code: ErrorCode.InvalidInput, message: "Invalid Post image type or size", category: "validation", httpStatus: 400});
}
function unavailable(): never {
  throw new DomainError({code: ErrorCode.Conflict, message: "Post image integrity mismatch", category: "conflict", httpStatus: 409});
}
function prefix(bytes: Uint8Array, offset: number, expected: readonly number[]) {
  return expected.every((v, i) => bytes[offset + i] === v);
}
function envelope(bytes: Uint8Array): PostImageMime | null {
  const n = bytes.length;
  if (n >= 33 && prefix(bytes,0,[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]) &&
      prefix(bytes,n-12,[0,0,0,0,73,69,78,68,174,66,96,130])) return "image/png";
  if (n >= 8 && prefix(bytes,0,[255,216,255]) && prefix(bytes,n-2,[255,217])) return "image/jpeg";
  if (n >= 20 && prefix(bytes,0,[82,73,70,70]) && prefix(bytes,8,[87,69,66,80]) &&
      new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true) === n-8 &&
      (prefix(bytes,12,[86,80,56,32]) || prefix(bytes,12,[86,80,56,76]) || prefix(bytes,12,[86,80,56,88]))) return "image/webp";
  return null;
}
// Envelope/signature validation and byte integrity only; not a full image decoder.
export async function verifyPostImage(body: ArrayBuffer, claimedMime: string): Promise<VerifiedPostImage> {
  if (body.byteLength < 1 || body.byteLength > POST_MEDIA_MAX_BYTES) invalid();
  const mimeType = envelope(new Uint8Array(body));
  if (!mimeType || mimeType !== claimedMime) invalid();
  const digest = await crypto.subtle.digest("SHA-256", body);
  const checksumSha256 = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2,"0")).join("");
  return {mimeType, byteSize: body.byteLength, checksumSha256};
}
// Canonical protected object readback: exact metadata and actual bytes, bounded even if metadata lies.
// The caller must authorize the Post, derive the internal object key and pin the canonical record.
export async function verifyStoredPostImage(object: ProtectedMemberMediaObject | null, expected: VerifiedPostImage): Promise<ArrayBuffer> {
  if (!object) unavailable();
  if (object.mimeType !== expected.mimeType || object.byteSize !== expected.byteSize ||
      !Number.isSafeInteger(expected.byteSize) || expected.byteSize < 1 ||
      expected.byteSize > POST_MEDIA_MAX_BYTES || !object.etag || !object.version) {
    await object.body.cancel().catch(() => undefined);
    unavailable();
  }
  const reader = object.body.getReader();
  const body = new Uint8Array(expected.byteSize);
  let offset = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      if (!(item.value instanceof Uint8Array) || item.value.byteLength > body.length-offset) unavailable();
      body.set(item.value,offset);
      offset += item.value.byteLength;
    }
    if (offset !== body.length) unavailable();
    const actual = await verifyPostImage(body.buffer, expected.mimeType).catch(() => unavailable());
    if (actual.checksumSha256 !== expected.checksumSha256) unavailable();
    return body.buffer;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
