import type {OpeningPhotoStorageRecord,ChecklistPhotoBinding} from "./private-opening-photo";
import {verifyPrivateOpeningPhoto} from "./private-opening-photo";

/** Internal authenticated private-object reader. Caller must scope record before
 * invoking and reauthorize after I/O. No public URL or raw key returned.
 */
export async function readVerifiedOpeningPhoto(row:OpeningPhotoStorageRecord,bucket:Pick<R2Bucket,"head"|"get">|null,
  identity:string|null,checklistBinding?:ChecklistPhotoBinding):Promise<{mimeType:string;bytes:ArrayBuffer}|null>{
  if(!bucket||row.byteSize>2*1024*1024)return null;
  const r=row.receipt;
  if(!await verifyPrivateOpeningPhoto(row,{centerId:r.centerId,openingReceiptId:r.firstOpeningReceiptId,staffId:r.submittedByStaffId,...(checklistBinding?{checklistBinding}:{})},bucket,identity))return null;
  const object=await bucket.get(row.objectKey,{onlyIf:{etagMatches:row.etag}});
  if(!object||!("arrayBuffer" in object)||object.version!==row.version||object.size!==row.byteSize||object.httpMetadata?.contentType!==row.mimeType)return null;
  const bytes=await object.arrayBuffer();
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  return bytes.byteLength===row.byteSize&&sha===row.checksumSha256?{mimeType:row.mimeType,bytes}:null;
}
