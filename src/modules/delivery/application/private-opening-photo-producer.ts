import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { verifyPrivateOpeningPhoto, validChecklistPhotoBinding, type ChecklistPhotoBinding, type OpeningPhotoStorageRecord } from "./private-opening-photo";

export type OpeningPhotoUpload = Readonly<{
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  bytes: Uint8Array;
}>;

type AdmittedPhotoScope = Readonly<{
  centerId: string;
  openingReceiptId: string;
  staffId: string;
  photoReceiptId: string;
  privateAssetId: string;
  checklistBinding?: ChecklistPhotoBinding;
}>;

const maxBytes = 2 * 1024 * 1024;

/** Internal storage primitive, not a user authorization, public URL or opening commit.
 * Caller must supply server-issued IDs and admission, never browser-provided scope.
 * A failed/ambiguous write may leave an orphan; only a separate reference-aware
 * reconciliation job may delete it. Retrying cannot replace an existing object.
 */
export async function putAdmittedOpeningPhoto(
  scope: AdmittedPhotoScope,
  upload: OpeningPhotoUpload,
  bucket: Pick<R2Bucket, "put" | "head"> | null,
  bucketIdentity: string | null,
  clock: () => Date = () => new Date(),
): Promise<OpeningPhotoStorageRecord | null> {
  if (!bucket || !bucketIdentity?.trim() || (scope.checklistBinding&&!validChecklistPhotoBinding(scope.checklistBinding)) ||
      ![scope.centerId,scope.openingReceiptId,scope.staffId,scope.photoReceiptId,scope.privateAssetId].every(isCanonicalId) ||
      !(upload.bytes instanceof Uint8Array) || upload.bytes.byteLength === 0 ||
      upload.bytes.byteLength > maxBytes) return null;
  // Snapshot before any await; the caller cannot mutate bytes during hashing/PUT.
  const bytes = Uint8Array.from(upload.bytes);
  const jpeg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((b,i) => bytes[i] === b);
  const webp = bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0,4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8,12)) === "WEBP";
  if (!((upload.mimeType === "image/jpeg" && jpeg) ||
        (upload.mimeType === "image/png" && png) ||
        (upload.mimeType === "image/webp" && webp))) return null;
  const {centerId,openingReceiptId,staffId,photoReceiptId,privateAssetId} = scope;
  const mimeType = upload.mimeType;
  const digest = await crypto.subtle.digest("SHA-256",bytes);
  const sha = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
  const key = "delivery/opening-evidence/"+centerId+"/"+openingReceiptId+"/"+privateAssetId;
  const stored = await bucket.put(key,bytes,{
    onlyIf:{etagDoesNotMatch:"*"},
    sha256:digest,
    httpMetadata:{contentType:mimeType},
    customMetadata:{source:"PAP-761/OPENING-EVIDENCE-V1",centerId,openingReceiptId,staffId,
      receiptId:photoReceiptId,privateAssetId,contentSha256:sha,
      ...(scope.checklistBinding?{checklistOccurrenceKey:scope.checklistBinding.occurrenceKey,
        checklistItemId:scope.checklistBinding.itemId,checklistItemVersion:String(scope.checklistBinding.itemVersion)}:{})},
  });
  if (!stored) return null;
  const submittedAt = clock().toISOString();
  const record: OpeningPhotoStorageRecord = {
    receipt: Object.freeze({kind:"OPENING_PHOTO_CONFIRMED",source:"PRIVATE_MEDIA_REPOSITORY",
      receiptId:photoReceiptId,firstOpeningReceiptId:openingReceiptId,centerId,
      submittedByStaffId:staffId,privateAssetId,submittedAt}),
    bucketIdentity,objectKey:key,mimeType,byteSize:bytes.byteLength,
    etag:stored.etag,version:stored.version,checksumSha256:sha,
  };
  return await verifyPrivateOpeningPhoto(record,{centerId,openingReceiptId,staffId,
    ...(scope.checklistBinding?{checklistBinding:scope.checklistBinding}:{})},bucket,bucketIdentity)
    ? Object.freeze(record) : null;
}
