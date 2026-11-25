/** PAP-2382 — unmounted, explicit action + source authorization and independently pinned private objects. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import type {PostDiarySelectionAuthority} from "./post-diary-selection-service";
import type {PathDiaryPrivateEvidenceReader} from "../../learning-mission/application/path-diary-private-evidence-reader";
import type {R2PostAttachmentStorage} from "../infrastructure/r2/r2-post-attachment-storage";
import type {PostImageMime} from "./post-image-integrity";

type Input={centerId:string;postId:string;attachmentId:string;diaryId:string;evidenceId:string;transform:"RAW"|"RETOUCHED";expectedVersion:number;expectedAttachmentVersion:number;idempotencyKey:string};
type Row={claim_id:string;student_id:string;path_key:string;teaching_context_key:string;running_class_id:string|null;post_version:number;post_status:string;claim_state:string;attachment_version:number;attachment_state:string;mime_type:PostImageMime;byte_size:number;checksum_sha256:string;storage_etag:string|null;storage_version:string|null;source_checksum:string};
type Receipt={fingerprint:string;attachment_id:string;committed_version:number};
function fail(status:400|403|404|409):never{
 throw new DomainError({code:status===400?ErrorCode.InvalidInput:status===403?ErrorCode.AccessPermissionDenied:status===404?ErrorCode.NotFound:ErrorCode.Conflict,message:"Post Diary provenance rejected",category:status===400?"validation":status===403?"forbidden":status===404?"not_found":"conflict",httpStatus:status});
}
async function digest(bytes:ArrayBuffer){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");}
function hash(text:string){return digest(new TextEncoder().encode(text).buffer);}
export class PostDiaryProvenanceService {
 constructor(private readonly db:D1Database,private readonly authority:PostDiarySelectionAuthority,private readonly source:Pick<PathDiaryPrivateEvidenceReader,"read">,private readonly target:Pick<R2PostAttachmentStorage,"readPinned">,private readonly clock=()=>new Date()){}
 private async scoped(ctx:RequestContext,principal:AccessPrincipal,i:Input){
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==principal.userId||ctx.actor.subject!==principal.externalSubject||ctx.actor.support||principal.externalProvider==="support")fail(403);
  await this.authority.authorizePost(ctx,principal,{centerId:i.centerId,postId:i.postId});
  const row=await this.db.prepare("SELECT c.id claim_id,p.student_id,d.path_key,d.teaching_context_key,d.running_class_id,p.version post_version,p.status post_status,c.state claim_state,a.version attachment_version,a.state attachment_state,a.mime_type,a.byte_size,a.checksum_sha256,a.storage_etag,a.storage_version,e.checksum_sha256 source_checksum FROM piner_post_drafts p JOIN centers ce ON ce.id=p.center_id AND ce.status='active' JOIN student_profile_identity_view s ON s.id=p.student_id AND s.person_id=p.subject_person_id AND s.status='ACTIVE' JOIN student_center_affiliations f ON f.student_profile_id=p.student_id AND f.center_id=p.center_id JOIN piner_post_diary_claims c ON c.post_id=p.id AND c.center_id=p.center_id AND c.student_id=p.student_id AND c.person_id=p.subject_person_id JOIN learning_path_diaries d ON d.id=c.diary_id AND d.center_id=c.center_id AND d.student_id=c.student_id JOIN learning_path_diary_private_evidence e ON e.diary_id=d.id AND e.center_id=d.center_id JOIN piner_post_attachments a ON a.post_id=p.id AND a.center_id=p.center_id AND a.student_id=p.student_id WHERE p.id=? AND p.center_id=? AND p.program_key='AFTERSCHOOL' AND d.id=? AND e.id=? AND a.id=? ORDER BY c.claimed_post_version DESC LIMIT 1").bind(i.postId,i.centerId,i.diaryId,i.evidenceId,i.attachmentId).first<Row>();
  if(!row)fail(404);
  await this.authority.authorizeDiary(ctx,principal,{diaryId:i.diaryId,centerId:i.centerId,studentId:row.student_id,pathKey:row.path_key,teachingContextKey:row.teaching_context_key,runningClassId:row.running_class_id});
  return row;
 }
 private current(r:Row,i:Input){
  if(r.post_status!=="DRAFT"||r.claim_state!=="ACTIVE"||r.attachment_state!=="READY"||r.post_version!==i.expectedVersion||r.attachment_version!==i.expectedAttachmentVersion||!r.storage_etag||!r.storage_version)fail(409);
 }
 async link(ctx:RequestContext,principal:AccessPrincipal,i:Input){
  if(![i.centerId,i.postId,i.attachmentId,i.diaryId,i.evidenceId].every(isCanonicalId)||!["RAW","RETOUCHED"].includes(i.transform)||![i.expectedVersion,i.expectedAttachmentVersion].every(v=>Number.isSafeInteger(v)&&v>=1&&v<Number.MAX_SAFE_INTEGER)||!(/^[A-Za-z0-9._:-]{16,128}$/).test(i.idempotencyKey))fail(400);
  const kh=await hash(i.idempotencyKey),fp=await hash(JSON.stringify([i.postId,i.attachmentId,i.diaryId,i.evidenceId,i.transform,i.expectedVersion,i.expectedAttachmentVersion]));
  const replay=async()=>{
   await this.scoped(ctx,principal,i);
   const r=await this.db.prepare("SELECT fingerprint,attachment_id,committed_version FROM piner_post_diary_provenance_receipts WHERE actor_id=? AND center_id=? AND key_hash=?").bind(principal.userId,i.centerId,kh).first<Receipt>();
   if(!r)return null;if(r.fingerprint!==fp||r.attachment_id!==i.attachmentId)fail(409);
   return {attachmentId:r.attachment_id,committedVersion:r.committed_version,replayed:true};
  };
  const old=await replay();if(old)return old;
  const r=await this.scoped(ctx,principal,i);this.current(r,i);
  const photo=await this.source.read(ctx,i.diaryId,i.centerId,i.evidenceId);
  const sourceBytes=Uint8Array.from(atob(photo.base64),c=>c.charCodeAt(0));
  const sourceHash=await digest(sourceBytes.buffer);
  if(photo.id!==i.evidenceId||photo.diaryId!==i.diaryId||sourceHash!==r.source_checksum||sourceBytes.length!==photo.byteSize)fail(409);
  const targetBytes=await this.target.readPinned(i.attachmentId,{mimeType:r.mime_type,byteSize:r.byte_size,checksumSha256:r.checksum_sha256},{etag:r.storage_etag!,version:r.storage_version!});
  const targetHash=await digest(targetBytes);
  if(targetHash!==r.checksum_sha256||targetBytes.byteLength!==r.byte_size||(i.transform==="RAW"&&(sourceHash!==targetHash||photo.mimeType!==r.mime_type)))fail(409);
  const fresh=await this.scoped(ctx,principal,i);this.current(fresh,i);
  if(JSON.stringify(fresh)!==JSON.stringify(r))fail(409);
  const now=this.clock().toISOString(),next=i.expectedVersion+1;
  const event=createAuditEvent(ctx,"piner.post.diary_provenance_linked","piner_post_draft",parseCanonicalId(i.postId),{centerId:i.centerId,attachmentId:i.attachmentId,diaryId:i.diaryId,evidenceId:i.evidenceId,transform:i.transform,fromVersion:i.expectedVersion,toVersion:next},undefined,now);
  try{await new D1AtomicWriter(this.db).commit([
   this.db.prepare("UPDATE piner_post_drafts SET version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND center_id=? AND status='DRAFT' AND version=? AND EXISTS(SELECT 1 FROM piner_post_attachments a JOIN media_assets m ON m.id=a.media_asset_id AND m.status='ready' AND m.provider='r2' AND m.delivery_class='PROTECTED_MEMBER' AND m.bucket=a.bucket AND m.object_key=a.object_key AND m.mime_type=a.mime_type AND m.byte_size=a.byte_size AND m.checksum_sha256=a.checksum_sha256 WHERE a.id=? AND a.post_id=piner_post_drafts.id AND a.state='READY' AND a.version=? AND a.storage_etag=? AND a.storage_version=? AND a.checksum_sha256=?)").bind(now,principal.userId,event.id,i.postId,i.centerId,i.expectedVersion,i.attachmentId,i.expectedAttachmentVersion,r.storage_etag,r.storage_version,targetHash),
   this.db.prepare("INSERT INTO piner_post_attachment_diary_provenance VALUES(?,?,?,?,?,?,?,?,?)").bind(i.attachmentId,r.claim_id,i.evidenceId,i.transform,sourceHash,now,principal.userId,next,event.id),
   new AuditRepository(this.db).prepareAppend(event),
   this.db.prepare("INSERT INTO piner_post_diary_provenance_receipts VALUES(?,?,?,?,?,?,?)").bind(principal.userId,i.centerId,kh,fp,i.attachmentId,next,event.id)
  ]);}catch(e){const raced=await replay();if(raced)return raced;if(/PINER_POST_DIARY_|UNIQUE constraint failed: piner_post_attachment_diary_provenance/.test(String(e)))fail(409);throw e;}
  const committed=await replay();if(!committed)fail(409);return {...committed,replayed:false};
 }
}
