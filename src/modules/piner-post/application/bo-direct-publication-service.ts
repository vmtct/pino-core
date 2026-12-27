/** PAP-2472: unmounted BO direct private publication candidate.
 * Separate authority, immutable receipt and one atomic transaction. No route or permission grant.
 */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {AccessService} from "../../access-control/application/access-service";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {planBoDirectPublication} from "./bo-direct-publication-plan";
import type {DraftPublicationMediaProof} from "./bo-direct-publication-media-proof";
import type {EditorialScope,EditorialStatus} from "./post-editorial-contract";

export const BO_DIRECT_PUBLISH_PERMISSION="piner.post.publish";
type Scope=Readonly<{postId:string;centerId:string}>;
type Input=Readonly<Scope&{expectedVersion:number;attachmentIds:readonly string[];idempotencyKey:string}>;
type Access=Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize"|"getAuthorizedBoFeatureCenterScope"|"getAuthorizedCenterScope"|"hasFounderCenterAuthority">;
function fail(status:400|403|404|409):never{
 throw new DomainError({code:status===400?ErrorCode.InvalidInput:status===403?ErrorCode.AccessPermissionDenied:status===404?ErrorCode.NotFound:ErrorCode.Conflict,
 message:"BO direct publication rejected",category:status===400?"validation":status===403?"forbidden":status===404?"not_found":"conflict",httpStatus:status});
}
export class BoDirectPublicationAuthority{
 constructor(private readonly db:D1Database,private readonly access:Access,private readonly clock=()=>new Date()){}
 async require(ctx:RequestContext,p:AccessPrincipal,scope:Scope){
  if((ctx.environment!=="development"&&ctx.environment!=="staging")||ctx.actor?.actorType!=="user"||
    ctx.actor.actorId!==p.userId||ctx.actor.subject!==p.externalSubject||ctx.actor.support||p.externalProvider==="support"||
    !isCanonicalId(scope.centerId)||!isCanonicalId(scope.postId))fail(403);
  const centerId=parseCanonicalId<"center">(scope.centerId),at=this.clock().toISOString();
  await this.access.validatePrincipal(p);
  for(const permission of ["piner.post.view",BO_DIRECT_PUBLISH_PERMISSION]){
   const feature=await this.access.getAuthorizedBoFeatureCenterScope(p,permission,at),direct=await this.access.getAuthorizedCenterScope(p,permission,at);
   if(!feature.global&&!feature.centerIds.includes(centerId))fail(403);
   if(direct.global&&!await this.access.hasFounderCenterAuthority(p,centerId))fail(403);
   await this.access.authorizeSurface(p,"BO",{centerId});
   await this.access.authorize(p,permission,{centerId},at);
  }
  if(!await this.db.prepare("SELECT 1 FROM centers WHERE id=? AND status='active'").bind(centerId).first())fail(403);
 }
}
type Parent={id:string;center_id:string;subject_person_id:string;student_id:string|null;program_key:EditorialScope["programKey"];status:EditorialStatus;version:number;caption:string};
type Receipt={post_id:string;fingerprint:string;submitted_version:number;editorial_version:number;action:string;source:string;submit_source:string;submit_actor:string;};
export const eligibleDirectPost=`p.subject_person_id IS NOT NULL AND EXISTS(SELECT 1 FROM centers c WHERE c.id=p.center_id AND c.status='active')
 AND ((p.program_key='AFTERSCHOOL' AND EXISTS(SELECT 1 FROM student_profiles s JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=p.center_id
 WHERE s.id=p.student_id AND s.status='ACTIVE' AND (EXISTS(SELECT 1 FROM person_student_profile_links l WHERE l.student_profile_id=s.id AND l.person_id=p.subject_person_id)
 OR EXISTS(SELECT 1 FROM person_student_profile_explicit_links l WHERE l.student_profile_id=s.id AND l.person_id=p.subject_person_id))))
 OR (p.program_key='MYTIME' AND p.student_id IS NULL AND EXISTS(SELECT 1 FROM mytime_guest_profiles g WHERE g.person_id=p.subject_person_id AND g.center_id=p.center_id)))`;
const parentSQL=`SELECT p.id,p.center_id,p.subject_person_id,p.student_id,p.program_key,p.status,p.version,p.caption
 FROM piner_post_drafts p WHERE p.id=? AND p.center_id=? AND ${eligibleDirectPost}`;
