/** PAP-2173 — authorized confirmation, not mounted transport. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {createCanonicalId,isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {PostDraftService} from "./post-draft-service";
import {verifyPostImage,POST_MEDIA_MAX_BYTES,type PostImageMime,type VerifiedPostImage} from "./post-image-integrity";
type Pin={etag:string;version:string};
type Storage={putReserved(id:string,expected:VerifiedPostImage,body:ArrayBuffer):Promise<Pin>};
type Input={centerId:string;postId:string;attachmentId:string;expectedPostVersion:number;expectedAttachmentVersion:number;idempotencyKey:string;mimeType:string;body:ArrayBuffer};
type Row={id:string;student_id:string|null;bucket:string;object_key:string;state:"RESERVED"|"READY"|"REVOKED";mime_type:PostImageMime;byte_size:number;checksum_sha256:string;version:number;post_version:number;expires_at:string;last_audit_event_id:string};
type Receipt={fingerprint:string;attachment_id:string;committed_post_version:number;committed_attachment_version:number};
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid attachment confirmation",category:"validation",httpStatus:400});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Post attachment conflict",category:"conflict",httpStatus:409});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Post attachment not found",category:"not_found",httpStatus:404});}
function projection(r:Row){return {id:r.id,state:r.state,mimeType:r.mime_type,byteSize:r.byte_size,version:r.version,postVersion:r.post_version,expiresAt:r.expires_at};}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
export class PostAttachmentConfirmationService{
 constructor(private readonly db:D1Database,private readonly drafts:Pick<PostDraftService,"authorizeAttachment">,private readonly storage:Storage,private readonly bucketIdentity:string,private readonly clock=()=>new Date()){}
 private async row(input:Input){const row=await this.db.prepare("SELECT * FROM piner_post_attachments WHERE id=? AND post_id=? AND center_id=?").bind(input.attachmentId,input.postId,input.centerId).first<Row>();if(!row)missing();return row;}
 private async replay(ctx:RequestContext,principal:AccessPrincipal,input:Input,keyHash:string,fingerprint:string){
  const receipt=await this.db.prepare("SELECT fingerprint,attachment_id,committed_post_version,committed_attachment_version FROM piner_post_attachment_receipts WHERE actor_id=? AND center_id=? AND post_id=? AND action='CONFIRM' AND key_hash=?").bind(principal.userId,input.centerId,input.postId,keyHash).first<Receipt>();
  if(!receipt)return null;
  if(receipt.fingerprint!==fingerprint||receipt.attachment_id!==input.attachmentId)conflict();
  await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  const row=await this.row(input);await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  return {attachment:projection(row),committedPostVersion:receipt.committed_post_version,committedAttachmentVersion:receipt.committed_attachment_version,replayed:true};
 }
 async confirm(ctx:RequestContext,principal:AccessPrincipal,input:Input){
  if(![input.centerId,input.postId,input.attachmentId].every(isCanonicalId)||![input.expectedPostVersion,input.expectedAttachmentVersion].every(v=>Number.isSafeInteger(v)&&v>=1&&v<Number.MAX_SAFE_INTEGER)||!(/^[A-Za-z0-9_-]{16,128}$/).test(input.idempotencyKey)||input.body.byteLength>POST_MEDIA_MAX_BYTES)invalid();
  const snapshot=input.body.slice(0);
  const current=await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  const verified=await verifyPostImage(snapshot,input.mimeType),keyHash=await hash(input.idempotencyKey);
  const fingerprint=await hash(JSON.stringify([input.attachmentId,input.expectedPostVersion,input.expectedAttachmentVersion,verified.mimeType,verified.byteSize,verified.checksumSha256]));
  const replay=await this.replay(ctx,principal,input,keyHash,fingerprint);if(replay)return replay;
  const row=await this.row(input);
  if(current.status!=="DRAFT"||row.student_id!==current.studentId||row.bucket!==this.bucketIdentity||row.object_key!=="piner/posts/"+row.id||row.state!=="RESERVED"||row.version!==input.expectedAttachmentVersion||current.version!==input.expectedPostVersion||row.expires_at<=this.clock().toISOString()||row.mime_type!==verified.mimeType||row.byte_size!==verified.byteSize||row.checksum_sha256!==verified.checksumSha256)conflict();
  const preStorage=await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  if(preStorage.status!=="DRAFT"||preStorage.version!==input.expectedPostVersion)conflict();
  const pin=await this.storage.putReserved(row.id,verified,snapshot);
  if(!pin.etag||!pin.version)conflict();
  const latest=await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  const prior=await this.replay(ctx,principal,input,keyHash,fingerprint);if(prior)return prior;
  const fresh=await this.row(input),now=this.clock().toISOString();
  if(latest.status!=="DRAFT"||latest.version!==input.expectedPostVersion||latest.studentId!==row.student_id||latest.personId!==current.personId||latest.programKey!==current.programKey||fresh.state!=="RESERVED"||fresh.version!==row.version||fresh.expires_at<=now)conflict();
  const next=input.expectedPostVersion+1,attachmentNext=row.version+1,asset=createCanonicalId<"media_asset">();
  const event=createAuditEvent(ctx,"piner.post.attachment_confirmed","piner_post_attachment",parseCanonicalId(row.id),{postId:input.postId,studentId:row.student_id,personId:current.personId,programKey:current.programKey,centerId:input.centerId,postVersion:next,attachmentVersion:attachmentNext,mimeType:verified.mimeType,byteSize:verified.byteSize},undefined,now);
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare("UPDATE piner_post_drafts SET version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND center_id=? AND student_id IS ? AND subject_person_id IS ? AND program_key=? AND status='DRAFT' AND version=?").bind(now,principal.userId,event.id,input.postId,input.centerId,row.student_id,current.personId,current.programKey,input.expectedPostVersion),
    this.db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2',?,?,?,?,?,'ready',?,?,'PROTECTED_MEMBER')").bind(asset,row.bucket,row.object_key,verified.mimeType,verified.byteSize,verified.checksumSha256,now,now),
    this.db.prepare("UPDATE piner_post_attachments SET state='READY',media_asset_id=?,storage_etag=?,storage_version=?,version=version+1,post_version=?,last_audit_event_id=?,updated_at=?,updated_by_user_id=? WHERE id=? AND post_id=? AND center_id=? AND student_id IS ? AND state='RESERVED' AND version=?").bind(asset,pin.etag,pin.version,next,event.id,now,principal.userId,row.id,input.postId,input.centerId,row.student_id,row.version),
    new AuditRepository(this.db).prepareAppend(event),
    this.db.prepare("INSERT INTO piner_post_attachment_receipts(actor_id,center_id,post_id,action,key_hash,fingerprint,attachment_id,committed_post_version,committed_attachment_version) VALUES(?,?,?,'CONFIRM',?,?,?,?,?)").bind(principal.userId,input.centerId,input.postId,keyHash,fingerprint,row.id,next,attachmentNext)
   ]);
  }catch(error){
   const raced=await this.replay(ctx,principal,input,keyHash,fingerprint);if(raced)return raced;
   if(String(error).includes("PINER_POST_ATTACHMENT_")||String(error).includes("UNIQUE constraint failed: media_assets"))conflict();
   throw error;
  }
  const committed=await this.replay(ctx,principal,input,keyHash,fingerprint);if(!committed)conflict();
  return {...committed,replayed:false};
 }
}
