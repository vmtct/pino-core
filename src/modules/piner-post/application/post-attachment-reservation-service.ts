/** PAP-2173 / PNR-APP-HUB — internal reservation transaction; no upload or delivery route. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {createCanonicalId,isCanonicalId} from "../../../platform/ids/canonical-id";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {PostDraftService} from "./post-draft-service";
import {verifyPostImage,type PostImageMime} from "./post-image-integrity";

type Row={id:string;state:"RESERVED"|"READY"|"REVOKED";mime_type:PostImageMime;byte_size:number;version:number;post_version:number;expires_at:string};
type Receipt={fingerprint:string;attachment_id:string;committed_post_version:number;committed_attachment_version:number};
type Input={centerId:string;postId:string;expectedPostVersion:number;idempotencyKey:string;mimeType:string;body:ArrayBuffer};
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid attachment reservation",category:"validation",httpStatus:400});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Post attachment conflict",category:"conflict",httpStatus:409});}
function projection(r:Row){return {id:r.id,state:r.state,mimeType:r.mime_type,byteSize:r.byte_size,version:r.version,postVersion:r.post_version,expiresAt:r.expires_at};}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
export class PostAttachmentReservationService {
 constructor(private readonly db:D1Database,private readonly drafts:Pick<PostDraftService,"authorizeAttachment">,private readonly bucketIdentity:string,private readonly clock=()=>new Date()){}
 private async replay(ctx:RequestContext,principal:AccessPrincipal,input:Input,keyHash:string,fingerprint:string){
  const prior=await this.db.prepare("SELECT fingerprint,attachment_id,committed_post_version,committed_attachment_version FROM piner_post_attachment_receipts WHERE actor_id=? AND center_id=? AND post_id=? AND action='RESERVE' AND key_hash=?").bind(principal.userId,input.centerId,input.postId,keyHash).first<Receipt>();
  if(!prior)return null;
  if(prior.fingerprint!==fingerprint)conflict();
  await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  const row=await this.db.prepare("SELECT id,state,mime_type,byte_size,version,post_version,expires_at FROM piner_post_attachments WHERE id=? AND post_id=? AND center_id=?").bind(prior.attachment_id,input.postId,input.centerId).first<Row>();
  if(!row)conflict();
  await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  return {attachment:projection(row),committedPostVersion:prior.committed_post_version,committedAttachmentVersion:prior.committed_attachment_version,replayed:true};
 }
 async reserve(ctx:RequestContext,principal:AccessPrincipal,input:Input){
  if(!isCanonicalId(input.centerId)||!isCanonicalId(input.postId)||!Number.isSafeInteger(input.expectedPostVersion)||input.expectedPostVersion<1||input.expectedPostVersion>=Number.MAX_SAFE_INTEGER||!(/^[A-Za-z0-9_-]{16,128}$/).test(input.idempotencyKey))invalid();
  const current=await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  const verified=await verifyPostImage(input.body,input.mimeType),keyHash=await hash(input.idempotencyKey);
  const fingerprint=await hash(JSON.stringify([input.expectedPostVersion,verified.mimeType,verified.byteSize,verified.checksumSha256]));
  const prior=await this.replay(ctx,principal,input,keyHash,fingerprint);if(prior)return prior;
  if(current.status!=="DRAFT"||current.version!==input.expectedPostVersion)conflict();
  const at=this.clock(),now=at.toISOString(),expires=new Date(at.getTime()+15*60_000).toISOString(),id=createCanonicalId<"piner_post_attachment">(),next=input.expectedPostVersion+1;
  const event=createAuditEvent(ctx,"piner.post.attachment_reserved","piner_post_attachment",id,{postId:input.postId,studentId:current.studentId,personId:current.personId,programKey:current.programKey,centerId:input.centerId,postVersion:next,attachmentVersion:1,mimeType:verified.mimeType,byteSize:verified.byteSize},undefined,now);
  await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare("UPDATE piner_post_drafts SET version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND center_id=? AND student_id IS ? AND subject_person_id IS ? AND program_key=? AND status='DRAFT' AND version=?").bind(now,principal.userId,event.id,input.postId,input.centerId,current.studentId,current.personId,current.programKey,input.expectedPostVersion),
    // The reservation trigger aborts the whole batch if the parent CAS or active affiliation fails.
    this.db.prepare("INSERT INTO piner_post_attachments(id,post_id,student_id,center_id,bucket,object_key,mime_type,byte_size,checksum_sha256,state,created_at,expires_at,updated_at,created_by_user_id,updated_by_user_id,version,post_version,last_audit_event_id) VALUES(?,?,?,?,?,?,?,?,?,'RESERVED',?,?,?,?,?,1,?,?)").bind(id,input.postId,current.studentId,input.centerId,this.bucketIdentity,"piner/posts/"+id,verified.mimeType,verified.byteSize,verified.checksumSha256,now,expires,now,principal.userId,principal.userId,next,event.id),
    new AuditRepository(this.db).prepareAppend(event),
    this.db.prepare("INSERT INTO piner_post_attachment_receipts(actor_id,center_id,post_id,action,key_hash,fingerprint,attachment_id,committed_post_version,committed_attachment_version) VALUES(?,?,?,'RESERVE',?,?,?,?,1)").bind(principal.userId,input.centerId,input.postId,keyHash,fingerprint,id,next)
   ]);
  }catch(error){
   const replay=await this.replay(ctx,principal,input,keyHash,fingerprint);if(replay)return replay;
   if(String(error).includes("PINER_POST_ATTACHMENT_RESERVATION_INVALID"))conflict();
   throw error;
  }
  const committed=await this.replay(ctx,principal,input,keyHash,fingerprint);if(!committed)conflict();
  return {...committed,replayed:false};
 }
}
