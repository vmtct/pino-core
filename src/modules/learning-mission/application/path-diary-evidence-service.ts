/** PAP-724 private Diary photo writer: staff-scoped, bounded image bytes, protected
 * R2 object verification, immutable D1 receipt, audit and command idempotency.
 */
import type {RequestContext} from '../../../app/request-context';
import {createCanonicalId,type CanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {PathDiaryError} from '../domain/path-diary';
import type {DiaryAccess,DiaryScope,DiaryCommand} from './path-diary-service';
import {matchesPrivateDiaryEvidence,type PrivateDiaryEvidenceObject} from './private-diary-evidence';

export interface PrivatePhotoUpload extends DiaryCommand{
 mimeType:'image/jpeg'|'image/png'|'image/webp';base64:string;
}
export interface PrivatePhotoReceipt{
 id:string;diaryId:string;mimeType:string;byteSize:number;confirmedAt:string;
}
interface ParentRow{
 id:string;center_id:string;student_id:string;teaching_context_key:string;
 path_key:string;running_class_id:string|null;status:'REGISTERED'|'CLOSED';
}
const MAX_BYTES=2*1024*1024;
function invalid(code:string):never{throw new PathDiaryError(code);}
function imageBytes(input:PrivatePhotoUpload):Uint8Array{
 const raw=input.base64;
 if(typeof raw!=='string'||raw.length<8||raw.length>Math.ceil(MAX_BYTES/3)*4+4||
  !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw))
  invalid('DIARY_PHOTO_INVALID_BASE64');
 let decoded:string;
 try{decoded=atob(raw);}catch{invalid('DIARY_PHOTO_INVALID_BASE64');}
 if(decoded.length===0||decoded.length>MAX_BYTES)invalid('DIARY_PHOTO_SIZE_INVALID');
 const bytes=Uint8Array.from(decoded,char=>char.charCodeAt(0));
 const jpg=bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
 const png=bytes.length>=8&&[137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b);
 const webp=bytes.length>=12&&
  String.fromCharCode(...bytes.subarray(0,4))==='RIFF'&&
  String.fromCharCode(...bytes.subarray(8,12))==='WEBP';
 if(!((input.mimeType==='image/jpeg'&&jpg)||(input.mimeType==='image/png'&&png)||
  (input.mimeType==='image/webp'&&webp)))invalid('DIARY_PHOTO_MIME_MISMATCH');
 return bytes;
}
async function sha256(bytes:Uint8Array):Promise<string>{
 const digest=await crypto.subtle.digest('SHA-256',bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer);
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
export class PathDiaryEvidenceService{
 constructor(private readonly db:D1Database,private readonly auth:DiaryAccess,
  private readonly bucket:Pick<R2Bucket,'put'|'head'|'delete'>|null,
  private readonly bucketIdentity:string|null,private readonly clock:()=>Date=()=>new Date()){}
 async upload(ctx:RequestContext,diaryId:string,centerId:string,input:PrivatePhotoUpload):Promise<PrivatePhotoReceipt>{
  validateReplay(input);
  if(ctx.actor?.actorType!=='user')invalid('DIARY_USER_ACTOR_REQUIRED');
  const row=await this.db.prepare('SELECT id,center_id,student_id,teaching_context_key,path_key,running_class_id,status FROM learning_path_diaries WHERE id=? AND center_id=?')
   .bind(diaryId,centerId).first<ParentRow>();
  if(!row)invalid('DIARY_NOT_FOUND');
  const scope:DiaryScope={centerId:row.center_id,studentId:row.student_id,teachingContextKey:row.teaching_context_key,
   pathKey:row.path_key,runningClassId:row.running_class_id};
  await this.auth.authorize(ctx,'WRITE',scope);
  const key='learning.path_diary.private_photo_upload';
  const prior=await replay<PrivatePhotoReceipt>(this.db,key,input);
  if(prior){
   if(prior.diaryId!==diaryId)invalid('DIARY_EVIDENCE_REPLAY_SCOPE_MISMATCH');
   return prior;
  }
  if(row.status!=='REGISTERED')invalid('DIARY_CLOSED');
  if(!this.bucket||!this.bucketIdentity?.trim())invalid('DIARY_PRIVATE_MEDIA_UNAVAILABLE');
  const bytes=imageBytes(input),checksum=await sha256(bytes);
  const evidenceId=createCanonicalId<'learning_path_diary_evidence'>();
  const ext=input.mimeType==='image/jpeg'?'jpg':input.mimeType==='image/png'?'png':'webp';
  const objectKey='learning/path-diaries/'+diaryId+'/'+evidenceId+'.'+ext;
  const stored=await this.bucket.put(objectKey,bytes,{
   onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:input.mimeType},
   customMetadata:{source:'PAP-724/DIARY-V1',diaryId,centerId,contentSha256:checksum},
  });
  if(!stored)invalid('DIARY_EVIDENCE_R2_WRITE_REJECTED');
  try{
   const object=await this.bucket.head(objectKey) as PrivateDiaryEvidenceObject|null;
   const confirmed=matchesPrivateDiaryEvidence({
    object_key:objectKey,bucket_identity:this.bucketIdentity,mime_type:input.mimeType,
    byte_size:bytes.byteLength,object_etag:stored.etag,object_version:stored.version,
    checksum_sha256:checksum,
   },object,diaryId,centerId,this.bucketIdentity);
   if(!confirmed)invalid('DIARY_EVIDENCE_R2_UNCONFIRMED');
   const at=this.clock().toISOString(),by=ctx.actor.actorId;
   const result:PrivatePhotoReceipt={id:evidenceId,diaryId,mimeType:input.mimeType,byteSize:bytes.byteLength,confirmedAt:at};
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare('INSERT INTO learning_path_diary_private_evidence(id,diary_id,center_id,object_key,bucket_identity,mime_type,byte_size,object_etag,object_version,checksum_sha256,confirmed_at,confirmed_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
     .bind(evidenceId,diaryId,centerId,objectKey,this.bucketIdentity,input.mimeType,bytes.byteLength,stored.etag,stored.version,checksum,at,by,at),
    new AuditRepository(this.db).prepareAppend(participationAudit(ctx,'learning.path_diary_private_photo_uploaded',
     'learning_path_diary',diaryId as CanonicalId,{evidenceId,mimeType:input.mimeType,byteSize:bytes.byteLength},at)),
    receipt(this.db,key,input,diaryId as CanonicalId,{...result},at),
   ]);
   return result;
  }catch(error){
   // Check for a committed receipt BEFORE deleting: a transient D1 return error
   // after successful commit must not orphan/delete a confirmed media object.
   const previous=await replay<PrivatePhotoReceipt>(this.db,key,input);
   if(previous){if(previous.diaryId!==diaryId)invalid('DIARY_EVIDENCE_REPLAY_SCOPE_MISMATCH');return previous;}
   // This key was minted exclusively for this attempt (conditional R2 put).
   await this.bucket.delete(objectKey).catch(()=>undefined);
   throw error;
  }
 }
}
