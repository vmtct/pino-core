/** PAP-2146 / MT-GUEST: canonical primitive profile; no downstream side effects. */
import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { emptyGuest, type GuestFields, type GuestGender } from "../domain/mytime-guest";
import { existingPersonGuestFingerprint,normalizeGuestCreate,guestIntakeRequestFingerprint,normalizeGuestIntake,normalizeGuestIntakePatch,readGuestCategory,type ExistingPersonGuestCreate,type GuestCategory,type GuestGuardian } from "../domain/guest-intake";
import { maskParentContact } from "./parent-directory-read-service";
import type { PersonAccountRole } from "./person-account-picker";
import { PERSON_VISIBLE_ACTORS_CTE, personActorVisibilityBindings } from "./person-actor-visibility";

export const GUEST_ACTIONS={VIEW:"identity.mytime_guest.view",CREATE:"identity.mytime_guest.create",EDIT:"identity.mytime_guest.edit"} as const;
type Action=keyof typeof GUEST_ACTIONS;
type WriteAction=Exclude<Action,"VIEW">;
type Access=Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize"|"getAuthorizedBoFeatureCenterScope"|"getAuthorizedCenterScope"|"hasFounderCenterAuthority"|"evaluateAnyFeatureResources">;
type Row={category:GuestCategory;guardian_parent_user_id:string|null;guardian_relationship:GuestGuardian["relationship"]|null;id:string;person_id:string;person_mobile:string|null;person_version:number;center_id:string;center_name:string;name:string|null;gender:GuestGender|null;phone:string|null;birth_date:string|null;birth_year:number|null;birth_month:number|null;birth_day:number|null;birth_precision:"UNKNOWN"|"YEAR_ONLY"|"YEAR_MONTH"|"FULL_DATE";email:string|null;note:string|null;version:number;created_at:string;updated_at:string;created_by_user_id:string;updated_by_user_id:string};
type Receipt={fingerprint:string;guest_id:string;committed_version:number};
export type GuestProjection=GuestFields&{category:GuestCategory;guardian?:{parentUserId:string;relationship:GuestGuardian["relationship"];displayName:string|null;maskedPhone:string;phoneVerified:boolean}|null;id:string;personId:string;centerId:string;centerName:string;version:number;createdAt:string;updatedAt:string;createdBy:string|null;updatedBy:string|null};
/** Full guardian contact is an additive detail-only projection, never part of write receipts. */
export type GuestDetailProjection=Omit<GuestProjection,"guardian">&{guardian:(NonNullable<GuestProjection["guardian"]>&{phoneDisplay?:string})|null};
export type GuestWriteResult={guest:GuestProjection;committedVersion:number;replayed:boolean};
const SELECT="SELECT g.*,p.mobile AS person_mobile,p.version AS person_version,c.display_name AS center_name FROM mytime_guest_identity_view g JOIN persons p ON p.id=g.person_id JOIN centers c ON c.id=g.center_id AND c.status='active'";
const ACTIVE="SELECT 1 FROM centers WHERE id=? AND status='active'";

