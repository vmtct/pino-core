/** PAP-2472: draft-bound protected media proof before atomic direct publication.
 * Server-owned scope; no route, grant or write. A later D1 transaction must
 * recheck every pin and draft CAS. Never return this internal evidence over HTTP.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {POST_MEDIA_MAX_BYTES,type VerifiedPostImage} from "./post-image-integrity";
import type {EditorialScope} from "./post-editorial-contract";

export type DraftPublicationMediaInput=Readonly<{
 scope:EditorialScope;expectedVersion:number;attachmentIds:readonly string[];
}>;
export type DraftPublicationPin=Readonly<{
 attachment_id:string;attachment_version:number;media_asset_id:string;
 bucket:string;object_key:string;mime_type:VerifiedPostImage["mimeType"];byte_size:number;
 checksum_sha256:string;storage_etag:string;storage_version:string;
}>;
type Row=Omit<DraftPublicationPin,"mime_type">&{mime_type:string;ready_count:number};
type Storage={readPinned(id:string,image:VerifiedPostImage,pin:{etag:string;version:string}):Promise<ArrayBuffer>};
type Authorize=(input:DraftPublicationMediaInput)=>Promise<void>;
function conflict():never{
 throw new DomainError({code:ErrorCode.Conflict,message:"Direct publication media proof conflict",category:"conflict",httpStatus:409});
}
const validMime=(v:string):v is VerifiedPostImage["mimeType"]=>v==="image/png"||v==="image/jpeg"||v==="image/webp";
const SQL=`SELECT a.id attachment_id,a.version attachment_version,a.media_asset_id,a.bucket,a.object_key,a.mime_type,
 a.byte_size,a.checksum_sha256,a.storage_etag,a.storage_version,
 (SELECT count(*) FROM piner_post_attachments x WHERE x.post_id=p.id AND x.state='READY') ready_count
 FROM piner_post_drafts p JOIN centers c ON c.id=p.center_id AND c.status='active'
 JOIN piner_post_attachments a ON a.post_id=p.id AND a.center_id=p.center_id AND a.student_id IS p.student_id AND a.state='READY'
 JOIN media_assets z ON z.id=a.media_asset_id AND z.status='ready' AND z.provider='r2' AND z.delivery_class='PROTECTED_MEMBER'
 AND z.bucket=a.bucket AND z.object_key=a.object_key AND z.mime_type=a.mime_type AND z.byte_size=a.byte_size AND z.checksum_sha256=a.checksum_sha256
 WHERE p.id=? AND p.center_id=? AND p.subject_person_id=? AND p.student_id IS ? AND p.program_key=?
 AND p.status='DRAFT' AND p.version=? AND NOT EXISTS(SELECT 1 FROM piner_post_attachments x WHERE x.post_id=p.id AND x.state='RESERVED')
 ORDER BY a.id LIMIT 6`;
export class DraftPublicationMediaProof{
 constructor(private readonly db:D1Database,private readonly storage:Storage,private readonly expectedBucket:string){}
 private async load(input:DraftPublicationMediaInput):Promise<DraftPublicationPin[]>{
  const s=input.scope;
  const rows=(await this.db.prepare(SQL).bind(s.postId,s.centerId,s.personId,s.studentId,s.programKey,input.expectedVersion).all<Row>()).results;
  if(rows.length!==input.attachmentIds.length||rows.some(r=>r.ready_count!==rows.length)||
     new Set(rows.map(r=>r.media_asset_id)).size!==rows.length)conflict();
  return input.attachmentIds.map(id=>{
   const matches=rows.filter(r=>r.attachment_id===id),r=matches[0];
   if(matches.length!==1||!r||!isCanonicalId(r.media_asset_id)||!Number.isSafeInteger(r.attachment_version)||r.attachment_version<2||
      !this.expectedBucket||r.bucket!==this.expectedBucket||r.object_key!=="piner/posts/"+id||
      !validMime(r.mime_type)||!Number.isSafeInteger(r.byte_size)||r.byte_size<1||r.byte_size>POST_MEDIA_MAX_BYTES||
      !/^[0-9a-f]{64}$/.test(r.checksum_sha256)||typeof r.storage_etag!=="string"||!r.storage_etag||
      typeof r.storage_version!=="string"||!r.storage_version)conflict();
   return {attachment_id:r.attachment_id,attachment_version:r.attachment_version,media_asset_id:r.media_asset_id,
    bucket:r.bucket,object_key:r.object_key,mime_type:r.mime_type,byte_size:r.byte_size,checksum_sha256:r.checksum_sha256,
    storage_etag:r.storage_etag,storage_version:r.storage_version};
  });
 }
 async verify(input:DraftPublicationMediaInput,authorize:Authorize):Promise<readonly DraftPublicationPin[]>{
  const s=input.scope;
  if(![s.postId,s.centerId,s.personId].every(isCanonicalId)||
    !((s.programKey==="AFTERSCHOOL"&&s.studentId!==null&&isCanonicalId(s.studentId))||(s.programKey==="MYTIME"&&s.studentId===null))||
    !Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||input.expectedVersion>Number.MAX_SAFE_INTEGER-2||
    !Array.isArray(input.attachmentIds)||input.attachmentIds.length<1||input.attachmentIds.length>5||
    !input.attachmentIds.every(isCanonicalId)||new Set(input.attachmentIds).size!==input.attachmentIds.length)conflict();
  const bound=Object.freeze({scope:Object.freeze({...s}),expectedVersion:input.expectedVersion,attachmentIds:Object.freeze([...input.attachmentIds])});
  await authorize(bound);
  const before=await this.load(bound);
  for(const r of before)await this.storage.readPinned(r.attachment_id,{mimeType:r.mime_type,byteSize:r.byte_size,checksumSha256:r.checksum_sha256},{etag:r.storage_etag,version:r.storage_version});
  await authorize(bound);
  const after=await this.load(bound);
  if(JSON.stringify(before)!==JSON.stringify(after))conflict();
  return Object.freeze(after.map(r=>Object.freeze(r)));
 }
}
