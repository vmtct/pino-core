/** Authenticated private R2 image readback. Never count a URL, browser upload flag
 * or naked object key; receipt and immutable R2 metadata must match exactly.
 */
export interface PrivateDiaryEvidenceRow {
 object_key:string;bucket_identity:string;mime_type:string;byte_size:number;
 object_etag:string;object_version:string;checksum_sha256:string;
}
export interface PrivateDiaryEvidenceObject {
 size:number;etag:string;version:string;httpMetadata?:{contentType?:string};
 customMetadata?:Record<string,string>;
}
export function matchesPrivateDiaryEvidence(
 row:PrivateDiaryEvidenceRow,object:PrivateDiaryEvidenceObject|null,
 diaryId:string,centerId:string,bucketIdentity:string,
):boolean{
 if(!object||row.bucket_identity!==bucketIdentity)return false;
 if(!row.object_key.startsWith('learning/path-diaries/'+diaryId+'/'))return false;
 if(!['image/jpeg','image/png','image/webp'].includes(row.mime_type))return false;
 if(object.size!==row.byte_size||object.etag!==row.object_etag||
    object.version!==row.object_version||object.httpMetadata?.contentType!==row.mime_type)return false;
 const meta=object.customMetadata;
 return meta?.source==='PAP-724/DIARY-V1'&&meta.diaryId===diaryId&&
  meta.centerId===centerId&&meta.contentSha256===row.checksum_sha256;
}
export async function countVerifiedPrivateDiaryEvidence(
 db:Pick<D1Database,'prepare'>,bucket:Pick<R2Bucket,'head'>|null,
 bucketIdentity:string|null,diaryId:string,centerId:string,
):Promise<number>{
 if(!bucket||!bucketIdentity?.trim())return 0;
 const rows=await db.prepare(
  'SELECT object_key,bucket_identity,mime_type,byte_size,object_etag,object_version,checksum_sha256 '+
  'FROM learning_path_diary_private_evidence WHERE diary_id=? AND center_id=?'
 ).bind(diaryId,centerId).all<PrivateDiaryEvidenceRow>();
 let count=0;
 for(const row of rows.results){
  if(row.bucket_identity!==bucketIdentity)continue;
  if(!row.object_key.startsWith('learning/path-diaries/'+diaryId+'/'))continue;
  const object=await bucket.head(row.object_key) as PrivateDiaryEvidenceObject|null;
  if(matchesPrivateDiaryEvidence(row,object,diaryId,centerId,bucketIdentity))count++;
 }
 return count;
}
