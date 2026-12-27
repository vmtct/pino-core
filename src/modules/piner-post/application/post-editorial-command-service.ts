/** PAP-2400 — unmounted canonical Editorial command. Requires unnumbered rehearsal schema.
 * BO recall uses a separate Center-scoped dispatcher and receipt namespace.
 */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {eligibleDirectPost} from "./bo-direct-publication-service";
import type {HoEditorialAuthority} from "./ho-editorial-authority";
import type {EditorialMediaProof} from "./post-editorial-media-proof";
import {planEditorialTransition,type EditorialAction,type EditorialMedia,type EditorialState,type EditorialScope} from "./post-editorial-contract";

type Command={postId:string;centerId:string;expectedVersion:number;idempotencyKey:string}&(
 {action:"PUBLISH"|"REPUBLISH";caption:string;attachmentIds:readonly string[]}|
 {action:"HIDE"}|{action:"RETURN";returnReason:string});
type Receipt={post_id:string;action:EditorialAction;fingerprint:string;committed_version:number;submitted_version:number};
type Parent={id:string;center_id:string;subject_person_id:string;student_id:string|null;program_key:"AFTERSCHOOL"|"MYTIME";status:string;version:number;editorial_version:number|null;editorial_action:string|null};
const names={PUBLISH:"piner.post.published",REPUBLISH:"piner.post.republished",HIDE:"piner.post.hidden",RETURN:"piner.post.returned"} as const;
function fail(httpStatus:400|404|409):never{
 throw new DomainError({code:httpStatus===400?ErrorCode.InvalidInput:httpStatus===404?ErrorCode.NotFound:ErrorCode.Conflict,
 message:"Editorial command rejected",category:httpStatus===400?"validation":httpStatus===404?"not_found":"conflict",httpStatus});
}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
function normalize(input:Command):Command{
 if(![input.postId,input.centerId].every(isCanonicalId)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<2||
 input.expectedVersion>=Number.MAX_SAFE_INTEGER||!(/^[A-Za-z0-9_-]{16,128}$/).test(input.idempotencyKey))fail(400);
 const common={postId:input.postId,centerId:input.centerId,expectedVersion:input.expectedVersion,idempotencyKey:input.idempotencyKey};
 switch(input.action){
 case "RETURN":
  if(typeof input.returnReason!=="string"||!input.returnReason.trim()||input.returnReason.trim().length>2000)fail(400);
  return {...common,action:input.action,returnReason:input.returnReason.trim()};
 case "HIDE":return {...common,action:input.action};
 case "PUBLISH":case "REPUBLISH":
  if(typeof input.caption!=="string"||!input.caption.trim()||input.caption.length>2000||
   !Array.isArray(input.attachmentIds)||input.attachmentIds.length<1||input.attachmentIds.length>5||
   !input.attachmentIds.every(isCanonicalId)||new Set(input.attachmentIds).size!==input.attachmentIds.length)fail(400);
  return {...common,action:input.action,caption:input.caption,attachmentIds:Object.freeze([...input.attachmentIds])};
 default:fail(400);
 }
}
const parentSQL=`SELECT p.id,p.center_id,p.subject_person_id,p.student_id,p.program_key,p.status,p.version,e.editorial_version,e.action editorial_action
 FROM piner_post_drafts p LEFT JOIN piner_post_editorial_events e ON e.post_id=p.id AND e.editorial_version=(SELECT MAX(x.editorial_version) FROM piner_post_editorial_events x WHERE x.post_id=p.id)
 WHERE p.id=? AND p.center_id=?`;
