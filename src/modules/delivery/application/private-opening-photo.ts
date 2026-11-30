import {isCanonicalId} from "../../../platform/ids/canonical-id";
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

/** Server-issued binding for checklist item media. The original private photo
 * format remains readable, but new checklist writes must verify all three fields. */
export type ChecklistPhotoBinding=Readonly<{occurrenceKey:string;itemId:string;itemVersion:number}>;
export function validChecklistPhotoBinding(b:ChecklistPhotoBinding):boolean{
  const [classId,date,extra]=b.occurrenceKey.split(":");
  if(!classId||!isCanonicalId(classId)||!date||extra!==undefined||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
  const day=new Date(date+"T00:00:00.000Z");
  return Number.isFinite(day.valueOf())&&day.toISOString().slice(0,10)===date&&isCanonicalId(b.itemId)&&
    Number.isSafeInteger(b.itemVersion)&&b.itemVersion>0;
}

export async function verifyPrivateOpeningPhoto(
  row: OpeningPhotoStorageRecord,
  scope: Readonly<{ centerId: string; openingReceiptId: string; staffId: string; checklistBinding?: ChecklistPhotoBinding }>,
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
  const b=scope.checklistBinding;
  if(b&&(!validChecklistPhotoBinding(b)||meta.checklistOccurrenceKey!==b.occurrenceKey||
    meta.checklistItemId!==b.itemId||meta.checklistItemVersion!==String(b.itemVersion)))return null;
  return Object.freeze({ ...receipt });
}
