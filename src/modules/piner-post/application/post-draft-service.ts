/** PAP-2228 / PAP-1746. Person-subject Post reads and writes, scoped to an authorized BO Center. */
import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { AuditEvent } from "../../../platform/audit/audit-event";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";

export const POST_ACTIONS = { VIEW: "piner.post.view", CREATE: "piner.post.create", EDIT: "piner.post.edit" } as const;
export type PostProgramKey = "AFTERSCHOOL" | "MYTIME";
type Action = keyof typeof POST_ACTIONS;
type WriteAction = Exclude<Action, "VIEW"> | "SUBMIT";
export type PostStatus = "DRAFT" | "PENDING_APPROVAL";
type Access = Pick<AccessService, "validatePrincipal" | "authorizeSurface" | "authorize" | "getAuthorizedBoFeatureCenterScope" | "getAuthorizedCenterScope" | "hasFounderCenterAuthority">;
type Row = {
 media_count:number; id:string; student_id:string|null; subject_person_id:string|null; program_key:PostProgramKey;
 center_id:string; student_name:string|null; person_name:string|null; person_roles:string|null; person_birth_date:string|null;
 person_mobile_last4:string|null; center_name:string; caption:string; status:PostStatus; publisher:"PINO Afterschool"|"MyTime by PINO";
 version:number; created_at:string; updated_at:string; created_by_user_id:string; updated_by_user_id:string;
};
type Receipt = { fingerprint:string; post_id:string; committed_version:number };
type Input = { centerId:string; idempotencyKey:string; caption?:unknown };
type EligiblePersonRow = { id:string; display_name:string|null; roles:string|null; birth_date:string|null; mobile_last4:string|null };
export type PersonOption = { personId:string; displayName:string|null; ageYears:number|null; phoneLast4:string|null; actorLabels:string[] };
export type DraftPost = {
 mediaCount:number; id:string; studentId:string|null; studentName:string|null; personId:string|null; personName:string|null;
 personAgeYears:number|null; personPhoneLast4:string|null; actorLabels:string[]; programKey:PostProgramKey;
 centerId:string; centerName:string; caption:string; status:PostStatus; publisher:"PINO Afterschool"|"MyTime by PINO";
 version:number; createdAt:string; updatedAt:string; createdBy:string|null; updatedBy:string|null;
};
export type DraftWriteResult = { post:DraftPost; committedVersion:number; replayed:boolean };

const PERSON_DIRECTORY = [
 "WITH actor_rows AS (",
 " SELECT l.person_id,'STUDENT' actor_kind,s.display_name,",
 " CASE WHEN s.birth_precision='FULL_DATE' THEN printf('%04d-%02d-%02d',s.birth_year,s.birth_month,s.birth_day) END birth_date",
 " FROM person_student_profile_links l JOIN student_profile_identity_view s ON s.id=l.student_profile_id",
 " UNION ALL",
 " SELECT l.person_id,'STUDENT',s.display_name,",
 " CASE WHEN s.birth_precision='FULL_DATE' THEN printf('%04d-%02d-%02d',s.birth_year,s.birth_month,s.birth_day) END",
 " FROM person_student_profile_explicit_links l JOIN student_profile_identity_view s ON s.id=l.student_profile_id",
 " UNION ALL",
 " SELECT l.person_id,'STAFF',s.display_label,s.date_of_birth",
 " FROM person_staff_member_links l JOIN workforce_staff_members s ON s.id=l.staff_member_id",
 " UNION ALL",
 " SELECT l.person_id,'PARENT',p.display_name,NULL",
 " FROM person_parent_user_links l JOIN parent_user_identity_view p ON p.id=l.parent_user_id",
 " UNION ALL",
 " SELECT g.person_id,'GUEST',g.name,g.birth_date FROM mytime_guest_identity_view g",
 "), person_directory AS (",
 " SELECT p.id,",
 "  COALESCE(MIN(CASE WHEN a.actor_kind='STUDENT' THEN a.display_name END),",
 "           MIN(CASE WHEN a.actor_kind='STAFF' THEN a.display_name END),",
 "           MIN(CASE WHEN a.actor_kind='PARENT' THEN a.display_name END),",
 "           MIN(CASE WHEN a.actor_kind='GUEST' THEN a.display_name END)) display_name,",
 "  group_concat(DISTINCT a.actor_kind) roles,",
 "  CASE WHEN count(DISTINCT a.birth_date)=1 THEN MIN(a.birth_date) END birth_date,",
 "  CASE WHEN p.mobile IS NULL OR length(p.mobile)<4 THEN NULL ELSE substr(p.mobile,-4) END mobile_last4",
 " FROM persons p LEFT JOIN actor_rows a ON a.person_id=p.id",
 " GROUP BY p.id,p.mobile",
 ")"
].join(" ");

