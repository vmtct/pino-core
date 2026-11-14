import type { PrivateOpeningPhotoReceipt } from "../domain/opening-evidence-contract";

/** PAP-761 / PAP-759. Only internal, Center-authorized repository records may enter.
 * This adapter verifies storage; it does not authorize the user or commit an opening.
 */
export type OpeningPhotoStorageRecord = Readonly<{
  receipt: PrivateOpeningPhotoReceipt;
  bucketIdentity: string;
  objectKey: string;
  mimeType: string;
  byteSize: number;
  etag: string;
  version: string;
  checksumSha256: string;
}>;

export async function verifyPrivateOpeningPhoto(
  row: OpeningPhotoStorageRecord,
  scope: Readonly<{ centerId: string; openingReceiptId: string; staffId: string }>,
  bucket: Pick<R2Bucket, "head"> | null,
  bucketIdentity: string | null,
): Promise<PrivateOpeningPhotoReceipt | null> {
  const receipt = row.receipt;
  const safeId = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);
  if (!bucket || !bucketIdentity?.trim() || row.bucketIdentity !== bucketIdentity ||
    receipt.kind !== "OPENING_PHOTO_CONFIRMED" || receipt.source !== "PRIVATE_MEDIA_REPOSITORY" ||
    receipt.centerId !== scope.centerId || receipt.firstOpeningReceiptId !== scope.openingReceiptId ||
    receipt.submittedByStaffId !== scope.staffId ||
    ![receipt.centerId, receipt.firstOpeningReceiptId, receipt.submittedByStaffId,
      receipt.receiptId, receipt.privateAssetId].every(safeId) ||
    row.objectKey !== "delivery/opening-evidence/" + receipt.centerId + "/" +
      receipt.firstOpeningReceiptId + "/" + receipt.privateAssetId ||
    !["image/jpeg", "image/png", "image/webp"].includes(row.mimeType) ||
    !Number.isSafeInteger(row.byteSize) || row.byteSize <= 0 ||
    !row.etag || !row.version || !/^[a-f0-9]{64}$/.test(row.checksumSha256) ||
    !Number.isFinite(Date.parse(receipt.submittedAt))) return null;

  const object = await bucket.head(row.objectKey);
  const meta = object?.customMetadata;
  if (!object || object.size !== row.byteSize || object.etag !== row.etag ||
    object.version !== row.version || object.httpMetadata?.contentType !== row.mimeType ||
    meta?.source !== "PAP-761/OPENING-EVIDENCE-V1" ||
    meta.centerId !== receipt.centerId || meta.openingReceiptId !== receipt.firstOpeningReceiptId ||
    meta.staffId !== receipt.submittedByStaffId || meta.receiptId !== receipt.receiptId ||
    meta.privateAssetId !== receipt.privateAssetId || meta.contentSha256 !== row.checksumSha256)
    return null;
  return Object.freeze({ ...receipt });
}