const pinGuard=`EXISTS(SELECT 1 FROM piner_post_drafts p WHERE p.id=? AND p.center_id=? AND p.subject_person_id=? AND p.student_id IS ?
 AND p.program_key=? AND p.status='PENDING_APPROVAL' AND p.version=? AND p.caption=? AND p.last_audit_event_id=? AND ${eligibleDirectPost}
 AND p.submission_order_json=?
 AND (SELECT count(*) FROM piner_post_submission_media m WHERE m.post_id=p.id AND m.submitted_version=p.version)=json_array_length(?)
 AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(
 SELECT 1 FROM piner_post_submission_media m
 JOIN piner_post_attachments a ON a.id=m.attachment_id AND a.post_id=p.id AND a.center_id=p.center_id AND a.student_id IS p.student_id
 JOIN media_assets z ON z.id=a.media_asset_id AND z.provider='r2' AND z.status='ready' AND z.delivery_class='PROTECTED_MEMBER'
 AND z.bucket=a.bucket AND z.object_key=a.object_key AND z.mime_type=a.mime_type AND z.byte_size=a.byte_size AND z.checksum_sha256=a.checksum_sha256
 WHERE m.post_id=p.id AND m.submitted_version=p.version AND m.position=CAST(j.key AS INTEGER)+1
 AND m.attachment_id=json_extract(j.value,'$.attachment_id') AND m.attachment_version=json_extract(j.value,'$.attachment_version')
 AND m.media_asset_id=json_extract(j.value,'$.media_asset_id') AND a.state='READY' AND a.version=m.attachment_version AND a.media_asset_id=m.media_asset_id
 AND a.bucket=json_extract(j.value,'$.bucket') AND a.object_key=json_extract(j.value,'$.object_key')
 AND a.mime_type=json_extract(j.value,'$.mime_type') AND a.byte_size=json_extract(j.value,'$.byte_size')
 AND a.checksum_sha256=json_extract(j.value,'$.checksum_sha256') AND a.storage_etag=json_extract(j.value,'$.storage_etag')
 AND a.storage_version=json_extract(j.value,'$.storage_version'))))`;
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),n=>n.toString(16).padStart(2,"0")).join("");}
function normalize(raw:Input):Input{
 if(typeof raw.postId!=="string"||typeof raw.centerId!=="string"||![raw.postId,raw.centerId].every(isCanonicalId)||
    !Number.isSafeInteger(raw.expectedVersion)||raw.expectedVersion<1||raw.expectedVersion>Number.MAX_SAFE_INTEGER-2||
    typeof raw.idempotencyKey!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(raw.idempotencyKey)||
    !Array.isArray(raw.attachmentIds)||raw.attachmentIds.length<1||raw.attachmentIds.length>5||
    !raw.attachmentIds.every(x=>typeof x==="string"&&isCanonicalId(x))||new Set(raw.attachmentIds).size!==raw.attachmentIds.length)fail(400);
 return Object.freeze({postId:raw.postId,centerId:raw.centerId,expectedVersion:raw.expectedVersion,attachmentIds:Object.freeze([...raw.attachmentIds]),idempotencyKey:raw.idempotencyKey});
}
export class BoDirectPublicationService{
 constructor(private readonly db:D1Database,private readonly authority:Pick<BoDirectPublicationAuthority,"require">,
  private readonly media:Pick<DraftPublicationMediaProof,"verify">,private readonly clock=()=>new Date()){}
 private async parent(input:Scope){
  const p=await this.db.prepare(parentSQL).bind(input.postId,input.centerId).first<Parent>();if(!p)fail(404);return p;
 }
 private async receipt(p:AccessPrincipal,input:Input,key:string,fingerprint:string,authorize:()=>Promise<void>){
  const r=await this.db.prepare(`SELECT e.post_id,e.fingerprint,e.submitted_version,e.editorial_version,e.action,
   json_extract(a.payload_json,'$.publicationSource') source,json_extract(b.payload_json,'$.publicationSource') submit_source,s.submitted_by_user_id submit_actor
   FROM piner_post_editorial_events e JOIN audit_events a ON a.id=e.audit_event_id
   JOIN piner_post_submissions s ON s.post_id=e.post_id AND s.submitted_version=e.submitted_version
   JOIN audit_events b ON b.id=s.audit_event_id WHERE e.actor_id=? AND e.center_id=? AND e.key_hash=?`).bind(p.userId,input.centerId,key).first<Receipt>();
  if(!r)return null;
  if(r.post_id!==input.postId||r.fingerprint!==fingerprint||r.action!=="PUBLISH"||r.source!=="BO_DIRECT"||r.submit_source!=="BO_DIRECT"||
    r.submit_actor!==p.userId||r.submitted_version!==input.expectedVersion+1||r.editorial_version!==input.expectedVersion+2)fail(409);
  await authorize();await this.parent(input);await authorize();
  return Object.freeze({action:"DIRECT_PUBLISH" as const,postId:r.post_id,centerId:input.centerId,submittedVersion:r.submitted_version,committedVersion:r.editorial_version,replayed:true});
 }
 async execute(ctx:RequestContext,principal:AccessPrincipal,raw:Input){
  const input=normalize(raw),authorize=()=>this.authority.require(ctx,principal,input);
  await authorize();
  const key=await hash("BO_DIRECT_PUBLISH:"+input.idempotencyKey);
  const fingerprint=await hash(JSON.stringify(["BO_DIRECT_PUBLISH",input.postId,input.centerId,input.expectedVersion,input.attachmentIds]));
  const prior=await this.receipt(principal,input,key,fingerprint,authorize);if(prior)return prior;
  const p=await this.parent(input);
  if(p.status!=="DRAFT"||p.version!==input.expectedVersion||!p.caption.trim())fail(409);
  const scope:EditorialScope={postId:p.id,centerId:p.center_id,personId:p.subject_person_id,studentId:p.student_id,programKey:p.program_key};
  const pins=await this.media.verify({scope,expectedVersion:p.version,attachmentIds:input.attachmentIds},authorize);
  const plan=planBoDirectPublication({scope,status:p.status,version:p.version,caption:p.caption},input.expectedVersion,input.attachmentIds,
   pins.map(r=>({attachmentId:r.attachment_id,attachmentVersion:r.attachment_version,mediaAssetId:r.media_asset_id})));
  if(!plan)fail(409);
  const v=plan.submission.submittedVersion,pv=plan.publication.publishedVersion,now=this.clock().toISOString(),order=JSON.stringify(input.attachmentIds),pinJSON=JSON.stringify(pins);
  const common={centerId:p.center_id,personId:p.subject_person_id,programKey:p.program_key,attachmentIds:input.attachmentIds,publicationSource:"BO_DIRECT"};
  const actor={type:"user",id:principal.userId};
  const submit=createAuditEvent(ctx,"piner.post.submitted","piner_post_draft",parseCanonicalId(p.id),{...common,fromVersion:p.version,toVersion:v},actor,now);
  const publish=createAuditEvent(ctx,"piner.post.published","piner_post_draft",parseCanonicalId(p.id),{...common,submittedVersion:v,fromVersion:v,toVersion:pv},actor,now);
  const audit=new AuditRepository(this.db);
  const update=this.db.prepare(`UPDATE piner_post_drafts AS p SET status='PENDING_APPROVAL',submission_order_json=?,version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=?
   WHERE p.id=? AND p.center_id=? AND p.subject_person_id=? AND p.student_id IS ? AND p.program_key=? AND p.status='DRAFT' AND p.version=? AND p.caption=? AND ${eligibleDirectPost}`)
   .bind(order,now,principal.userId,submit.id,p.id,p.center_id,p.subject_person_id,p.student_id,p.program_key,p.version,p.caption);
  const write=this.db.prepare("INSERT INTO piner_post_editorial_events VALUES(CASE WHEN "+pinGuard+" THEN ? ELSE NULL END,?,?,?,?,?,?,?,?,?,?,?)")
   .bind(p.id,p.center_id,p.subject_person_id,p.student_id,p.program_key,v,p.caption,submit.id,order,pinJSON,pinJSON,
    p.id,v,pv,"PUBLISH",p.center_id,principal.userId,now,p.caption,order,key,fingerprint,publish.id);
  await authorize();
  try{await new D1AtomicWriter(this.db).commit([update,audit.prepareAppend(submit),audit.prepareAppend(publish),write]);}
  catch(e){
   const raced=await this.receipt(principal,input,key,fingerprint,authorize);if(raced)return raced;
   if(/PINER_POST_|NOT NULL constraint|UNIQUE constraint|CHECK constraint/.test(String(e)))fail(409);
   throw e;
  }
  const committed=await this.receipt(principal,input,key,fingerprint,authorize);if(!committed)fail(409);
  return Object.freeze({...committed,replayed:false});
 }
}
