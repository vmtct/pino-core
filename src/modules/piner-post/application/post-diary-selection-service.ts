/** PAP-2382 / PNR-APP-HUB. Unmounted command; trusted action and Diary authorizers are mandatory. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";

type Scope={centerId:string;postId:string};
type DiaryScope={centerId:string;studentId:string;teachingContextKey:string;pathKey:string;runningClassId:string|null;diaryId:string};
export interface PostDiarySelectionAuthority {
 authorizePost(ctx:RequestContext,principal:AccessPrincipal,scope:Scope):Promise<void>;
 authorizeDiary(ctx:RequestContext,principal:AccessPrincipal,scope:DiaryScope):Promise<void>;
}
type Parent={id:string;center_id:string;student_id:string;subject_person_id:string;status:string;version:number};
type Diary={id:string;center_id:string;student_id:string;teaching_context_key:string;path_key:string;running_class_id:string|null};
type Claim={id:string;diary_id:string};
type Receipt={fingerprint:string;post_id:string;committed_version:number;selection_json:string;affected_json:string};
function fail(status:400|403|404|409):never{
 throw new DomainError({code:status===400?ErrorCode.InvalidInput:status===403?ErrorCode.AccessPermissionDenied:status===404?ErrorCode.NotFound:ErrorCode.Conflict,message:"Post Diary selection rejected",category:status===400?"validation":status===403?"forbidden":status===404?"not_found":"conflict",httpStatus:status});
}
function id(v:unknown):string{if(typeof v!=="string"||!isCanonicalId(v))fail(400);return v;}
async function hash(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,"0")).join("");}
export class PostDiarySelectionService {
 constructor(private readonly db:D1Database,private readonly authority:PostDiarySelectionAuthority,private readonly clock:()=>Date=()=>new Date()){}
 private async parent(ctx:RequestContext,principal:AccessPrincipal,scope:Scope){
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==principal.userId||ctx.actor.subject!==principal.externalSubject||ctx.actor.support||principal.externalProvider==="support")fail(403);
  await this.authority.authorizePost(ctx,principal,scope);
  const p=await this.db.prepare("SELECT p.id,p.center_id,p.student_id,p.subject_person_id,p.status,p.version FROM piner_post_drafts p JOIN centers c ON c.id=p.center_id AND c.status='active' JOIN student_profile_identity_view s ON s.id=p.student_id AND s.person_id=p.subject_person_id AND s.status='ACTIVE' JOIN student_center_affiliations a ON a.student_profile_id=p.student_id AND a.center_id=p.center_id WHERE p.id=? AND p.center_id=? AND p.program_key='AFTERSCHOOL'").bind(scope.postId,scope.centerId).first<Parent>();
  if(!p)fail(404);return p;
 }
 private async sources(ctx:RequestContext,principal:AccessPrincipal,p:Parent,ids:string[]){
  for(const diaryId of ids){
   const d=await this.db.prepare("SELECT id,center_id,student_id,teaching_context_key,path_key,running_class_id FROM learning_path_diaries WHERE id=? AND center_id=? AND student_id=?").bind(diaryId,p.center_id,p.student_id).first<Diary>();
   if(!d)fail(404);
   await this.authority.authorizeDiary(ctx,principal,{diaryId:d.id,centerId:d.center_id,studentId:d.student_id,teachingContextKey:d.teaching_context_key,pathKey:d.path_key,runningClassId:d.running_class_id});
  }
 }
 async save(ctx:RequestContext,principal:AccessPrincipal,input:Scope&{expectedVersion:number;diaryIds:unknown;idempotencyKey:string}){
  const scope={centerId:id(input.centerId),postId:id(input.postId)},version=input.expectedVersion;
  if(!Number.isSafeInteger(version)||version<1||version>=Number.MAX_SAFE_INTEGER||!Array.isArray(input.diaryIds)||input.diaryIds.length>20||typeof input.idempotencyKey!=="string"||!/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey))fail(400);
  const selected=input.diaryIds.map(id).sort();if(new Set(selected).size!==selected.length)fail(400);
  const keyHash=await hash(input.idempotencyKey),fingerprint=await hash(JSON.stringify([scope.postId,version,selected]));
  const replay=async()=>{
   const p=await this.parent(ctx,principal,scope);
   const r=await this.db.prepare("SELECT fingerprint,post_id,committed_version,selection_json,affected_json FROM piner_post_diary_selection_receipts WHERE actor_id=? AND center_id=? AND key_hash=?").bind(principal.userId,scope.centerId,keyHash).first<Receipt>();
   if(!r)return null;if(r.fingerprint!==fingerprint||r.post_id!==scope.postId)fail(409);
   await this.sources(ctx,principal,p,JSON.parse(r.affected_json) as string[]);
   return {diaryIds:JSON.parse(r.selection_json) as string[],committedVersion:r.committed_version,replayed:true};
  };
  const prior=await replay();if(prior)return prior;
  const p=await this.parent(ctx,principal,scope);if(p.status!=="DRAFT"||p.version!==version)fail(409);
  const current=(await this.db.prepare("SELECT id,diary_id FROM piner_post_diary_claims WHERE post_id=? AND state='ACTIVE' ORDER BY diary_id").bind(scope.postId).all<Claim>()).results;
  const affected=[...new Set([...selected,...current.map(c=>c.diary_id)])].sort();
  await this.sources(ctx,principal,p,affected);
  const now=this.clock().toISOString(),next=version+1;
  const event=createAuditEvent(ctx,"piner.post.diary_selection_saved","piner_post_draft",parseCanonicalId(scope.postId),{centerId:scope.centerId,fromVersion:version,toVersion:next,diaryIds:selected},undefined,now);
  await this.parent(ctx,principal,scope);await this.sources(ctx,principal,p,affected);
  const stmts=[this.db.prepare("UPDATE piner_post_drafts SET version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND center_id=? AND student_id=? AND subject_person_id=? AND program_key='AFTERSCHOOL' AND status='DRAFT' AND version=? AND EXISTS(SELECT 1 FROM centers c WHERE c.id=piner_post_drafts.center_id AND c.status='active') AND EXISTS(SELECT 1 FROM student_profile_identity_view s JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=piner_post_drafts.center_id WHERE s.id=piner_post_drafts.student_id AND s.person_id=piner_post_drafts.subject_person_id AND s.status='ACTIVE')").bind(now,principal.userId,event.id,scope.postId,scope.centerId,p.student_id,p.subject_person_id,version)];
  for(const c of current.filter(c=>!selected.includes(c.diary_id)))stmts.push(this.db.prepare("UPDATE piner_post_diary_claims SET state='RELEASED',released_at=?,released_by_user_id=?,released_post_version=?,released_event_id=? WHERE id=? AND post_id=? AND state='ACTIVE'").bind(now,principal.userId,next,event.id,c.id,scope.postId));
  for(const diaryId of selected.filter(v=>!current.some(c=>c.diary_id===v)))stmts.push(this.db.prepare("INSERT INTO piner_post_diary_claims(id,diary_id,post_id,center_id,student_id,person_id,state,claimed_at,claimed_by_user_id,claimed_post_version,claimed_event_id) VALUES(?,?,?,?,?,?,'ACTIVE',?,?,?,?)").bind(createCanonicalId(),diaryId,scope.postId,scope.centerId,p.student_id,p.subject_person_id,now,principal.userId,next,event.id));
  stmts.push(this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM piner_post_drafts WHERE id=? AND last_audit_event_id=?)").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,scope.postId,event.id));
  stmts.push(this.db.prepare("INSERT INTO piner_post_diary_selection_receipts VALUES(?,?,?,?,?,?,?,?,?)").bind(principal.userId,scope.centerId,keyHash,fingerprint,scope.postId,next,JSON.stringify(selected),JSON.stringify(affected),event.id));
  try{await new D1AtomicWriter(this.db).commit(stmts);}catch(e){const raced=await replay();if(raced)return raced;if(/PINER_POST_DIARY_|UNIQUE constraint failed: piner_post_diary_claims.diary_id/.test(String(e)))fail(409);throw e;}
  const committed=await replay();if(!committed)fail(409);return {...committed,replayed:false};
 }
}