const POST_PROJECTION =
 "WITH actor_rows AS (" +
 " SELECT l.person_id,'STUDENT' actor_kind,s.display_name,CASE WHEN s.birth_precision='FULL_DATE' THEN printf('%04d-%02d-%02d',s.birth_year,s.birth_month,s.birth_day) END birth_date FROM person_student_profile_links l JOIN student_profile_identity_view s ON s.id=l.student_profile_id" +
 " UNION ALL SELECT l.person_id,'STUDENT',s.display_name,CASE WHEN s.birth_precision='FULL_DATE' THEN printf('%04d-%02d-%02d',s.birth_year,s.birth_month,s.birth_day) END FROM person_student_profile_explicit_links l JOIN student_profile_identity_view s ON s.id=l.student_profile_id" +
 " UNION ALL SELECT l.person_id,'STAFF',s.display_label,s.date_of_birth FROM person_staff_member_links l JOIN workforce_staff_members s ON s.id=l.staff_member_id" +
 " UNION ALL SELECT l.person_id,'PARENT',p.display_name,NULL FROM person_parent_user_links l JOIN parent_user_identity_view p ON p.id=l.parent_user_id" +
 " UNION ALL SELECT g.person_id,'GUEST',g.name,g.birth_date FROM mytime_guest_identity_view g" +
 "), person_directory AS (" +
 " SELECT p.id,COALESCE(MIN(CASE WHEN a.actor_kind='STUDENT' THEN a.display_name END),MIN(CASE WHEN a.actor_kind='STAFF' THEN a.display_name END),MIN(CASE WHEN a.actor_kind='PARENT' THEN a.display_name END),MIN(CASE WHEN a.actor_kind='GUEST' THEN a.display_name END)) display_name,group_concat(DISTINCT a.actor_kind) roles,CASE WHEN count(DISTINCT a.birth_date)=1 THEN MIN(a.birth_date) END birth_date,CASE WHEN p.mobile IS NULL OR length(p.mobile)<4 THEN NULL ELSE substr(p.mobile,-4) END mobile_last4 FROM persons p LEFT JOIN actor_rows a ON a.person_id=p.id GROUP BY p.id,p.mobile" +
 ") SELECT p.*,s.display_name AS student_name,d.display_name AS person_name,d.roles AS person_roles,d.birth_date AS person_birth_date,d.mobile_last4 AS person_mobile_last4,c.display_name AS center_name," +
 " (SELECT count(*) FROM piner_post_attachments x JOIN media_assets m ON m.id=x.media_asset_id AND m.status='ready' AND m.delivery_class='PROTECTED_MEMBER' AND m.bucket=x.bucket AND m.object_key=x.object_key AND m.mime_type=x.mime_type AND m.byte_size=x.byte_size AND m.checksum_sha256=x.checksum_sha256 WHERE x.post_id=p.id AND x.center_id=p.center_id AND x.student_id IS p.student_id AND x.state='READY') AS media_count" +
 " FROM piner_post_drafts p LEFT JOIN student_profile_identity_view s ON s.id=p.student_id LEFT JOIN person_directory d ON d.id=p.subject_person_id JOIN centers c ON c.id=p.center_id AND c.status='active'";