const scopedParent=`EXISTS(SELECT 1 FROM piner_post_drafts p WHERE p.id=? AND p.center_id=? AND p.subject_person_id=? AND p.student_id IS ? AND p.program_key=? AND p.status='PENDING_APPROVAL' AND p.version=?)`;
const pinsMatch=`NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(
 SELECT 1 FROM piner_post_attachments a JOIN media_assets z ON z.id=a.media_asset_id
 WHERE a.id=json_extract(j.value,'$.attachment_id') AND a.post_id=? AND a.center_id=? AND a.state='READY'
 AND a.version=json_extract(j.value,'$.attachment_version') AND a.media_asset_id=json_extract(j.value,'$.media_asset_id')
 AND a.bucket=json_extract(j.value,'$.bucket') AND a.object_key=json_extract(j.value,'$.object_key')
 AND a.mime_type=json_extract(j.value,'$.mime_type') AND a.byte_size=json_extract(j.value,'$.byte_size')
 AND a.checksum_sha256=json_extract(j.value,'$.checksum_sha256') AND a.storage_etag=json_extract(j.value,'$.storage_etag')
 AND a.storage_version=json_extract(j.value,'$.storage_version')
 AND z.status='ready' AND z.provider='r2' AND z.delivery_class='PROTECTED_MEMBER'
 AND z.bucket=a.bucket AND z.object_key=a.object_key AND z.mime_type=a.mime_type AND z.byte_size=a.byte_size AND z.checksum_sha256=a.checksum_sha256
 ))`;
