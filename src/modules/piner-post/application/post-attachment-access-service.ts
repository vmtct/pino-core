/** PAP-2173 — private preview and atomic revoke, internal service only. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {PostDraftService} from "./post-draft-service";
import type {PostImageMime,VerifiedPostImage} from "./post-image-integrity";

type Scope={centerId:string;postId:string;attachmentId:string};
type Input=Scope&{expectedPostVersion:number;expectedAttachmentVersion:number;idempotencyKey:string};
type Pin={etag:string;version:string};
type Storage={readPinned(id:string,expected:VerifiedPostImage,pin:Pin):Promise<ArrayBuffer>};
type Row={id:string;student_id:string|null;bucket:string;object_key:string;state:"RESERVED"|"READY"|"REVOKED";media_asset_id:string|null;mime_type:PostImageMime;byte_size:number;checksum_sha256:string;storage_etag:string|null;storage_version:string|null;version:number;post_version:number;expires_at:string};
type Receipt={fingerprint:string;attachment_id:string;committed_post_version:number;committed_attachment_version:number};
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid attachment request",category:"validation",httpStatus:400});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Post attachment not found",category:"not_found",httpStatus:404});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Post attachment conflict",category:"conflict",httpStatus:409});}
function validate(scope:Scope){if(![scope.centerId,scope.postId,scope.attachmentId].every(isCanonicalId))invalid();}
function projection(r:Row){return {id:r.id,state:r.state,mimeType:r.mime_type,byteSize:r.byte_size,version:r.version,postVersion:r.post_version,expiresAt:r.expires_at};}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
const ACTIVE="EXISTS(SELECT 1 FROM piner_post_drafts p JOIN centers c ON c.id=p.center_id AND c.status='active' LEFT JOIN student_profile_identity_view s ON s.id=p.student_id AND s.status='ACTIVE' LEFT JOIN student_center_affiliations f ON f.student_profile_id=p.student_id AND f.center_id=p.center_id WHERE p.id=piner_post_attachments.post_id AND p.center_id=piner_post_attachments.center_id AND p.student_id IS piner_post_attachments.student_id AND ((p.program_key='MYTIME' AND (p.subject_person_id IS NULL OR EXISTS(SELECT 1 FROM mytime_guest_identity_view g WHERE g.person_id=p.subject_person_id AND g.center_id=p.center_id))) OR (p.program_key='AFTERSCHOOL' AND s.id IS NOT NULL AND f.student_profile_id IS NOT NULL)))";
const ASSET_MATCH="m.id=a.media_asset_id AND m.provider='r2' AND m.delivery_class='PROTECTED_MEMBER' AND m.bucket=a.bucket AND m.object_key=a.object_key AND m.mime_type=a.mime_type AND m.byte_size=a.byte_size AND m.checksum_sha256=a.checksum_sha256";

export class PostAttachmentAccessService {
 constructor(private readonly db:D1Database,private readonly drafts:Pick<PostDraftService,"authorizeAttachment">,private readonly storage:Storage,private readonly bucketIdentity:string,private readonly clock=()=>new Date()){}
 private async row(scope:Scope,ready=false){
  const join=ready?" JOIN media_assets m ON "+ASSET_MATCH+" AND m.status='ready'":"";
  const row=await this.db.prepare("SELECT a.* FROM piner_post_attachments a"+join+" WHERE a.id=? AND a.post_id=? AND a.center_id=?"+(ready?" AND a.state='READY'":"")).bind(scope.attachmentId,scope.postId,scope.centerId).first<Row>();
  if(!row)missing();
  if(row.bucket!==this.bucketIdentity||row.object_key!=="piner/posts/"+row.id)missing();
  return row;
 }

 async list(ctx:RequestContext,principal:AccessPrincipal,centerId:string,postId:string){
  if(![centerId,postId].every(isCanonicalId))invalid();
  const before=await this.drafts.authorizeAttachment(ctx,principal,centerId,postId,false);
  const load=async()=>(await this.db.prepare("SELECT a.* FROM piner_post_attachments a JOIN media_assets m ON "+ASSET_MATCH+" AND m.status='ready' WHERE a.post_id=? AND a.center_id=? AND a.student_id IS ? AND a.bucket=? AND a.state='READY' ORDER BY a.id").bind(postId,centerId,before.studentId,this.bucketIdentity).all<Row>()).results;
  const rows=await load(),after=await this.drafts.authorizeAttachment(ctx,principal,centerId,postId,false);
  if(after.studentId!==before.studentId||after.personId!==before.personId||after.programKey!==before.programKey||after.version!==before.version)conflict();
  const fresh=await load();
  if(rows.length!==fresh.length||rows.some((r,i)=>r.id!==fresh[i]?.id||r.version!==fresh[i]?.version))conflict();
  return {attachments:fresh.map(projection),mediaCount:fresh.length,postVersion:after.version};
 }

 async preview(ctx:RequestContext,principal:AccessPrincipal,scope:Scope){
  validate(scope);
  const auth=await this.drafts.authorizeAttachment(ctx,principal,scope.centerId,scope.postId,false);
  const r=await this.row(scope,true);
  if(r.student_id!==auth.studentId||!r.storage_etag||!r.storage_version)missing();
  const bytes=await this.storage.readPinned(r.id,{mimeType:r.mime_type,byteSize:r.byte_size,checksumSha256:r.checksum_sha256},{etag:r.storage_etag,version:r.storage_version});
  const latest=await this.drafts.authorizeAttachment(ctx,principal,scope.centerId,scope.postId,false);
  const fresh=await this.row(scope,true);
  if(latest.studentId!==r.student_id||latest.personId!==auth.personId||latest.programKey!==auth.programKey||fresh.version!==r.version||fresh.media_asset_id!==r.media_asset_id||fresh.storage_etag!==r.storage_etag||fresh.storage_version!==r.storage_version||fresh.checksum_sha256!==r.checksum_sha256)missing();
  return {bytes,mimeType:r.mime_type,byteSize:r.byte_size};
 }
 private async replay(ctx:RequestContext,principal:AccessPrincipal,input:Input,keyHash:string,fingerprint:string){
  const rec=await this.db.prepare("SELECT fingerprint,attachment_id,committed_post_version,committed_attachment_version FROM piner_post_attachment_receipts WHERE actor_id=? AND center_id=? AND post_id=? AND action='REVOKE' AND key_hash=?").bind(principal.userId,input.centerId,input.postId,keyHash).first<Receipt>();
  if(!rec)return null;if(rec.fingerprint!==fingerprint||rec.attachment_id!==input.attachmentId)conflict();
  await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  const r=await this.row(input);
  await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  return {attachment:projection(r),committedPostVersion:rec.committed_post_version,committedAttachmentVersion:rec.committed_attachment_version,replayed:true};
 }
 async revoke(ctx:RequestContext,principal:AccessPrincipal,input:Input){
  validate(input);
  if(![input.expectedPostVersion,input.expectedAttachmentVersion].every(v=>Number.isSafeInteger(v)&&v>=1&&v<Number.MAX_SAFE_INTEGER)||!(/^[A-Za-z0-9_-]{16,128}$/).test(input.idempotencyKey))invalid();
  const auth=await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  const keyHash=await hash(input.idempotencyKey),fingerprint=await hash(JSON.stringify([input.attachmentId,input.expectedPostVersion,input.expectedAttachmentVersion]));
  const prior=await this.replay(ctx,principal,input,keyHash,fingerprint);if(prior)return prior;
  const r=await this.row(input);
  if(auth.status!=="DRAFT"||r.student_id!==auth.studentId||r.state==="REVOKED"||r.version!==input.expectedAttachmentVersion||auth.version!==input.expectedPostVersion)conflict();
  const latest=await this.drafts.authorizeAttachment(ctx,principal,input.centerId,input.postId,true);
  if(latest.status!=="DRAFT"||latest.studentId!==r.student_id||latest.personId!==auth.personId||latest.programKey!==auth.programKey||latest.version!==input.expectedPostVersion)conflict();
  const now=this.clock().toISOString(),next=input.expectedPostVersion+1,attachmentNext=r.version+1;
  const event=createAuditEvent(ctx,"piner.post.attachment_revoked","piner_post_attachment",parseCanonicalId(r.id),{postId:input.postId,studentId:r.student_id,personId:auth.personId,programKey:auth.programKey,centerId:input.centerId,postVersion:next,attachmentVersion:attachmentNext},undefined,now);
  const statements=[
   this.db.prepare("UPDATE piner_post_drafts SET version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND center_id=? AND student_id IS ? AND subject_person_id IS ? AND program_key=? AND status='DRAFT' AND version=?").bind(now,principal.userId,event.id,input.postId,input.centerId,r.student_id,auth.personId,auth.programKey,input.expectedPostVersion)
  ];
  if(r.media_asset_id)statements.push(this.db.prepare("UPDATE media_assets SET status='archived',archived_at=?,updated_at=? WHERE id=? AND status='ready' AND EXISTS(SELECT 1 FROM piner_post_attachments a JOIN media_assets m ON "+ASSET_MATCH+" JOIN piner_post_drafts p ON p.id=a.post_id WHERE m.id=media_assets.id AND a.id=? AND a.state='READY' AND a.version=? AND p.last_audit_event_id=?)").bind(now,now,r.media_asset_id,r.id,r.version,event.id));
  statements.push(
   this.db.prepare("UPDATE piner_post_attachments SET state='REVOKED',version=version+1,post_version=?,last_audit_event_id=?,updated_at=?,updated_by_user_id=? WHERE id=? AND post_id=? AND center_id=? AND state=? AND version=? AND "+ACTIVE+" AND (media_asset_id IS NULL OR EXISTS(SELECT 1 FROM media_assets m WHERE m.id=piner_post_attachments.media_asset_id AND m.status='archived' AND m.delivery_class='PROTECTED_MEMBER' AND m.bucket=piner_post_attachments.bucket AND m.object_key=piner_post_attachments.object_key AND m.mime_type=piner_post_attachments.mime_type AND m.byte_size=piner_post_attachments.byte_size AND m.checksum_sha256=piner_post_attachments.checksum_sha256))").bind(next,event.id,now,principal.userId,r.id,input.postId,input.centerId,r.state,r.version),
   new AuditRepository(this.db).prepareAppend(event),
   this.db.prepare("INSERT INTO piner_post_attachment_receipts(actor_id,center_id,post_id,action,key_hash,fingerprint,attachment_id,committed_post_version,committed_attachment_version) VALUES(?,?,?,'REVOKE',?,?,?,?,?)").bind(principal.userId,input.centerId,input.postId,keyHash,fingerprint,r.id,next,attachmentNext)
  );
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){const raced=await this.replay(ctx,principal,input,keyHash,fingerprint);if(raced)return raced;if(String(error).includes("PINER_POST_ATTACHMENT_"))conflict();throw error;}
  const committed=await this.replay(ctx,principal,input,keyHash,fingerprint);if(!committed)conflict();return {...committed,replayed:false};
 }
}