function invalid(message:string):never { throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400}); }
function denied():never { throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Post action denied",category:"forbidden",httpStatus:403}); }
function absent():never { throw new DomainError({code:ErrorCode.NotFound,message:"Post or eligible Person not found",category:"not_found",httpStatus:404}); }
function conflict():never { throw new DomainError({code:ErrorCode.Conflict,message:"Post version or idempotency conflict",category:"conflict",httpStatus:409}); }
function id(value:string){if(!isCanonicalId(value))invalid("Canonical identifier required");return value;}
function caption(value:unknown){if(value===undefined)return "";if(typeof value!=="string"||value.trim().length>2000)invalid("Caption must be text, at most 2000 characters");return value.trim();}
function programKey(value:unknown):PostProgramKey {
 if(value!=="AFTERSCHOOL"&&value!=="MYTIME")invalid("Post program is required");
 return value;
}
function normalizeSearch(value:unknown){
 if(value===undefined)value="";
 if(typeof value!=="string"||value.length>120||[...value].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))invalid("Invalid Person search");
 return value.trim().replace(/[A-Z]/g,c=>c.toLowerCase());
}
function ageYears(birthDate:string|null,now:Date):number|null {
 if(!birthDate||!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))return null;
 const year=Number(birthDate.slice(0,4)),month=Number(birthDate.slice(5,7)),day=Number(birthDate.slice(8,10));
 const date=new Date(Date.UTC(year,month-1,day));
 if(date.toISOString().slice(0,10)!==birthDate)return null;
 let age=now.getUTCFullYear()-year;
 if(now.getUTCMonth()+1<month||(now.getUTCMonth()+1===month&&now.getUTCDate()<day))age--;
 return age>=0?age:null;
}
function labels(value:string|null){return value?value.split(",").filter(Boolean):[];}
function project(r:Row,names:ReadonlyMap<string,string>,now:Date):DraftPost {
 return {mediaCount:r.media_count,id:r.id,studentId:r.student_id,studentName:r.student_name,personId:r.subject_person_id,
  personName:r.person_name??r.student_name,personAgeYears:ageYears(r.person_birth_date,now),personPhoneLast4:r.person_mobile_last4,
  actorLabels:labels(r.person_roles),programKey:r.program_key,centerId:r.center_id,centerName:r.center_name,caption:r.caption,
  status:r.status,publisher:r.publisher,version:r.version,createdAt:r.created_at,updatedAt:r.updated_at,
  createdBy:names.get(r.created_by_user_id)??null,updatedBy:names.get(r.updated_by_user_id)??null};
}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
function key(value:string){if(typeof value!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(value))invalid("Invalid idempotency key");return value;}
const LINK_ROWS="(SELECT student_profile_id,person_id FROM person_student_profile_links UNION SELECT student_profile_id,person_id FROM person_student_profile_explicit_links)";
const READABLE_POST =
 "((p.program_key='AFTERSCHOOL' AND s.status='ACTIVE' AND EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=p.student_id AND a.center_id=p.center_id))" +
 " OR (p.program_key='MYTIME' AND (p.subject_person_id IS NULL OR EXISTS(SELECT 1 FROM mytime_guest_identity_view g WHERE g.person_id=p.subject_person_id AND g.center_id=p.center_id))))";
const ACTIVE_POST =
 "((p.program_key='MYTIME' AND (p.subject_person_id IS NULL OR EXISTS(SELECT 1 FROM mytime_guest_identity_view g WHERE g.person_id=p.subject_person_id AND g.center_id=p.center_id)))" +
 " OR (p.program_key='AFTERSCHOOL' AND EXISTS(SELECT 1 FROM student_profile_identity_view s JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=p.center_id WHERE s.id=p.student_id AND s.status='ACTIVE')))";

