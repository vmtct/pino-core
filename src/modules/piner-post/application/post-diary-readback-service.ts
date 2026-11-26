/** PAP-2390 / PNR-APP-HUB. Unmounted authoritative current Post Diary readback. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {PathDiaryPrivateEvidenceReader} from "../../learning-mission/application/path-diary-private-evidence-reader";
import type {PostDiarySelectionAuthority} from "./post-diary-selection-service";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
type Scope={postId:string;centerId:string};
type Parent={id:string;center_id:string;student_id:string;subject_person_id:string;version:number;status:"DRAFT"|"PENDING_APPROVAL"};
type Source={id:string;center_id:string;student_id:string;teaching_context_key:string;path_key:string;running_class_id:string|null;registered_at:string};
type DiscoverySource=Source&{claim_state:"SELECTED"|"USED"|"AVAILABLE"};
type Provenance={attachment_id:string;diary_id:string;evidence_id:string;transform:"RAW"|"RETOUCHED";attachment_version:number};
function fail(status:400|403|404|409):never{throw new DomainError({code:status===400?ErrorCode.InvalidInput:status===403?ErrorCode.AccessPermissionDenied:status===404?ErrorCode.NotFound:ErrorCode.Conflict,message:"Post Diary readback rejected",category:status===400?"validation":status===403?"forbidden":status===404?"not_found":"conflict",httpStatus:status});}
export class PostDiaryReadbackService{
 constructor(private readonly db:D1Database,private readonly authority:PostDiarySelectionAuthority){}
 private async parent(ctx:RequestContext,p:AccessPrincipal,s:Scope){
  if(ctx.environment!=="staging"&&ctx.environment!=="development")fail(403);
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==p.userId||ctx.actor.subject!==p.externalSubject||ctx.actor.support||p.externalProvider==="support")fail(403);
  if(!isCanonicalId(s.centerId)||!isCanonicalId(s.postId))fail(400);
  await this.authority.authorizePost(ctx,p,s);
  const row=await this.db.prepare("SELECT p.id,p.center_id,p.student_id,p.subject_person_id,p.version,p.status FROM piner_post_drafts p JOIN centers c ON c.id=p.center_id AND c.status='active' JOIN student_profile_identity_view s ON s.id=p.student_id AND s.person_id=p.subject_person_id AND s.status='ACTIVE' JOIN student_center_affiliations a ON a.student_profile_id=p.student_id AND a.center_id=p.center_id WHERE p.id=? AND p.center_id=? AND p.program_key='AFTERSCHOOL'").bind(s.postId,s.centerId).first<Parent>();
  if(!row)fail(404);return row;
 }
 private authorizeSource(ctx:RequestContext,p:AccessPrincipal,d:Source){return this.authority.authorizeDiary(ctx,p,{diaryId:d.id,centerId:d.center_id,studentId:d.student_id,teachingContextKey:d.teaching_context_key,pathKey:d.path_key,runningClassId:d.running_class_id});}
 private discoveryQuery="SELECT d.id,d.center_id,d.student_id,d.teaching_context_key,d.path_key,d.running_class_id,d.registered_at,CASE WHEN EXISTS(SELECT 1 FROM piner_post_diary_claims c WHERE c.diary_id=d.id AND c.state='ACTIVE' AND c.post_id=?) THEN 'SELECTED' WHEN EXISTS(SELECT 1 FROM piner_post_diary_claims c WHERE c.diary_id=d.id AND c.state='ACTIVE') THEN 'USED' ELSE 'AVAILABLE' END claim_state FROM learning_path_diaries d WHERE d.center_id=? AND d.student_id=? AND EXISTS(SELECT 1 FROM learning_path_diary_private_evidence e WHERE e.diary_id=d.id AND e.center_id=d.center_id)";
 private async freshSource(ctx:RequestContext,p:AccessPrincipal,parent:Parent,d:DiscoverySource){
  const row=await this.db.prepare(this.discoveryQuery+" AND d.id=?").bind(parent.id,parent.center_id,parent.student_id,d.id).first<DiscoverySource>();
  if(!row||JSON.stringify(row)!==JSON.stringify(d))fail(409);
  await this.authorizeSource(ctx,p,row);
 }
 async discover(ctx:RequestContext,p:AccessPrincipal,s:Scope,options:{after?:string;limit?:number}={}){
  const parent=await this.parent(ctx,p,s);
  const limit=options.limit??10,after=options.after??"";
  if(!Number.isSafeInteger(limit)||limit<1||limit>10||(options.after!==undefined&&!isCanonicalId(after)))fail(400);
  // Only a previously authorized source may be supplied as cursor.
  if(after){const cursor=await this.db.prepare(this.discoveryQuery+" AND d.id=?").bind(parent.id,parent.center_id,parent.student_id,after).first<DiscoverySource>();if(!cursor)fail(404);await this.authorizeSource(ctx,p,cursor);}
  const candidates=(await this.db.prepare(this.discoveryQuery+" AND d.id>? ORDER BY d.id LIMIT 201").bind(parent.id,parent.center_id,parent.student_id,after).all<DiscoverySource>()).results;
  const visible:DiscoverySource[]=[];
  for(const d of candidates.slice(0,200)){
   try{await this.authorizeSource(ctx,p,d);}catch(e){if(e instanceof DomainError&&e.httpStatus===403)continue;throw e;}
   visible.push(d);if(visible.length>limit)break;
  }
  if(candidates.length>200&&visible.length<=limit)fail(409);
  const page=visible.slice(0,limit);
  for(const d of visible)await this.freshSource(ctx,p,parent,d);
  if(JSON.stringify(await this.parent(ctx,p,s))!==JSON.stringify(parent))fail(409);
  return {postId:parent.id,centerId:parent.center_id,version:parent.version,diaries:page.map(d=>({diaryId:d.id,registeredAt:d.registered_at,pathId:d.path_key,runningClassId:d.running_class_id,claimState:d.claim_state})),nextAfter:visible.length>limit?page[page.length-1]!.id:null};
 }
 async photos(ctx:RequestContext,p:AccessPrincipal,s:Scope,diaryId:string,reader:Pick<PathDiaryPrivateEvidenceReader,"list">){
  const parent=await this.parent(ctx,p,s);
  if(!isCanonicalId(diaryId))fail(400);
  const source=await this.db.prepare(this.discoveryQuery+" AND d.id=?").bind(parent.id,parent.center_id,parent.student_id,diaryId).first<DiscoverySource>();
  if(!source)fail(404);
  await this.authorizeSource(ctx,p,source);
  // One Diary per call; reuse pin verification without multiplying R2 HEAD calls across a page.
  const photos=await reader.list(ctx,diaryId,parent.center_id);
  await this.freshSource(ctx,p,parent,source);
  if(JSON.stringify(await this.parent(ctx,p,s))!==JSON.stringify(parent))fail(409);
  if(photos.some(v=>v.diaryId!==diaryId||!isCanonicalId(v.id)))fail(409);
  return {postId:parent.id,centerId:parent.center_id,version:parent.version,diaryId,claimState:source.claim_state,photos:photos.map(v=>({id:v.id,diaryId:v.diaryId,mimeType:v.mimeType,byteSize:v.byteSize,confirmedAt:v.confirmedAt}))};
 }
 async photo(ctx:RequestContext,p:AccessPrincipal,s:Scope,diaryId:string,evidenceId:string,reader:Pick<PathDiaryPrivateEvidenceReader,"read">){
  const parent=await this.parent(ctx,p,s);
  if(!isCanonicalId(diaryId)||!isCanonicalId(evidenceId))fail(400);
  const source=await this.db.prepare(this.discoveryQuery+" AND d.id=?").bind(parent.id,parent.center_id,parent.student_id,diaryId).first<DiscoverySource>();
  if(!source)fail(404);
  await this.authorizeSource(ctx,p,source);
  const photo=await reader.read(ctx,diaryId,parent.center_id,evidenceId);
  await this.freshSource(ctx,p,parent,source);
  if(JSON.stringify(await this.parent(ctx,p,s))!==JSON.stringify(parent))fail(409);
  if(photo.id!==evidenceId||photo.diaryId!==diaryId||!Number.isSafeInteger(photo.byteSize)||photo.byteSize<1||photo.byteSize>2*1024*1024||photo.base64.length!==4*Math.ceil(photo.byteSize/3))fail(409);
  return {id:photo.id,diaryId:photo.diaryId,mimeType:photo.mimeType,byteSize:photo.byteSize,confirmedAt:photo.confirmedAt,base64:photo.base64};
 }
 async read(ctx:RequestContext,p:AccessPrincipal,s:Scope){
  const parent=await this.parent(ctx,p,s);
  const active=(await this.db.prepare("SELECT d.id,d.center_id,d.student_id,d.teaching_context_key,d.path_key,d.running_class_id,d.registered_at FROM piner_post_diary_claims c JOIN learning_path_diaries d ON d.id=c.diary_id AND d.center_id=c.center_id AND d.student_id=c.student_id WHERE c.post_id=? AND c.state='ACTIVE' AND c.center_id=? AND c.student_id=? AND c.person_id=? ORDER BY d.id LIMIT 21").bind(parent.id,parent.center_id,parent.student_id,parent.subject_person_id).all<Source>()).results;
  if(active.length>20)fail(409);
  for(const d of active)await this.authorizeSource(ctx,p,d);
  const provenance=(await this.db.prepare("SELECT a.id attachment_id,c.diary_id,v.evidence_id,v.transform,a.version attachment_version FROM piner_post_attachment_diary_provenance v JOIN piner_post_diary_claims c ON c.id=v.claim_id AND c.state='ACTIVE' JOIN piner_post_attachments a ON a.id=v.attachment_id AND a.post_id=c.post_id AND a.state='READY' JOIN learning_path_diary_private_evidence e ON e.id=v.evidence_id AND e.diary_id=c.diary_id AND e.center_id=c.center_id WHERE c.post_id=? AND c.center_id=? AND c.student_id=? AND c.person_id=? AND a.center_id=c.center_id AND a.student_id=c.student_id ORDER BY a.id LIMIT 6").bind(parent.id,parent.center_id,parent.student_id,parent.subject_person_id).all<Provenance>()).results;
  if(provenance.length>5||provenance.some(v=>!active.some(d=>d.id===v.diary_id)))fail(409);
  const order=parent.status==="PENDING_APPROVAL"?(await this.db.prepare("SELECT m.attachment_id FROM piner_post_submission_media m JOIN piner_post_submissions s ON s.post_id=m.post_id AND s.submitted_version=m.submitted_version WHERE m.post_id=? AND s.submitted_version=? ORDER BY m.position LIMIT 6").bind(parent.id,parent.version).all<{attachment_id:string}>()).results.map(v=>v.attachment_id):null;
  if(order&&(order.length<1||order.length>5))fail(409);
  for(const d of active)await this.authorizeSource(ctx,p,d);
  const fresh=await this.parent(ctx,p,s);
  if(JSON.stringify(fresh)!==JSON.stringify(parent))fail(409);
  return {postId:parent.id,centerId:parent.center_id,version:parent.version,status:parent.status,diaryIds:active.map(d=>d.id),provenance:provenance.map(v=>({attachmentId:v.attachment_id,diaryId:v.diary_id,evidenceId:v.evidence_id,transform:v.transform,attachmentVersion:v.attachment_version})),submittedAttachmentIds:order};
 }
}