function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Guest action denied",category:"forbidden",httpStatus:403});}
function absent():never{throw new DomainError({code:ErrorCode.NotFound,message:"Guest or Center not found",category:"not_found",httpStatus:404});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Guest version or idempotency conflict",category:"conflict",httpStatus:409});}
function mobileConflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Person mobile already belongs to another Person",category:"conflict",httpStatus:409});}
function id(value:string){if(!isCanonicalId(value))invalid("Canonical identifier required");return value;}
function key(value:string){if(typeof value!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(value))invalid("Invalid idempotency key");return value;}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
function project(r:Row,names:ReadonlyMap<string,string>):GuestProjection {
 return {category:readGuestCategory(r.category),id:r.id,personId:r.person_id,centerId:r.center_id,centerName:r.center_name,name:r.name,gender:r.gender,phone:r.person_mobile,birthDate:r.birth_date,email:r.email,note:r.note,version:r.version,createdAt:r.created_at,updatedAt:r.updated_at,createdBy:names.get(r.created_by_user_id)??null,updatedBy:names.get(r.updated_by_user_id)??null};
}
export class MyTimeGuestService {
 constructor(private readonly db:D1Database,private readonly access:Access,private readonly clock=()=>new Date(),private readonly actorNames:(ids:readonly string[])=>Promise<ReadonlyMap<string,string>>=()=>Promise.resolve(new Map<string,string>())){}
 private async auth(ctx:RequestContext,p:AccessPrincipal,action:Action,center:string){
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==p.userId||ctx.actor.subject!==p.externalSubject||ctx.actor.support||p.externalProvider==="support")denied();
  const centerId=parseCanonicalId<"center">(id(center)),at=this.clock().toISOString();
  await this.access.validatePrincipal(p);
  await this.access.authorizeSurface(p,"BO",{centerId});
  for(const permission of action==="VIEW"?[GUEST_ACTIONS.VIEW]:[GUEST_ACTIONS.VIEW,GUEST_ACTIONS[action]]){
   const scope=await this.access.getAuthorizedBoFeatureCenterScope(p,permission,at),direct=await this.access.getAuthorizedCenterScope(p,permission,at);
   if(!scope.global&&!scope.centerIds.includes(centerId))denied();
   if(direct.global&&!(await this.access.hasFounderCenterAuthority(p,centerId)))denied();
   await this.access.authorize(p,permission,{centerId},at);
  }
  if(!await this.db.prepare(ACTIVE).bind(centerId).first())absent();
 }
 private async row(center:string,guest:string){const r=await this.db.prepare(SELECT+" WHERE g.center_id=? AND g.id=?").bind(center,guest).first<Row>();if(!r)absent();return r;}
 private async parentAuth(p:AccessPrincipal,center:string){
  const centerId=parseCanonicalId<"center">(center),at=this.clock().toISOString();
  for(const permission of ["identity.parent_directory.view","student.profile.view","membership.subscription.view"]){
   const scope=await this.access.getAuthorizedBoFeatureCenterScope(p,permission,at),direct=await this.access.getAuthorizedCenterScope(p,permission,at);
   if(!scope.global&&!scope.centerIds.includes(centerId))denied();
   if(direct.global&&!(await this.access.hasFounderCenterAuthority(p,centerId)))denied();
   await this.access.authorize(p,permission,{centerId},at);
  }
 }
 private async guardianContact(p:AccessPrincipal,center:string,parent:string,includePhoneDisplay=false){
  await this.parentAuth(p,center);
  // Same active affiliation OR current Student/placement rule as Parent Directory.
  // Raw normalized contact is returned only for the admitted Guest detail read.
  const at=this.clock().toISOString(),localDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(at));
  const row=await this.db.prepare(`SELECT p.display_name,i.normalized_value,i.verified_at FROM parent_user_identity_view p
   JOIN centers c ON c.id=? AND c.status='active'
   JOIN parent_contact_identifiers i ON i.parent_user_id=p.id AND i.identifier_type='PHONE' AND i.retired_at IS NULL
   WHERE p.id=? AND p.status='ACTIVE'
   AND (EXISTS(SELECT 1 FROM parent_center_affiliations pa WHERE pa.parent_user_id=p.id AND pa.center_id=c.id AND pa.status='ACTIVE')
   OR EXISTS(SELECT 1 FROM guardian_relationships gr JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
    WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=? AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)
    AND (EXISTS(SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=c.id)
    OR EXISTS(SELECT 1 FROM subscriptions su JOIN enrollments en ON en.subscription_id=su.id JOIN running_classes rc ON rc.id=en.running_class_id
     WHERE su.student_profile_id=sp.id AND su.lifecycle='ACTIVE' AND rc.center_id=c.id AND en.effective_from_local_date<=?
      AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?)))))
   ORDER BY i.is_primary DESC,i.id LIMIT 1`).bind(center,id(parent),at,at,localDate,localDate).first<{display_name:string|null;normalized_value:string;verified_at:string|null}>();
  if(!row)absent();
  await this.parentAuth(p,center);
  return {displayName:row.display_name,maskedPhone:maskParentContact(row.normalized_value,"PHONE")??"••••",phoneVerified:row.verified_at!==null,...(includePhoneDisplay&&/^\+[1-9]\d{6,14}$/.test(row.normalized_value)?{phoneDisplay:row.normalized_value}:{})};
 }
 private async projectDetail(p:AccessPrincipal,center:string,r:Row,names:ReadonlyMap<string,string>,includePhoneDisplay=false):Promise<GuestDetailProjection>{
  const base=project(r,names);
  if(r.category!=="MINOR"||!r.guardian_parent_user_id||!r.guardian_relationship)return {...base,guardian:null};
  try{
   const contact=await this.guardianContact(p,center,r.guardian_parent_user_id,includePhoneDisplay);
   if(includePhoneDisplay){
    const current=await this.row(center,r.id);
    if(current.version!==r.version||current.person_id!==r.person_id||current.category!==r.category||
       current.guardian_parent_user_id!==r.guardian_parent_user_id||current.guardian_relationship!==r.guardian_relationship)conflict();
    // Recheck eligible active Parent/contact and ordinary Parent read authority before returning a full value.
    const verified=await this.guardianContact(p,center,r.guardian_parent_user_id,true);
    if(JSON.stringify(verified)!==JSON.stringify(contact))conflict();
   }
   return {...base,guardian:{parentUserId:r.guardian_parent_user_id,relationship:r.guardian_relationship,...contact}};
  }
  catch(e){if(e instanceof DomainError&&[403,404].includes(e.httpStatus))return {...base,guardian:null};throw e;}
 }
 private async projection(ctx:RequestContext,p:AccessPrincipal,center:string,action:Action,rows:Row[],includeGuardian=false){
  const names=await this.actorNames([...new Set(rows.flatMap(r=>[r.created_by_user_id,r.updated_by_user_id]))]);
  await this.auth(ctx,p,action,center);const fresh=await Promise.all(rows.map(r=>this.row(center,r.id)));const result=includeGuardian?await Promise.all(fresh.map(r=>this.projectDetail(p,center,r,names))):fresh.map(r=>project(r,names));await this.auth(ctx,p,action,center);return result;
 }
 async list(ctx:RequestContext,p:AccessPrincipal,center:string,opts:{limit?:number;beforeId?:string}={}){
  const limit=opts.limit??100;if(!Number.isSafeInteger(limit)||limit<1||limit>100)invalid("Invalid list limit");
  const before=opts.beforeId===undefined?null:id(opts.beforeId);
  await this.auth(ctx,p,"VIEW",center);
  const rows=(await this.db.prepare(SELECT+" WHERE g.center_id=?"+(before?" AND g.id<?":"")+" ORDER BY g.id DESC LIMIT ?").bind(...(before?[center,before,limit+1]:[center,limit+1])).all<Row>()).results;
  const page=await this.projection(ctx,p,center,"VIEW",rows.slice(0,limit));
  return {guests:page,nextBeforeId:rows.length>limit?page.at(-1)!.id:null,scopeCenterId:center};
 }
 async detail(ctx:RequestContext,p:AccessPrincipal,center:string,guest:string):Promise<GuestDetailProjection>{
  id(guest);await this.auth(ctx,p,"VIEW",center);
  const row=await this.row(center,guest),names=await this.actorNames([...new Set([row.created_by_user_id,row.updated_by_user_id])]);
  await this.auth(ctx,p,"VIEW",center);
  const fresh=await this.row(center,guest),result=await this.projectDetail(p,center,fresh,names,true);
  await this.auth(ctx,p,"VIEW",center);
  return result;
 }
 async history(ctx:RequestContext,p:AccessPrincipal,center:string,guest:string){
  id(guest);await this.auth(ctx,p,"VIEW",center);await this.row(center,guest);
  await this.access.authorize(p,"access.audit.view",{centerId:parseCanonicalId<"center">(center)});
  const rows=(await this.db.prepare("SELECT a.id,a.occurred_at,a.action,a.actor_id,a.actor_type FROM audit_events a JOIN mytime_guest_identity_view g ON g.id=a.subject_id WHERE a.subject_type='mytime_guest' AND g.id=? AND g.center_id=? AND a.outcome='succeeded' AND a.action IN ('identity.mytime_guest_created','identity.mytime_guest_updated') ORDER BY a.occurred_at DESC,a.id DESC LIMIT 100").bind(guest,center).all<{id:string;occurred_at:string;action:string;actor_id:string|null;actor_type:string}>()).results;
  const names=await this.actorNames([...new Set(rows.flatMap(row=>row.actor_id?[row.actor_id]:[]))]);
  await this.auth(ctx,p,"VIEW",center);await this.row(center,guest);
  await this.access.authorize(p,"access.audit.view",{centerId:parseCanonicalId<"center">(center)});
  return {events:rows.map(row=>({id:row.id,occurredAt:row.occurred_at,action:row.action,actorType:row.actor_type,actorName:row.actor_id?names.get(row.actor_id)??null:null})),scopeCenterId:center};
 }
 private async replay(ctx:RequestContext,p:AccessPrincipal,center:string,action:WriteAction,k:string,f:string):Promise<GuestWriteResult|null>{
  const receipt=await this.db.prepare("SELECT fingerprint,guest_id,committed_version FROM mytime_guest_receipts WHERE actor_id=? AND center_id=? AND action=? AND key_hash=?").bind(p.userId,center,action,k).first<Receipt>();
  if(!receipt)return null;if(receipt.fingerprint!==f)conflict();
  await this.auth(ctx,p,action,center);
  return {guest:(await this.projection(ctx,p,center,action,[await this.row(center,receipt.guest_id)],true))[0]!,committedVersion:receipt.committed_version,replayed:true};
 }
 private receipt(p:AccessPrincipal,center:string,action:WriteAction,k:string,f:string,guest:string,version:number,event:string){
  return this.db.prepare("INSERT INTO mytime_guest_receipts(actor_id,center_id,action,key_hash,fingerprint,guest_id,committed_version) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM mytime_guest_identity_view WHERE id=? AND center_id=? AND last_audit_event_id=?)").bind(p.userId,center,action,k,f,guest,version,guest,center,event);
 }
 private async personVisibility(p:AccessPrincipal,center:string){
  const centerId=parseCanonicalId<"center">(center),roles=new Set<PersonAccountRole>(["Guest"]);
  // Same BO feature-read decisions and inherited Parent prerequisites as the
  // canonical Person picker. Account lifecycle never grants visibility.
  const founder=await this.access.hasFounderCenterAuthority(p,centerId);
  const canRead=async(permission:string)=>founder||(await this.access.evaluateAnyFeatureResources(p,"BO",[permission],[{centerId}]))[0]===true;
  if(await canRead("student.profile.view"))roles.add("Student");
  if(await canRead("identity.parent_directory.view"))roles.add("Parent");
  const inherited=roles.has("Student")&&await canRead("membership.subscription.view");
  return personActorVisibilityBindings(center,roles,inherited,this.clock());
 }
 private async createForPerson(ctx:RequestContext,p:AccessPrincipal,center:string,command:ExistingPersonGuestCreate,k:string,f:string,at:string):Promise<GuestWriteResult>{
  const visibility=await this.personVisibility(p,center);
  const person=await this.db.prepare(`SELECT p.full_name,p.gender,p.mobile,p.version,
   CASE WHEN p.birth_precision='FULL_DATE' THEN printf('%04d-%02d-%02d',p.birth_year,p.birth_month,p.birth_day) ELSE NULL END AS birth_date
   FROM persons p WHERE p.id=? AND EXISTS(${PERSON_VISIBLE_ACTORS_CTE} SELECT 1 FROM visible_actors WHERE person_id=p.id)`)
   .bind(command.personId,...visibility).first<{full_name:string|null;gender:GuestGender|null;mobile:string|null;version:number;birth_date:string|null}>();
  // Unknown, inactive and unreadable Persons share the same response.
  if(!person)absent();
  if(person.version!==command.expectedPersonVersion)conflict();
  const fields=normalizeGuestIntake({name:person.full_name,gender:person.gender,phone:person.mobile,birthDate:person.birth_date,...command.fields},at.slice(0,10));
  if(fields.guardian)await this.guardianContact(p,center,fields.guardian.parentUserId);
  const guest=createCanonicalId<"mytime_guest">();
  const event=createAuditEvent(ctx,"identity.mytime_guest_created","mytime_guest",guest,{centerId:center,personId:command.personId,version:1,changedFields:["personId","category","email","note","guardian"]},undefined,at);
  await this.auth(ctx,p,"CREATE",center);
  if(fields.guardian)await this.parentAuth(p,center);
  const currentVisibility=await this.personVisibility(p,center);
  try{await new D1AtomicWriter(this.db).commit([
   // A scalar eligibility/CAS miss becomes NULL in the NOT NULL Person FK.
   // This MUST abort the batch, never silently insert zero rows then audit.
   this.db.prepare(`INSERT INTO mytime_guest_profiles(id,person_id,center_id,email,note,category,guardian_parent_user_id,guardian_relationship,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id)
    VALUES(?,(SELECT p.id FROM persons p WHERE p.id=? AND p.version=? AND EXISTS(${PERSON_VISIBLE_ACTORS_CTE} SELECT 1 FROM visible_actors WHERE person_id=p.id)),(SELECT id FROM centers WHERE id=? AND status='active'),?,?,?,?,?,?,?,?,?,?)`)
    .bind(guest,command.personId,command.expectedPersonVersion,...currentVisibility,center,fields.email,fields.note,fields.category,fields.guardian?.parentUserId??null,fields.guardian?.relationship??null,at,p.userId,at,p.userId,event.id),
   new AuditRepository(this.db).prepareAppend(event),
   this.db.prepare("INSERT INTO mytime_guest_receipts(actor_id,center_id,action,key_hash,fingerprint,guest_id,committed_version) VALUES(?,?,'CREATE',?,?,?,1)")
    .bind(p.userId,center,k,f,guest),
  ]);}catch(error){
   const raced=await this.replay(ctx,p,center,"CREATE",k,f);if(raced)return raced;
   if(error instanceof Error&&/mytime_guest_profiles\.(person_id|center_id)|GUEST_INTAKE_INVALID|GUEST_PERSON_MOBILE_REQUIRED/.test(error.message))conflict();
   throw error;
  }
  const committed=await this.replay(ctx,p,center,"CREATE",k,f);if(!committed)conflict();return {...committed,replayed:false};
 }
 async create(ctx:RequestContext,p:AccessPrincipal,input:{centerId:string;idempotencyKey:string;fields:unknown}):Promise<GuestWriteResult>{
  const center=id(input.centerId),at=this.clock().toISOString(),command=normalizeGuestCreate(input.fields,at.slice(0,10));
  const k=await hash(key(input.idempotencyKey)),f=await hash(command.mode==="existing"?existingPersonGuestFingerprint(center,command):guestIntakeRequestFingerprint(center,"create",null,null,command.patch));
  await this.auth(ctx,p,"CREATE",center);const old=await this.replay(ctx,p,center,"CREATE",k,f);if(old)return old;
  if(command.mode==="existing")return this.createForPerson(ctx,p,center,command,k,f,at);
  const patch=command.patch;
  const fields=normalizeGuestIntake({...emptyGuest,...patch},at.slice(0,10));const birth=fields.birthDate?{birthYear:Number(fields.birthDate.slice(0,4)),birthMonth:Number(fields.birthDate.slice(5,7)),birthDay:Number(fields.birthDate.slice(8,10)),birthPrecision:"FULL_DATE" as const}:{birthYear:null,birthMonth:null,birthDay:null,birthPrecision:"UNKNOWN" as const};if(fields.guardian)await this.guardianContact(p,center,fields.guardian.parentUserId);
  const person=createCanonicalId<"person">(),guest=createCanonicalId<"mytime_guest">(),audit=new AuditRepository(this.db);
  const personEvent=createAuditEvent(ctx,"identity.person_created","person",person,{sourceType:"MYTIME_GUEST",sourceId:guest},undefined,at);
  const event=createAuditEvent(ctx,"identity.mytime_guest_created","mytime_guest",guest,{centerId:center,personId:person,version:1,changedFields:Object.keys(patch)},undefined,at);
  await this.auth(ctx,p,"CREATE",center);
  if(fields.guardian)await this.parentAuth(p,center);
  try{await new D1AtomicWriter(this.db).commit([
   this.db.prepare("INSERT INTO persons(id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,1)").bind(person,fields.name,fields.gender,birth.birthYear,birth.birthMonth,birth.birthDay,birth.birthPrecision,fields.phone,at,at),
   this.db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,email,note,category,guardian_parent_user_id,guardian_relationship,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,(SELECT id FROM centers WHERE id=? AND status='active'),?,?,?,?,?,?,?,?,?,?)").bind(guest,person,center,fields.email,fields.note,fields.category,fields.guardian?.parentUserId??null,fields.guardian?.relationship??null,at,p.userId,at,p.userId,event.id),
   audit.prepareAppend(personEvent),
   audit.prepareAppend(event),
   this.receipt(p,center,"CREATE",k,f,guest,1,event.id),
  ]);}catch(error){const raced=await this.replay(ctx,p,center,"CREATE",k,f);if(raced)return raced;if(error instanceof Error&&(error.message.includes("persons.mobile")||error.message.includes("idx_persons_mobile_unique")))mobileConflict();if(error instanceof Error&&(error.message.includes("GUEST_INTAKE_INVALID")||error.message.includes("GUEST_PERSON_MOBILE_REQUIRED")))conflict();throw error;}
  const committed=await this.replay(ctx,p,center,"CREATE",k,f);if(!committed)conflict();return {...committed,replayed:false};
 }
 async edit(ctx:RequestContext,p:AccessPrincipal,input:{centerId:string;guestId:string;idempotencyKey:string;expectedVersion:number;fields:unknown}):Promise<GuestWriteResult>{
  const center=id(input.centerId),guest=id(input.guestId),v=input.expectedVersion,at=this.clock().toISOString(),patch=normalizeGuestIntakePatch(input.fields,at.slice(0,10));
  if(!Number.isSafeInteger(v)||v<1||Object.keys(patch).length===0)invalid("Expected version and changed fields required");
  const k=await hash(key(input.idempotencyKey)),f=await hash(guestIntakeRequestFingerprint(center,"patch",guest,v,patch));
  await this.auth(ctx,p,"EDIT",center);const old=await this.replay(ctx,p,center,"EDIT",k,f);if(old)return old;
  const current=await this.row(center,guest);if(current.version!==v)conflict();
  const prior=project(current,new Map());
  const previousGuardian=current.guardian_parent_user_id&&current.guardian_relationship?{parentUserId:current.guardian_parent_user_id,relationship:current.guardian_relationship}:null;
  const fields=normalizeGuestIntake({name:prior.name,gender:prior.gender,phone:prior.phone,birthDate:prior.birthDate,email:prior.email,note:prior.note,category:prior.category,guardian:patch.category==="ADULT"?null:previousGuardian,...patch},at.slice(0,10));
  if(fields.category==="ADULT"&&!fields.phone)invalid("Adult Guest must have an explicitly set Person mobile");
  if(previousGuardian)await this.parentAuth(p,center);
  if(fields.guardian)await this.guardianContact(p,center,fields.guardian.parentUserId);
  const keys=Object.keys(patch);
  if(previousGuardian&&!fields.guardian&&!keys.includes("guardian"))keys.push("guardian");
  const nextName=Object.hasOwn(patch,"name")?fields.name:current.name;
  const nextGender=Object.hasOwn(patch,"gender")?fields.gender:current.gender;
  let nextBirthYear=current.birth_year,nextBirthMonth=current.birth_month,nextBirthDay=current.birth_day;
  let nextBirthPrecision=current.birth_precision;
  if(Object.hasOwn(patch,"birthDate")){
   if(fields.birthDate){nextBirthYear=Number(fields.birthDate.slice(0,4));nextBirthMonth=Number(fields.birthDate.slice(5,7));nextBirthDay=Number(fields.birthDate.slice(8,10));nextBirthPrecision="FULL_DATE";}
   else{nextBirthYear=null;nextBirthMonth=null;nextBirthDay=null;nextBirthPrecision="UNKNOWN";}
  }
  const mobileChanged=fields.phone!==current.person_mobile;
  const nameChanged=nextName!==current.name;
  const genderChanged=nextGender!==current.gender;
  const birthChanged=nextBirthYear!==current.birth_year||nextBirthMonth!==current.birth_month||nextBirthDay!==current.birth_day||nextBirthPrecision!==current.birth_precision;
  const personChanged=mobileChanged||nameChanged||genderChanged||birthChanged;
  const personChangedFields=[...(nameChanged?["fullName"]:[]),...(genderChanged?["gender"]:[]),...(birthChanged?["birthDate"]:[]),...(mobileChanged?["mobile"]:[])];
  const mobileOnly=mobileChanged&&!nameChanged&&!genderChanged&&!birthChanged;
  const personEvent=personChanged?createAuditEvent(ctx,mobileOnly?"identity.person_mobile_updated":"identity.person_demographics_updated","person",parseCanonicalId<"person">(current.person_id),{sourceType:"MYTIME_GUEST",sourceId:guest,changedFields:personChangedFields},undefined,at):null;
  const event=createAuditEvent(ctx,"identity.mytime_guest_updated","mytime_guest",parseCanonicalId(guest),{centerId:center,fromVersion:v,toVersion:v+1,changedFields:keys},undefined,at);
  const personVersionAfter=current.person_version+(personChanged?1:0);
  await this.auth(ctx,p,"EDIT",center);
  if(previousGuardian||fields.guardian)await this.parentAuth(p,center);
  try{await new D1AtomicWriter(this.db).commit([
   ...(personEvent?[
    this.db.prepare("UPDATE persons SET full_name=?,gender=?,birth_year=?,birth_month=?,birth_day=?,birth_precision=?,mobile=?,updated_at=?,version=version+1 WHERE id=? AND version=?").bind(nextName,nextGender,nextBirthYear,nextBirthMonth,nextBirthDay,nextBirthPrecision,fields.phone,at,current.person_id,current.person_version),
    this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM persons WHERE id=? AND full_name IS ? AND gender IS ? AND birth_year IS ? AND birth_month IS ? AND birth_day IS ? AND birth_precision=? AND mobile IS ? AND version=?)").bind(personEvent.id,personEvent.occurredAt,personEvent.requestId,personEvent.actorType,personEvent.actorId,personEvent.action,personEvent.subjectType,personEvent.subjectId,personEvent.outcome,personEvent.environment,JSON.stringify(personEvent.payload),personEvent.schemaVersion,current.person_id,nextName,nextGender,nextBirthYear,nextBirthMonth,nextBirthDay,nextBirthPrecision,fields.phone,personVersionAfter),
   ]:[]),
   this.db.prepare("UPDATE mytime_guest_profiles SET email=?,note=?,category=?,guardian_parent_user_id=?,guardian_relationship=?,version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND center_id=? AND version=? AND EXISTS("+ACTIVE+") AND EXISTS(SELECT 1 FROM persons WHERE id=? AND version=?)").bind(fields.email,fields.note,fields.category,fields.guardian?.parentUserId??null,fields.guardian?.relationship??null,at,p.userId,event.id,guest,center,v,center,current.person_id,personVersionAfter),
   // Conditional Guest audit and receipt follow both the Person CAS and this Guest CAS.
   this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM mytime_guest_identity_view WHERE id=? AND center_id=? AND last_audit_event_id=?)").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,guest,center,event.id),
   this.receipt(p,center,"EDIT",k,f,guest,v+1,event.id),
  ]);}catch(error){const raced=await this.replay(ctx,p,center,"EDIT",k,f);if(raced)return raced;if(error instanceof Error&&(error.message.includes("persons.mobile")||error.message.includes("idx_persons_mobile_unique")))mobileConflict();if(error instanceof Error&&(error.message.includes("GUEST_INTAKE_INVALID")||error.message.includes("GUEST_PERSON_MOBILE_REQUIRED")))conflict();throw error;}
  const committed=await this.replay(ctx,p,center,"EDIT",k,f);if(!committed){await this.row(center,guest);conflict();}return {...committed,replayed:false};
 }
}