export interface PostSubmitAuthority {authorizeSubmit(ctx:RequestContext,principal:AccessPrincipal,scope:{centerId:string;postId:string}):Promise<void>;}
export class PostDraftService {
 constructor(private readonly db:D1Database,private readonly access:Access,private readonly clock=()=>new Date(),private readonly actorNames:(ids:readonly string[])=>Promise<ReadonlyMap<string,string>>=()=>Promise.resolve(new Map<string,string>()),private readonly submitAuthority?:PostSubmitAuthority){}

 private async auth(ctx:RequestContext,principal:AccessPrincipal,action:Action,center:string){
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==principal.userId||ctx.actor.subject!==principal.externalSubject||ctx.actor.support||principal.externalProvider==="support")denied();
  const centerId=parseCanonicalId<"center">(id(center)),at=this.clock().toISOString();
  await this.access.validatePrincipal(principal);
  const check=async(permission:string)=>{
   const scope=await this.access.getAuthorizedBoFeatureCenterScope(principal,permission,at),direct=await this.access.getAuthorizedCenterScope(principal,permission,at);
   if(!scope.global&&!scope.centerIds.includes(centerId))denied();
   if(direct.global&&!(await this.access.hasFounderCenterAuthority(principal,centerId)))denied();
   await this.access.authorizeSurface(principal,"BO",{centerId});
   await this.access.authorize(principal,permission,{centerId},at);
  };
  await check(POST_ACTIONS.VIEW);
  if(action!=="VIEW")await check(POST_ACTIONS[action]);
  if(!await this.db.prepare("SELECT 1 FROM centers WHERE id=? AND status='active'").bind(centerId).first())absent();
 }
 private async authorizeSubmit(ctx:RequestContext,principal:AccessPrincipal,center:string,post:string){
  await this.auth(ctx,principal,"VIEW",center);
  if(!this.submitAuthority)denied();
  await this.submitAuthority.authorizeSubmit(ctx,principal,{centerId:center,postId:post});
 }
 private async project(ctx:RequestContext,principal:AccessPrincipal,center:string,rows:readonly Row[],action:Action="VIEW"){
  const names=await this.actorNames([...new Set(rows.flatMap(r=>[r.created_by_user_id,r.updated_by_user_id]))]);
  await this.auth(ctx,principal,action,center);
  const refreshed=await Promise.all(rows.map(r=>this.required(center,r.id)));
  return refreshed.map(r=>project(r,names,this.clock()));
 }
 private async raw(center:string,post:string){
  return this.db.prepare(POST_PROJECTION+" WHERE p.center_id=? AND p.id=? AND "+READABLE_POST)
   .bind(center,post).first<Row>();
 }
 private async required(center:string,post:string){const row=await this.raw(center,post);if(!row)absent();return row;}

 async personOptions(ctx:RequestContext,principal:AccessPrincipal,center:string,input:{programKey:PostProgramKey;q?:unknown;after?:unknown;limit?:unknown}){
  id(center);const selectedProgram=programKey(input.programKey),q=normalizeSearch(input.q);
 const cursor=input.after;
 if(cursor!==undefined&&cursor!==null&&typeof cursor!=="string")invalid("Invalid Person cursor");
 const after=cursor===undefined||cursor===null?null:id(cursor);
  const limit=input.limit===undefined?50:input.limit;
  if(typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>100)invalid("Invalid Person page size");
  await this.auth(ctx,principal,"CREATE",center);
  const scope=selectedProgram==="MYTIME"
   ?"EXISTS(SELECT 1 FROM mytime_guest_identity_view g JOIN centers c ON c.id=g.center_id AND c.status='active' WHERE g.person_id=d.id AND g.center_id=?)"
   :"EXISTS(SELECT 1 FROM "+LINK_ROWS+" links JOIN student_profile_identity_view s ON s.id=links.student_profile_id AND s.status='ACTIVE' JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=? JOIN centers c ON c.id=a.center_id AND c.status='active' WHERE links.person_id=d.id)";
  const query=PERSON_DIRECTORY+" SELECT d.id,d.display_name,d.roles,d.birth_date,d.mobile_last4 FROM person_directory d WHERE "+scope+
   " AND (? IS NULL OR d.id>?) AND (?='' OR instr(lower(coalesce(d.display_name,'')),?)>0 OR instr(d.id,?)>0 OR instr(coalesce(d.mobile_last4,''),?)>0) ORDER BY d.id COLLATE BINARY LIMIT ?";
  const binds=[center,after,after,q,q,q,q,limit+1];
  const rows=(await this.db.prepare(query).bind(...binds).all<EligiblePersonRow>()).results;
  await this.auth(ctx,principal,"CREATE",center);
  const selected=rows.slice(0,limit),now=this.clock();
  return {people:selected.map(row=>({personId:row.id,displayName:row.display_name,ageYears:ageYears(row.birth_date,now),phoneLast4:row.mobile_last4,actorLabels:labels(row.roles)})),
   nextAfter:rows.length>limit?selected.at(-1)?.id??null:null};
 }

 async list(ctx:RequestContext,principal:AccessPrincipal,center:string,opts:{limit?:number;beforeId?:string}={}){
  const limit=opts.limit??50;if(!Number.isInteger(limit)||limit<1||limit>100)invalid("Invalid list limit");
  const cursor=opts.beforeId===undefined?null:id(opts.beforeId);
  await this.auth(ctx,principal,"VIEW",center);
  const query=POST_PROJECTION+" WHERE p.center_id=? AND "+READABLE_POST+(cursor?" AND p.id<?":"")+" ORDER BY p.id DESC LIMIT ?";
  const rows=(await this.db.prepare(query).bind(...(cursor?[center,cursor,limit+1]:[center,limit+1])).all<Row>()).results;
  await this.auth(ctx,principal,"VIEW",center);
  const page=await Promise.all(rows.slice(0,limit).map(r=>this.required(center,r.id)));
  return {posts:await this.project(ctx,principal,center,page),nextBeforeId:rows.length>limit?page.at(-1)!.id:null};
 }
 async detail(ctx:RequestContext,principal:AccessPrincipal,center:string,post:string){
  id(post);await this.auth(ctx,principal,"VIEW",center);await this.required(center,post);await this.auth(ctx,principal,"VIEW",center);
  return (await this.project(ctx,principal,center,[await this.required(center,post)]))[0]!;
 }
 async authorizeAttachment(ctx:RequestContext,principal:AccessPrincipal,center:string,post:string,write:boolean){
  id(post);const action=write?"EDIT":"VIEW";await this.auth(ctx,principal,action,center);await this.required(center,post);
  await this.auth(ctx,principal,action,center);const row=await this.required(center,post);
  return {studentId:row.student_id,personId:row.subject_person_id,programKey:row.program_key,version:row.version,status:row.status};
 }
 private async receipt(principal:AccessPrincipal,center:string,action:WriteAction,keyHash:string){
  return this.db.prepare("SELECT fingerprint,post_id,committed_version FROM piner_post_draft_receipts WHERE actor_id=? AND center_id=? AND action=? AND key_hash=?")
   .bind(principal.userId,center,action,keyHash).first<Receipt>();
 }
 private async replay(ctx:RequestContext,principal:AccessPrincipal,center:string,action:WriteAction,keyHash:string,fingerprint:string):Promise<DraftWriteResult|null>{
  const prior=await this.receipt(principal,center,action,keyHash);
  if(!prior)return null;if(prior.fingerprint!==fingerprint)conflict();
  const permission=action==="SUBMIT"?"VIEW":action;
  if(action==="SUBMIT")await this.authorizeSubmit(ctx,principal,center,prior.post_id);
  else await this.auth(ctx,principal,permission,center);
  const post=(await this.project(ctx,principal,center,[await this.required(center,prior.post_id)],permission))[0]!;
  if(action==="SUBMIT")await this.authorizeSubmit(ctx,principal,center,prior.post_id);
  return {post,committedVersion:prior.committed_version,replayed:true};
 }
 private writeAudit(event:AuditEvent,center:string,post:string){
  return this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM piner_post_drafts WHERE id=? AND center_id=? AND last_audit_event_id=?)")
   .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,post,center,event.id);
 }
 private writeReceipt(principal:AccessPrincipal,center:string,action:WriteAction,keyHash:string,fingerprint:string,post:string,version:number,eventId:string){
  return this.db.prepare("INSERT INTO piner_post_draft_receipts(actor_id,center_id,action,key_hash,fingerprint,post_id,committed_version) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM piner_post_drafts WHERE id=? AND center_id=? AND last_audit_event_id=?)")
   .bind(principal.userId,center,action,keyHash,fingerprint,post,version,post,center,eventId);
 }
 private async resolveSubject(center:string,selectedProgram:PostProgramKey,personInput:string|undefined,studentInput:string|undefined){
 const personId=personInput===undefined?undefined:id(personInput),studentId=studentInput===undefined?undefined:id(studentInput);
  if(selectedProgram==="MYTIME"){
   if(!personId||studentId!==undefined)invalid("MyTime Post requires Person ID");
   const person=await this.db.prepare("SELECT g.person_id AS id FROM mytime_guest_identity_view g JOIN centers c ON c.id=g.center_id AND c.status='active' WHERE g.person_id=? AND g.center_id=?").bind(personId,center).first<{id:string}>();
   if(!person)absent();
   return {personId,studentId:null};
  }
  if(!personId&&!studentId)invalid("Afterschool Post requires an eligible Person");
  const row=await this.db.prepare(
   "SELECT links.person_id,links.student_profile_id FROM "+LINK_ROWS+" links"+
   " JOIN student_profile_identity_view s ON s.id=links.student_profile_id AND s.status='ACTIVE'"+
   " JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=?"+
   " JOIN centers c ON c.id=a.center_id AND c.status='active'"+
   " WHERE (? IS NULL OR links.person_id=?) AND (? IS NULL OR links.student_profile_id=?) LIMIT 2"
  ).bind(center,personId??null,personId??null,studentId??null,studentId??null).all<{person_id:string;student_profile_id:string}>();
  if(row.results.length!==1)absent();
  if(personId&&row.results[0]!.person_id!==personId)absent();
  if(studentId&&row.results[0]!.student_profile_id!==studentId)absent();
  return {personId:row.results[0]!.person_id,studentId:row.results[0]!.student_profile_id};
 }
 async create(ctx:RequestContext,principal:AccessPrincipal,input:Input&{programKey?:PostProgramKey;personId?:string;studentId?:string}):Promise<DraftWriteResult>{
  const center=id(input.centerId),selectedProgram=programKey(input.programKey??(input.studentId?"AFTERSCHOOL":undefined)),text=caption(input.caption);
  await this.auth(ctx,principal,"CREATE",center);
  const subject=await this.resolveSubject(center,selectedProgram,input.personId,input.studentId);
  const keyHash=await hash(key(input.idempotencyKey));
  const fingerprint=await hash(JSON.stringify([selectedProgram,subject.personId,subject.studentId,text]));
  await this.auth(ctx,principal,"CREATE",center);
  const old=await this.replay(ctx,principal,center,"CREATE",keyHash,fingerprint);if(old)return old;
  const now=this.clock().toISOString(),post=createCanonicalId<"piner_post_draft">();
  const event=createAuditEvent(ctx,"piner.post.draft_created","piner_post_draft",post,{centerId:center,personId:subject.personId,studentId:subject.studentId,programKey:selectedProgram,version:1},undefined,now);
  await this.auth(ctx,principal,"CREATE",center);
  const eligible=selectedProgram==="MYTIME"
   ?"EXISTS(SELECT 1 FROM mytime_guest_identity_view g WHERE g.person_id=? AND g.center_id=?)"
   :"EXISTS(SELECT 1 FROM "+LINK_ROWS+" l JOIN student_profile_identity_view s ON s.id=l.student_profile_id AND s.status='ACTIVE' JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=? JOIN centers c ON c.id=a.center_id AND c.status='active' WHERE l.person_id=? AND l.student_profile_id=?)";
  const insertSql="INSERT INTO piner_post_drafts(id,student_id,center_id,caption,publisher,subject_person_id,program_key,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id)"+
   " SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE "+(selectedProgram==="MYTIME"?"EXISTS(SELECT 1 FROM centers c WHERE c.id=? AND c.status='active') AND ":"")+"("+eligible+")";
  const insertBinds=selectedProgram==="MYTIME"
   ?[post,null,center,text,"MyTime by PINO",subject.personId,"MYTIME",now,principal.userId,now,principal.userId,event.id,center,subject.personId,center]
   :[post,subject.studentId,center,text,"PINO Afterschool",subject.personId,"AFTERSCHOOL",now,principal.userId,now,principal.userId,event.id,center,subject.personId,subject.studentId];
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare(insertSql).bind(...insertBinds),
    this.writeAudit(event,center,post),
    this.writeReceipt(principal,center,"CREATE",keyHash,fingerprint,post,1,event.id)
   ]);
  }catch(e){const raced=await this.replay(ctx,principal,center,"CREATE",keyHash,fingerprint);if(raced)return raced;throw e;}
  const committed=await this.replay(ctx,principal,center,"CREATE",keyHash,fingerprint);if(!committed)absent();
  return {...committed,replayed:false};
 }
 async edit(ctx:RequestContext,principal:AccessPrincipal,input:Input&{postId:string;expectedVersion:number;caption:unknown}):Promise<DraftWriteResult>{
  const center=id(input.centerId),post=id(input.postId),text=caption(input.caption),version=input.expectedVersion;
  if(input.caption===undefined||!Number.isSafeInteger(version)||version<1)invalid("Caption and expected version required");
  const keyHash=await hash(key(input.idempotencyKey)),fingerprint=await hash(JSON.stringify([post,version,text]));
  await this.auth(ctx,principal,"EDIT",center);
  const old=await this.replay(ctx,principal,center,"EDIT",keyHash,fingerprint);if(old)return old;
  const current=await this.required(center,post);if(current.status!=="DRAFT"||current.version!==version)conflict();
  const now=this.clock().toISOString(),event=createAuditEvent(ctx,"piner.post.caption_updated","piner_post_draft",parseCanonicalId(post),{centerId:center,personId:current.subject_person_id,studentId:current.student_id,programKey:current.program_key,fromVersion:version,toVersion:version+1},undefined,now);
  await this.auth(ctx,principal,"EDIT",center);
  const scope=ACTIVE_POST.replaceAll("piner_post_drafts.","p.");
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare("UPDATE piner_post_drafts AS p SET caption=?,version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE p.id=? AND p.center_id=? AND p.student_id IS ? AND p.subject_person_id IS ? AND p.program_key=? AND p.status='DRAFT' AND p.version=? AND "+scope)
     .bind(text,now,principal.userId,event.id,post,center,current.student_id,current.subject_person_id,current.program_key,version),
    this.writeAudit(event,center,post),
    this.writeReceipt(principal,center,"EDIT",keyHash,fingerprint,post,version+1,event.id)
   ]);
  }catch(e){const raced=await this.replay(ctx,principal,center,"EDIT",keyHash,fingerprint);if(raced)return raced;throw e;}
  const committed=await this.replay(ctx,principal,center,"EDIT",keyHash,fingerprint);
  if(!committed){await this.required(center,post);conflict();}
  return {...committed,replayed:false};
 }

 /** PAP-2380: unmounted until migration and transport admission. Order is an exact READY permutation. */
 async submissionState(ctx:RequestContext,principal:AccessPrincipal,center:string,post:string){
  id(center);id(post);
  if(ctx.environment!=="staging"&&ctx.environment!=="development")denied();
  await this.authorizeSubmit(ctx,principal,center,post);
  const load=async()=>{
   const row=await this.required(center,post);
   if(!row.subject_person_id)absent();
   const subject=await this.resolveSubject(center,row.program_key,row.subject_person_id,row.student_id??undefined);
   if(subject.personId!==row.subject_person_id||subject.studentId!==row.student_id)absent();
   return {version:row.version,status:row.status,programKey:row.program_key,personId:row.subject_person_id,studentId:row.student_id};
  };
  const current=await load();
  const order=current.status==="PENDING_APPROVAL"?(await this.db.prepare("SELECT m.attachment_id FROM piner_post_submission_media m JOIN piner_post_submissions s ON s.post_id=m.post_id AND s.submitted_version=m.submitted_version WHERE m.post_id=? AND s.submitted_version=? ORDER BY m.position LIMIT 6").bind(post,current.version).all<{attachment_id:string}>()).results.map(v=>v.attachment_id):null;
  if(order&&(order.length<1||order.length>5||new Set(order).size!==order.length||order.some(v=>!isCanonicalId(v))))conflict();
  await this.authorizeSubmit(ctx,principal,center,post);
  if(JSON.stringify(await load())!==JSON.stringify(current))conflict();
  return {postId:post,centerId:center,version:current.version,status:current.status,submittedAttachmentIds:order};
 }
 async submit(ctx:RequestContext,principal:AccessPrincipal,input:{centerId:string;postId:string;expectedVersion:number;attachmentIds:unknown;idempotencyKey:string}):Promise<DraftWriteResult>{
  const center=id(input.centerId),post=id(input.postId),version=input.expectedVersion;
  if(!Number.isSafeInteger(version)||version<1||version>=Number.MAX_SAFE_INTEGER)invalid("Expected version required");
  const ids=input.attachmentIds;
  if(!Array.isArray(ids)||ids.length<1||ids.length>5)invalid("One to five ordered attachments required");
  const order=ids.map((v:unknown)=>{if(typeof v!=="string")invalid("Invalid attachment identifier");return id(v);});
  if(new Set(order).size!==order.length)invalid("Duplicate attachment identifier");
  const orderJson=JSON.stringify(order),keyHash=await hash(key(input.idempotencyKey)),fingerprint=await hash(JSON.stringify([post,version,order]));
  await this.authorizeSubmit(ctx,principal,center,post);
  const prior=await this.replay(ctx,principal,center,"SUBMIT",keyHash,fingerprint);if(prior)return prior;
  const row=await this.required(center,post);
  if(row.status!=="DRAFT"||row.version!==version||!row.caption.trim()||!row.subject_person_id)conflict();
  const now=this.clock().toISOString(),event=createAuditEvent(ctx,"piner.post.submitted","piner_post_draft",parseCanonicalId(post),{centerId:center,personId:row.subject_person_id,programKey:row.program_key,fromVersion:version,toVersion:version+1,attachmentIds:order},undefined,now);
  await this.authorizeSubmit(ctx,principal,center,post);
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare("UPDATE piner_post_drafts AS p SET status='PENDING_APPROVAL',submission_order_json=?,version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE p.id=? AND p.center_id=? AND p.status='DRAFT' AND p.version=? AND p.subject_person_id=? AND p.program_key=? AND "+ACTIVE_POST).bind(orderJson,now,principal.userId,event.id,post,center,version,row.subject_person_id,row.program_key),
    this.writeAudit(event,center,post),
    this.writeReceipt(principal,center,"SUBMIT",keyHash,fingerprint,post,version+1,event.id)
   ]);
  }catch(e){
   const raced=await this.replay(ctx,principal,center,"SUBMIT",keyHash,fingerprint);if(raced)return raced;
   if(String(e).includes("PINER_POST_SUBMISSION_"))conflict();
   throw e;
  }
  const committed=await this.replay(ctx,principal,center,"SUBMIT",keyHash,fingerprint);
  if(!committed)conflict();
  return {...committed,replayed:false};
 }
}
