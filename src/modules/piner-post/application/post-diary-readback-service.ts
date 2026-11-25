/** PAP-2390 / PNR-APP-HUB. Unmounted authoritative current Post Diary readback. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {PostDiarySelectionAuthority} from "./post-diary-selection-service";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
type Scope={postId:string;centerId:string};
type Parent={id:string;center_id:string;student_id:string;subject_person_id:string;version:number;status:"DRAFT"|"PENDING_APPROVAL"};
type Source={id:string;center_id:string;student_id:string;teaching_context_key:string;path_key:string;running_class_id:string|null;registered_at:string};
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
 async read(ctx:RequestContext,p:AccessPrincipal,s:Scope){
  const parent=await this.parent(ctx,p,s);
  const active=(await this.db.prepare("SELECT d.id,d.center_id,d.student_id,d.teaching_context_key,d.path_key,d.running_class_id,d.registered_at FROM piner_post_diary_claims c JOIN learning_path_diaries d ON d.id=c.diary_id AND d.center_id=c.center_id AND d.student_id=c.student_id WHERE c.post_id=? AND c.state='ACTIVE' AND c.center_id=? AND c.student_id=? AND c.person_id=? ORDER BY d.id LIMIT 21").bind(parent.id,parent.center_id,parent.student_id,parent.subject_person_id).all<Source>()).results;
  if(active.length>20)fail(409);
  for(const d of active)await this.authorizeSource(ctx,p,d);
  const provenance=(await this.db.prepare("SELECT a.id attachment_id,c.diary_id,v.evidence_id,v.transform,a.version attachment_version FROM piner_post_attachment_diary_provenance v JOIN piner_post_diary_claims c ON c.id=v.claim_id AND c.state='ACTIVE' JOIN piner_post_attachments a ON a.id=v.attachment_id AND a.post_id=c.post_id AND a.state='READY' JOIN learning_path_diary_private_evidence e ON e.id=v.evidence_id AND e.diary_id=c.diary_id AND e.center_id=c.center_id WHERE c.post_id=? AND c.center_id=? AND c.student_id=? AND c.person_id=? AND a.center_id=c.center_id AND a.student_id=c.student_id ORDER BY a.id LIMIT 6").bind(parent.id,parent.center_id,parent.student_id,parent.subject_person_id).all<Provenance>()).results;
  if(provenance.length>5||provenance.some(v=>!active.some(d=>d.id===v.diary_id)))fail(409);
  const order=parent.status==="PENDING_APPROVAL"?(await this.db.prepare("SELECT m.attachment_id FROM piner_post_submission_media m JOIN piner_post_submissions s ON s.post_id=m.post_id WHERE m.post_id=? AND s.submitted_version=? ORDER BY m.position LIMIT 6").bind(parent.id,parent.version).all<{attachment_id:string}>()).results.map(v=>v.attachment_id):null;
  if(order&&(order.length<1||order.length>5))fail(409);
  for(const d of active)await this.authorizeSource(ctx,p,d);
  const fresh=await this.parent(ctx,p,s);
  if(JSON.stringify(fresh)!==JSON.stringify(parent))fail(409);
  return {postId:parent.id,centerId:parent.center_id,version:parent.version,status:parent.status,diaryIds:active.map(d=>d.id),provenance:provenance.map(v=>({attachmentId:v.attachment_id,diaryId:v.diary_id,evidenceId:v.evidence_id,transform:v.transform,attachmentVersion:v.attachment_version})),submittedAttachmentIds:order};
 }
}