export class EditorialCommandService {
 constructor(private readonly db:D1Database,private readonly authority:Pick<HoEditorialAuthority,"require">,
  private readonly mediaProof:Pick<EditorialMediaProof,"verify">,private readonly clock=()=>new Date(),private readonly bo?:{reason:string|null}){}
 private async parent(input:Command){
  const p=await this.db.prepare(parentSQL).bind(input.postId,input.centerId).first<Parent>();if(!p)fail(404);return p;
 }
 private async receipt(principal:AccessPrincipal,input:Command,key:string,fingerprint:string,authorize:()=>Promise<void>){
  const rows=(await this.db.prepare(`SELECT post_id,action,fingerprint,editorial_version committed_version,submitted_version FROM piner_post_editorial_events WHERE actor_id=? AND center_id=? AND key_hash=?
   UNION ALL SELECT post_id,'RETURN' action,fingerprint,committed_version,submitted_version FROM piner_post_editorial_returns WHERE actor_id=? AND center_id=? AND key_hash=? LIMIT 2`)
   .bind(principal.userId,input.centerId,key,principal.userId,input.centerId,key).all<Receipt>()).results;
  if(!rows.length)return null;
  const r=rows[0];if(rows.length!==1||!r||r.post_id!==input.postId||r.action!==input.action||r.fingerprint!==fingerprint)fail(409);
  await this.parent(input);await authorize();
  return {postId:r.post_id,centerId:input.centerId,action:r.action,committedVersion:r.committed_version,submittedVersion:r.submitted_version,replayed:true};
 }
 async execute(ctx:RequestContext,principal:AccessPrincipal,surface:string,raw:Command){
  const authorize=()=>this.authority.require(ctx,principal,surface,"manage");
  await authorize();
  const input=normalize(raw);
  const {idempotencyKey,...body}=input;
  if(this.bo && (surface!=="BO" || (input.action!=="HIDE"&&input.action!=="REPUBLISH") || (input.action==="HIDE"&&!this.bo.reason?.trim())))fail(400);
  const key=await hash(this.bo?"BO_RECALL:"+idempotencyKey:idempotencyKey),fingerprint=await hash(JSON.stringify(this.bo?{...body,reason:this.bo.reason}:body));
  const prior=await this.receipt(principal,input,key,fingerprint,authorize);if(prior)return prior;
  const p=await this.parent(input);
  if(p.status!=="PENDING_APPROVAL")fail(409);
  const scope:EditorialScope={postId:p.id,centerId:p.center_id,personId:p.subject_person_id,studentId:p.student_id,programKey:p.program_key};
  const state:EditorialState={scope,status:p.editorial_action==="HIDE"?"HIDDEN":p.editorial_action==="PUBLISH"||p.editorial_action==="REPUBLISH"?"PUBLISHED":"PENDING_APPROVAL",
   version:p.editorial_version??p.version,submittedVersion:p.version,
   publishedVersion:p.editorial_action==="HIDE"&&p.editorial_version!==null?p.editorial_version-1:p.editorial_version};
  if(state.version!==input.expectedVersion)fail(409);
  let plan;
  let pins:Awaited<ReturnType<EditorialMediaProof["verify"]>>=[];
  if(input.action==="PUBLISH"||input.action==="REPUBLISH"){
   const media=(await this.db.prepare("SELECT attachment_id attachmentId,attachment_version attachmentVersion,media_asset_id mediaAssetId FROM piner_post_submission_media WHERE post_id=? AND submitted_version=? ORDER BY position LIMIT 6").bind(p.id,p.version).all<EditorialMedia>()).results;
   const selected=input.attachmentIds.map(id=>{const m=media.find(x=>x.attachmentId===id);if(!m)fail(409);return m;});
   plan=planEditorialTransition(state,{action:input.action,expectedVersion:input.expectedVersion},{scope,submittedVersion:p.version,media},{scope,submittedVersion:p.version,caption:input.caption,media:selected});
   if(!plan?.publication)fail(409);
   pins=await this.mediaProof.verify({scope,submittedVersion:p.version,media:plan.publication.media},authorize);
   if(pins.length!==selected.length||pins.some((r,i)=>r.attachment_id!==selected[i]?.attachmentId||r.attachment_version!==selected[i]?.attachmentVersion||r.media_asset_id!==selected[i]?.mediaAssetId))fail(409);
  }else if(input.action==="RETURN"){
   plan=planEditorialTransition(state,{action:input.action,expectedVersion:input.expectedVersion,returnReason:input.returnReason});
  }else plan=planEditorialTransition(state,{action:"HIDE",expectedVersion:input.expectedVersion});
  if(!plan)fail(409);
  const now=this.clock().toISOString();
  const event=createAuditEvent(ctx,names[input.action],"piner_post_draft",parseCanonicalId(p.id),
   {...(this.bo?{publicationSource:"BO_DIRECT",reason:this.bo.reason}:{}),centerId:p.center_id,submittedVersion:p.version,fromVersion:state.version,toVersion:plan.version,
    ...(plan.returnReason!==null?{reason:plan.returnReason}:{}),...(plan.publication?{attachmentIds:plan.publication.media.map(m=>m.attachmentId)}:{})},
   {type:"user",id:principal.userId},now);
  const scopeArgs=[p.id,p.center_id,p.subject_person_id,p.student_id,p.program_key,p.version];
  let write:D1PreparedStatement;
  if(input.action==="RETURN"){
   write=this.db.prepare("INSERT INTO piner_post_editorial_returns VALUES(CASE WHEN "+scopedParent+" THEN ? ELSE NULL END,?,?,?,?,?,?,?,?,?)")
    .bind(...scopeArgs,p.id,p.version,plan.version,p.center_id,principal.userId,now,plan.returnReason,key,fingerprint,event.id);
  }else{
   // Recheck the recipient in the same write that makes a BO revision visible.
   const parentGuard=this.bo&&plan.publication?scopedParent.slice(0,-1)+" AND "+eligibleDirectPost+")":scopedParent;
   const guard=parentGuard+(plan.publication?" AND "+pinsMatch:"");
   const pinArgs=plan.publication?[JSON.stringify(pins),p.id,p.center_id]:[];
   write=this.db.prepare("INSERT INTO piner_post_editorial_events VALUES(CASE WHEN "+guard+" THEN ? ELSE NULL END,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(...scopeArgs,...pinArgs,p.id,p.version,plan.version,input.action,p.center_id,principal.userId,now,plan.publication?.caption??null,
    plan.publication?JSON.stringify(plan.publication.media.map(m=>m.attachmentId)):null,key,fingerprint,event.id);
  }
  await authorize();
  try{await new D1AtomicWriter(this.db).commit([new AuditRepository(this.db).prepareAppend(event),write]);}
  catch(e){
   const raced=await this.receipt(principal,input,key,fingerprint,authorize);if(raced)return raced;
   if(/PINER_POST_|NOT NULL constraint|UNIQUE constraint|CHECK constraint/.test(String(e)))fail(409);
   throw e;
  }
  const committed=await this.receipt(principal,input,key,fingerprint,authorize);if(!committed)fail(409);
  return {...committed,replayed:false};
 }
}
