/** PAP-2133 / PAP-1746 PNR-APP-HUB. Draft-only domain under selected Center authority.
 * Candidate permissions are deliberately not granted by this module. */
import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { AuditEvent } from "../../../platform/audit/audit-event";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
export const POST_ACTIONS={VIEW:"piner.post.view",CREATE:"piner.post.create",EDIT:"piner.post.edit"} as const;
type Action=keyof typeof POST_ACTIONS;
type WriteAction=Exclude<Action,"VIEW">;
type Access=Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize"|"getAuthorizedBoFeatureCenterScope"|"getAuthorizedCenterScope"|"hasFounderCenterAuthority">;
type Row={media_count:number;id:string;student_id:string;center_id:string;student_name:string;center_name:string;caption:string;status:"DRAFT";publisher:"PINO Afterschool";version:number;created_at:string;updated_at:string;created_by_user_id:string;updated_by_user_id:string};
type Receipt={fingerprint:string;post_id:string;committed_version:number};
type Input={centerId:string;idempotencyKey:string;caption?:unknown};
export type DraftPost={mediaCount:number;id:string;studentId:string;studentName:string;centerId:string;centerName:string;caption:string;status:"DRAFT";publisher:"PINO Afterschool";version:number;createdAt:string;updatedAt:string;createdBy:string|null;updatedBy:string|null};
export type DraftWriteResult={post:DraftPost;committedVersion:number;replayed:boolean};
const JOIN=" FROM piner_post_drafts p JOIN student_profiles s ON s.id=p.student_id AND s.status='ACTIVE' JOIN student_center_affiliations a ON a.student_profile_id=p.student_id AND a.center_id=p.center_id JOIN centers c ON c.id=p.center_id AND c.status='active' ";
const PROJECTION="SELECT p.*,s.display_name AS student_name,c.display_name AS center_name,(SELECT count(*) FROM piner_post_attachments x JOIN media_assets m ON m.id=x.media_asset_id AND m.status='ready' AND m.delivery_class='PROTECTED_MEMBER' AND m.bucket=x.bucket AND m.object_key=x.object_key AND m.mime_type=x.mime_type AND m.byte_size=x.byte_size AND m.checksum_sha256=x.checksum_sha256 WHERE x.post_id=p.id AND x.center_id=p.center_id AND x.student_id=p.student_id AND x.state='READY') AS media_count"+JOIN;
const affiliated=(student:string,center:string)=>"SELECT 1 FROM student_center_affiliations a JOIN student_profiles s ON s.id=a.student_profile_id AND s.status='ACTIVE' JOIN centers c ON c.id=a.center_id AND c.status='active' WHERE a.student_profile_id="+student+" AND a.center_id="+center;
const AFFILIATED=affiliated("?","?");
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Post action denied",category:"forbidden",httpStatus:403});}
function absent():never{throw new DomainError({code:ErrorCode.NotFound,message:"Post or student not found",category:"not_found",httpStatus:404});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Post version or idempotency conflict",category:"conflict",httpStatus:409});}
function id(value:string){if(!isCanonicalId(value))invalid("Canonical identifier required");return value;}
function caption(value:unknown){if(value===undefined)return "";if(typeof value!=="string"||value.trim().length>2000)invalid("Caption must be text, at most 2000 characters");return value.trim();}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
function key(value:string){if(typeof value!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(value))invalid("Invalid idempotency key");return value;}
function projection(r:Row,names:ReadonlyMap<string,string>):DraftPost{return {mediaCount:r.media_count,id:r.id,studentId:r.student_id,studentName:r.student_name,centerId:r.center_id,centerName:r.center_name,caption:r.caption,status:r.status,publisher:r.publisher,version:r.version,createdAt:r.created_at,updatedAt:r.updated_at,createdBy:names.get(r.created_by_user_id)??null,updatedBy:names.get(r.updated_by_user_id)??null};}
// No unverified display name, email or raw audit ID in the client read projection.
// The optional resolver receives only actor IDs from already authorized rows.
export class PostDraftService {
 constructor(private readonly db:D1Database,private readonly access:Access,private readonly clock=()=>new Date(),private readonly actorNames:(ids:readonly string[])=>Promise<ReadonlyMap<string,string>>=()=>Promise.resolve(new Map<string,string>())){}
 private async auth(ctx:RequestContext,principal:AccessPrincipal,action:Action,center:string){
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==principal.userId||ctx.actor.subject!==principal.externalSubject||ctx.actor.support||principal.externalProvider==="support")denied();
  const centerId=parseCanonicalId<"center">(id(center)),at=this.clock().toISOString();
  await this.access.validatePrincipal(principal);
  const check=async(permission:string)=>{const scope=await this.access.getAuthorizedBoFeatureCenterScope(principal,permission,at), direct=await this.access.getAuthorizedCenterScope(principal,permission,at);if(!scope.global&&!scope.centerIds.includes(centerId))denied();if(direct.global&&!(await this.access.hasFounderCenterAuthority(principal,centerId)))denied();await this.access.authorizeSurface(principal,"BO",{centerId});await this.access.authorize(principal,permission,{centerId},at);};
  await check(POST_ACTIONS.VIEW);if(action!=="VIEW")await check(POST_ACTIONS[action]);
  if(!await this.db.prepare("SELECT 1 FROM centers WHERE id=? AND status='active'").bind(centerId).first())absent();
 }
 private async project(ctx:RequestContext,principal:AccessPrincipal,center:string,rows:readonly Row[],action:Action="VIEW"){const names=await this.actorNames([...new Set(rows.flatMap(r=>[r.created_by_user_id,r.updated_by_user_id]))]);await this.auth(ctx,principal,action,center);const refreshed=await Promise.all(rows.map(r=>this.required(center,r.id)));return refreshed.map(r=>projection(r,names));}
 private async raw(center:string,post:string){return this.db.prepare(PROJECTION+" WHERE p.center_id=? AND p.id=?").bind(center,post).first<Row>();}
 private async required(center:string,post:string){const row=await this.raw(center,post);if(!row)absent();return row;}
 async list(ctx:RequestContext,principal:AccessPrincipal,center:string,opts:{limit?:number;beforeId?:string}={}){
  const limit=opts.limit??50;if(!Number.isInteger(limit)||limit<1||limit>100)invalid("Invalid list limit");
  const cursor=opts.beforeId===undefined?null:id(opts.beforeId);
  await this.auth(ctx,principal,"VIEW",center);
  const query=PROJECTION+" WHERE p.center_id=?"+(cursor?" AND p.id<?":"")+" ORDER BY p.id DESC LIMIT ?";
  const rows=(await this.db.prepare(query).bind(...(cursor?[center,cursor,limit+1]:[center,limit+1])).all<Row>()).results;
  await this.auth(ctx,principal,"VIEW",center);
  // Recheck scoped membership before disclosure; changed rows never released.
  const page=await Promise.all(rows.slice(0,limit).map(r=>this.required(center,r.id)));
  return {posts:await this.project(ctx,principal,center,page),nextBeforeId:rows.length>limit?page.at(-1)!.id:null};
 }
 async studentOptions(ctx:RequestContext,principal:AccessPrincipal,center:string,opts:{limit?:number;beforeId?:string}={}){
  const limit=opts.limit??100;if(!Number.isInteger(limit)||limit<1||limit>100)invalid("Invalid list limit");
  const cursor=opts.beforeId===undefined?null:id(opts.beforeId),centerId=parseCanonicalId<"center">(id(center));
  const authorize=async()=>{
   await this.auth(ctx,principal,"CREATE",centerId);
   for(const permission of ["student.profile.view","membership.subscription.view"]){
    await this.access.authorizeSurface(principal,"BO",{centerId});
    await this.access.authorize(principal,permission,{centerId});
   }
  };
  const load=()=>this.db.prepare("SELECT candidate.id,candidate.display_name,candidate.birth_year FROM student_profiles candidate WHERE EXISTS("+affiliated("candidate.id","?")+") AND (? IS NULL OR candidate.id<?) ORDER BY candidate.id DESC LIMIT ?").bind(centerId,cursor,cursor,limit+1).all<{id:string;display_name:string;birth_year:number|null}>();
  await authorize();await load();await authorize();
  const rows=(await load()).results,items=rows.slice(0,limit).map(r=>({id:r.id,displayName:r.display_name,birthYear:r.birth_year}));
  return {centerId,items,nextBeforeId:rows.length>limit?items.at(-1)!.id:null};
 }
 async detail(ctx:RequestContext,principal:AccessPrincipal,center:string,post:string){
  id(post);await this.auth(ctx,principal,"VIEW",center);await this.required(center,post);await this.auth(ctx,principal,"VIEW",center);return (await this.project(ctx,principal,center,[await this.required(center,post)]))[0]!;
 }
 /** Internal attachment authority; same exact BO draft rights, no new grant. */
 async authorizeAttachment(ctx:RequestContext,principal:AccessPrincipal,center:string,post:string,write:boolean){
  id(post);const action=write?"EDIT":"VIEW";await this.auth(ctx,principal,action,center);await this.required(center,post);await this.auth(ctx,principal,action,center);const row=await this.required(center,post);return {studentId:row.student_id,version:row.version};
 }
 private async receipt(principal:AccessPrincipal,center:string,action:WriteAction,keyHash:string){return this.db.prepare("SELECT fingerprint,post_id,committed_version FROM piner_post_draft_receipts WHERE actor_id=? AND center_id=? AND action=? AND key_hash=?").bind(principal.userId,center,action,keyHash).first<Receipt>();}
 private async replay(ctx:RequestContext,principal:AccessPrincipal,center:string,action:WriteAction,keyHash:string,fingerprint:string):Promise<DraftWriteResult|null>{
  const prior=await this.receipt(principal,center,action,keyHash);if(!prior)return null;if(prior.fingerprint!==fingerprint)conflict();await this.auth(ctx,principal,action,center);return {post:(await this.project(ctx,principal,center,[await this.required(center,prior.post_id)],action))[0]!,committedVersion:prior.committed_version,replayed:true};
 }
 private writeAudit(event:AuditEvent,center:string,post:string){return this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM piner_post_drafts WHERE id=? AND center_id=? AND last_audit_event_id=?)").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,post,center,event.id);}
 private writeReceipt(principal:AccessPrincipal,center:string,action:WriteAction,keyHash:string,fingerprint:string,post:string,version:number,eventId:string){return this.db.prepare("INSERT INTO piner_post_draft_receipts(actor_id,center_id,action,key_hash,fingerprint,post_id,committed_version) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM piner_post_drafts WHERE id=? AND center_id=? AND last_audit_event_id=?)").bind(principal.userId,center,action,keyHash,fingerprint,post,version,post,center,eventId);}
 async create(ctx:RequestContext,principal:AccessPrincipal,input:Input&{studentId:string}):Promise<DraftWriteResult>{
  const center=id(input.centerId),student=id(input.studentId),text=caption(input.caption),keyHash=await hash(key(input.idempotencyKey)),fingerprint=await hash(JSON.stringify([student,text]));
  await this.auth(ctx,principal,"CREATE",center);
  const old=await this.replay(ctx,principal,center,"CREATE",keyHash,fingerprint);if(old)return old;
  if(!await this.db.prepare(AFFILIATED).bind(student,center).first())absent();
  const now=this.clock().toISOString(),post=createCanonicalId<"piner_post_draft">(),event=createAuditEvent(ctx,"piner.post.draft_created","piner_post_draft",post,{centerId:center,studentId:student,version:1},undefined,now);
  await this.auth(ctx,principal,"CREATE",center);
  try{await new D1AtomicWriter(this.db).commit([
   this.db.prepare("INSERT INTO piner_post_drafts(id,student_id,center_id,caption,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS("+AFFILIATED+")").bind(post,student,center,text,now,principal.userId,now,principal.userId,event.id,student,center),
   this.writeAudit(event,center,post),this.writeReceipt(principal,center,"CREATE",keyHash,fingerprint,post,1,event.id),
  ]);}catch(e){const raced=await this.replay(ctx,principal,center,"CREATE",keyHash,fingerprint);if(raced)return raced;throw e;}
  const committed=await this.replay(ctx,principal,center,"CREATE",keyHash,fingerprint);if(!committed)absent();return {...committed,replayed:false};
 }
 async edit(ctx:RequestContext,principal:AccessPrincipal,input:Input&{postId:string;expectedVersion:number;caption:unknown}):Promise<DraftWriteResult>{
  const center=id(input.centerId),post=id(input.postId),text=caption(input.caption),version=input.expectedVersion;
  if(input.caption===undefined||!Number.isSafeInteger(version)||version<1)invalid("Caption and expected version required");
  const keyHash=await hash(key(input.idempotencyKey)),fingerprint=await hash(JSON.stringify([post,version,text]));
  await this.auth(ctx,principal,"EDIT",center);
  const old=await this.replay(ctx,principal,center,"EDIT",keyHash,fingerprint);if(old)return old;
  const current=await this.required(center,post);if(current.version!==version)conflict();
  const now=this.clock().toISOString(),event=createAuditEvent(ctx,"piner.post.caption_updated","piner_post_draft",parseCanonicalId(post),{centerId:center,studentId:current.student_id,fromVersion:version,toVersion:version+1},undefined,now);
  await this.auth(ctx,principal,"EDIT",center);
  try{await new D1AtomicWriter(this.db).commit([
   this.db.prepare("UPDATE piner_post_drafts SET caption=?,version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND center_id=? AND version=? AND EXISTS("+AFFILIATED+")").bind(text,now,principal.userId,event.id,post,center,version,current.student_id,center),
   this.writeAudit(event,center,post),this.writeReceipt(principal,center,"EDIT",keyHash,fingerprint,post,version+1,event.id),
  ]);}catch(e){const raced=await this.replay(ctx,principal,center,"EDIT",keyHash,fingerprint);if(raced)return raced;throw e;}
  const committed=await this.replay(ctx,principal,center,"EDIT",keyHash,fingerprint);if(!committed){await this.required(center,post);conflict();}return {...committed,replayed:false};
 }
}
