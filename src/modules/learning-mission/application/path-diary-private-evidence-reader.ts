/** PAP-724: authorized private Diary evidence readback.
 * JSON media is bounded per image and never discloses private R2 object keys.
 */
import type {RequestContext} from '../../../app/request-context';
import type {DiaryAccess,DiaryScope} from './path-diary-service';
import {PathDiaryError} from '../domain/path-diary';
import {matchesPrivateDiaryEvidence,type PrivateDiaryEvidenceRow,type PrivateDiaryEvidenceObject} from './private-diary-evidence';

interface DiaryParent{
 id:string;center_id:string;student_id:string;teaching_context_key:string;
 path_key:string;running_class_id:string|null;
}
interface EvidenceRow extends PrivateDiaryEvidenceRow{
 id:string;diary_id:string;center_id:string;confirmed_at:string;
}
export interface PhotoSummary{
 id:string;diaryId:string;mimeType:string;byteSize:number;confirmedAt:string;
}
export interface PhotoPayload extends PhotoSummary{base64:string}
type SafeObject=PrivateDiaryEvidenceObject&{arrayBuffer():Promise<ArrayBuffer>};
const MAX_PHOTO=2*1024*1024;
async function readChecksum(bytes:Uint8Array):Promise<string>{
 const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
 const digest=await crypto.subtle.digest('SHA-256',buffer);
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
function summary(row:EvidenceRow):PhotoSummary{
 return {id:row.id,diaryId:row.diary_id,mimeType:row.mime_type,byteSize:row.byte_size,confirmedAt:row.confirmed_at};
}
export class PathDiaryPrivateEvidenceReader{
 constructor(private readonly db:D1Database,private readonly auth:DiaryAccess,
  private readonly bucket:Pick<R2Bucket,'head'|'get'>|null,private readonly bucketIdentity:string|null){}
 private async scoped(ctx:RequestContext,diaryId:string,centerId:string):Promise<DiaryScope>{
  if(ctx.actor?.actorType!=='user')throw new PathDiaryError('DIARY_USER_ACTOR_REQUIRED');
  const parent=await this.db.prepare(
   'SELECT id,center_id,student_id,teaching_context_key,path_key,running_class_id FROM learning_path_diaries WHERE id=? AND center_id=?'
  ).bind(diaryId,centerId).first<DiaryParent>();
  if(!parent)throw new PathDiaryError('DIARY_NOT_FOUND');
  const scope:DiaryScope={centerId:parent.center_id,studentId:parent.student_id,
   teachingContextKey:parent.teaching_context_key,pathKey:parent.path_key,runningClassId:parent.running_class_id};
  await this.auth.authorize(ctx,'READ',scope);
  return scope;
 }
 private requireBucket():{bucket:Pick<R2Bucket,'head'|'get'>;identity:string}{
  if(!this.bucket||!this.bucketIdentity?.trim())throw new PathDiaryError('DIARY_PRIVATE_MEDIA_UNAVAILABLE');
  return {bucket:this.bucket,identity:this.bucketIdentity};
 }
 private async verified(row:EvidenceRow,diaryId:string,centerId:string):Promise<boolean>{
  const {bucket,identity}=this.requireBucket();
  if(row.center_id!==centerId||row.diary_id!==diaryId||
   row.byte_size<=0||row.byte_size>MAX_PHOTO)return false;
  const object=await bucket.head(row.object_key) as PrivateDiaryEvidenceObject|null;
  return matchesPrivateDiaryEvidence(row,object,diaryId,centerId,identity);
 }
 async list(ctx:RequestContext,diaryId:string,centerId:string):Promise<PhotoSummary[]>{
  await this.scoped(ctx,diaryId,centerId);
  this.requireBucket();
  const result=await this.db.prepare(
   'SELECT * FROM learning_path_diary_private_evidence WHERE diary_id=? AND center_id=? ORDER BY confirmed_at,id LIMIT 100'
  ).bind(diaryId,centerId).all<EvidenceRow>();
  const visible:PhotoSummary[]=[];
  for(const row of result.results)if(await this.verified(row,diaryId,centerId))visible.push(summary(row));
  return visible;
 }
 async read(ctx:RequestContext,diaryId:string,centerId:string,evidenceId:string):Promise<PhotoPayload>{
  await this.scoped(ctx,diaryId,centerId);
  const {bucket,identity}=this.requireBucket();
  const row=await this.db.prepare(
   'SELECT * FROM learning_path_diary_private_evidence WHERE id=? AND diary_id=? AND center_id=?'
  ).bind(evidenceId,diaryId,centerId).first<EvidenceRow>();
  if(!row)throw new PathDiaryError('DIARY_EVIDENCE_NOT_FOUND');
  if(!(await this.verified(row,diaryId,centerId)))throw new PathDiaryError('DIARY_EVIDENCE_UNAVAILABLE');
  const body=await bucket.get(row.object_key) as SafeObject|null;
  if(!body||!matchesPrivateDiaryEvidence(row,body,diaryId,centerId,identity)||
   typeof body.arrayBuffer!=='function')throw new PathDiaryError('DIARY_EVIDENCE_UNAVAILABLE');
  const source=await body.arrayBuffer();
  if(source.byteLength!==row.byte_size||source.byteLength>MAX_PHOTO)throw new PathDiaryError('DIARY_EVIDENCE_UNAVAILABLE');
  const bytes=new Uint8Array(source);
  if(await readChecksum(bytes)!==row.checksum_sha256)throw new PathDiaryError('DIARY_EVIDENCE_UNAVAILABLE');
  let encoded='';
  // Chunk to avoid call stack overflow on multi-megabyte photos.
  for(let i=0;i<bytes.length;i+=32768){
   encoded+=String.fromCharCode(...bytes.subarray(i,i+32768));
  }
  return {...summary(row),base64:btoa(encoded)};
 }
}
