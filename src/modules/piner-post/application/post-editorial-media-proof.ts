/** PAP-2400 / PNR-APP-HUB: unmounted publication media proof.
 * A successful check is not authorization, a publication or a member read.
 * The caller must perform authorized atomic CAS with the same exact pins.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { POST_MEDIA_MAX_BYTES, type VerifiedPostImage } from "./post-image-integrity";
import type { EditorialScope, EditorialMedia } from "./post-editorial-contract";
type Input = Readonly<{ scope: EditorialScope; submittedVersion: number; media: readonly EditorialMedia[] }>;
type Pin = Readonly<{ etag: string; version: string }>;
type Row = {
 attachment_id:string; attachment_version:number; media_asset_id:string;
 bucket:string; object_key:string; mime_type:string; byte_size:number;
 checksum_sha256:string; storage_etag:string; storage_version:string;
};
type Storage = {readPinned(id:string, expected:VerifiedPostImage, pin:Pin):Promise<ArrayBuffer>};
type Authorize = (input:Input)=>Promise<void>;
function conflict():never {
 throw new DomainError({code:ErrorCode.Conflict,message:"Editorial media proof conflict",category:"conflict",httpStatus:409});
}
const validVersion=(v:number)=>Number.isSafeInteger(v)&&v>=2;
const validMime=(m:string):m is VerifiedPostImage["mimeType"]=>m==="image/png"||m==="image/jpeg"||m==="image/webp";
const SQL=`SELECT m.attachment_id,m.attachment_version,m.media_asset_id,a.bucket,a.object_key,a.mime_type,a.byte_size,
 a.checksum_sha256,a.storage_etag,a.storage_version
 FROM piner_post_submission_media m
 JOIN piner_post_drafts p ON p.id=m.post_id AND p.status='PENDING_APPROVAL' AND p.version=m.submitted_version
 JOIN piner_post_attachments a ON a.id=m.attachment_id AND a.post_id=p.id AND a.center_id=p.center_id
   AND a.student_id IS p.student_id AND a.version=m.attachment_version AND a.media_asset_id=m.media_asset_id
 JOIN media_assets z ON z.id=a.media_asset_id AND z.status='ready' AND z.provider='r2'
   AND z.delivery_class='PROTECTED_MEMBER' AND z.bucket=a.bucket AND z.object_key=a.object_key
   AND z.mime_type=a.mime_type AND z.byte_size=a.byte_size AND z.checksum_sha256=a.checksum_sha256
 WHERE p.id=? AND p.center_id=? AND p.subject_person_id=? AND p.student_id IS ?
   AND p.program_key=? AND p.version=? AND a.state='READY'
 ORDER BY m.position LIMIT 6`;
export class EditorialMediaProof {
 constructor(private readonly db:D1Database,private readonly storage:Storage,private readonly expectedBucket:string){}
 private async load(input:Input):Promise<Row[]> {
  const s=input.scope;
  const rows=(await this.db.prepare(SQL).bind(s.postId,s.centerId,s.personId,s.studentId,s.programKey,input.submittedVersion).all<Row>()).results;
  if(rows.length<1||rows.length>5)conflict();
  return input.media.map(m=>{
   const matches=rows.filter(r=>r.attachment_id===m.attachmentId);
   const r=matches[0];
   if(matches.length!==1||!r||r.attachment_version!==m.attachmentVersion||r.media_asset_id!==m.mediaAssetId||
      r.bucket!==this.expectedBucket||r.object_key!=="piner/posts/"+r.attachment_id||
      !validMime(r.mime_type)||!Number.isSafeInteger(r.byte_size)||r.byte_size<1||r.byte_size>POST_MEDIA_MAX_BYTES||
      !/^[0-9a-f]{64}$/.test(r.checksum_sha256)||!r.storage_etag||!r.storage_version)conflict();
   return {...r};
  });
 }
 async verify(input:Input,authorize:Authorize):Promise<readonly Readonly<Row>[]> {
  const s=input.scope;
  if(![s.postId,s.centerId,s.personId].every(isCanonicalId)||
    !((s.programKey==="AFTERSCHOOL"&&s.studentId!==null&&isCanonicalId(s.studentId))||(s.programKey==="MYTIME"&&s.studentId===null))||
    !validVersion(input.submittedVersion)||input.media.length<1||input.media.length>5||
    !input.media.every(m=>isCanonicalId(m.attachmentId)&&isCanonicalId(m.mediaAssetId)&&validVersion(m.attachmentVersion))||
    new Set(input.media.map(m=>m.attachmentId)).size!==input.media.length||
    new Set(input.media.map(m=>m.mediaAssetId)).size!==input.media.length)conflict();
  const bound=Object.freeze({scope:Object.freeze({...s}),submittedVersion:input.submittedVersion,
   media:Object.freeze(input.media.map(m=>Object.freeze({...m})))});
  await authorize(bound);
  const before=await this.load(bound);
  for(const r of before){
   if(!validMime(r.mime_type))conflict();
   await this.storage.readPinned(r.attachment_id,{mimeType:r.mime_type,byteSize:r.byte_size,checksumSha256:r.checksum_sha256},
    {etag:r.storage_etag,version:r.storage_version});
  }
  await authorize(bound);
  const after=await this.load(bound);
  if(JSON.stringify(before)!==JSON.stringify(after))conflict();
  // Internal commit evidence, never a member/HTTP projection.
  return Object.freeze(after.map(r=>Object.freeze({...r})));
 }
}
