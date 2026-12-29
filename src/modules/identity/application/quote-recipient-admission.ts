import type {AccessPrincipal} from "../../access-control/domain/types";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {QuoteLeaderAdmission} from "../../workforce/application/quote-leader-admission";
type SingleRecipient =
 | {mode:"EXISTING_PARENT_EXISTING_LEARNER";parentId:string;learnerId:string}
 | {mode:"EXISTING_PARENT_NEW_LEARNER";parentId:string;learnerName:string;intakeOnly:true}
 | {mode:"NEW_PARENT_NEW_LEARNER";parentName:string;learnerName:string;intakeOnly:true}
 | {mode:"INDEPENDENT_MYTIME";guestId:string;consultationOnly:true}
 | {mode:"INDEPENDENT_MYTIME";learnerName:string;consultationOnly:true};
export type QuoteFamilyMember={kind:"EXISTING";learnerId:string}|{kind:"NEW";learnerName:string};
export type QuoteFamilyRecipient=
 | {mode:"EXISTING_PARENT_EXISTING_LEARNER"|"EXISTING_PARENT_NEW_LEARNER";parentId:string;learners:QuoteFamilyMember[]}
 | {mode:"NEW_PARENT_NEW_LEARNER";parentName:string;learners:QuoteFamilyMember[]};
type Recipient=SingleRecipient|QuoteFamilyRecipient;
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid quote recipient",category:"validation",httpStatus:400})};
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Quote recipient unavailable",category:"forbidden",httpStatus:403})};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const rid=(v:unknown):string=>typeof v==="string"&&isCanonicalId(v)?v:invalid();
const name=(v:unknown):string=>typeof v==="string"&&v.trim().length>0&&v.trim().length<=120?v.trim():invalid();
/** The native wizard has a single parent and an ordered set of 1-3 learners.
 * The primary learner determines the selected case. Other siblings can mix existing and intake.
 * New intake is label text only; existing IDs must be distinct and are never resolved by name. */
function parseFamily(input:unknown):QuoteFamilyRecipient {
 if(!object(input)||!Array.isArray(input.learners)||input.learners.length<1||input.learners.length>3)return invalid();
 const members:QuoteFamilyMember[]=input.learners.map((member:unknown)=>{
  if(!object(member))return invalid();
  if(member.kind==="EXISTING"&&exact(member,["kind","learnerId"]))return {kind:"EXISTING",learnerId:rid(member.learnerId)};
  if(member.kind==="NEW"&&exact(member,["kind","learnerName"]))return {kind:"NEW",learnerName:name(member.learnerName)};
  return invalid();
 });
 const known=members.filter(m=>m.kind==="EXISTING").map(m=>m.learnerId);
 if(new Set(known).size!==known.length)return invalid();
 if(input.mode==="NEW_PARENT_NEW_LEARNER"){
  if(!exact(input,["mode","parentName","learners"])||known.length!==0)return invalid();
  return {mode:input.mode,parentName:name(input.parentName),learners:members};
 }
 if(input.mode==="EXISTING_PARENT_EXISTING_LEARNER"||input.mode==="EXISTING_PARENT_NEW_LEARNER"){
  if(!exact(input,["mode","parentId","learners"])||members[0]?.kind!==(input.mode==="EXISTING_PARENT_EXISTING_LEARNER"?"EXISTING":"NEW"))return invalid();
  return {mode:input.mode,parentId:rid(input.parentId),learners:members};
 }
 return invalid();
}
function familySingles(input:QuoteFamilyRecipient):SingleRecipient[]{
 const family=parseFamily(input);
 return family.learners.map(member=>{
  if(family.mode==="NEW_PARENT_NEW_LEARNER"){
   if(member.kind!=="NEW")return invalid();
   return {mode:"NEW_PARENT_NEW_LEARNER",parentName:family.parentName,learnerName:member.learnerName,intakeOnly:true};
  }
  return member.kind==="EXISTING"?{mode:"EXISTING_PARENT_EXISTING_LEARNER",parentId:family.parentId,learnerId:member.learnerId}:
   {mode:"EXISTING_PARENT_NEW_LEARNER",parentId:family.parentId,learnerName:member.learnerName,intakeOnly:true};
 });
}
const combine=(guards:{sql:string;bindings:string[]}[])=>({sql:"("+guards.map(g=>g.sql).join(" AND ")+")",bindings:guards.flatMap(g=>g.bindings)});
/** Same Center-affiliation / effective guardian and enrollment criterion as ParentUserService.searchActiveInCenter.
 * Return only canonical identity IDs or intake text; never contact channels or a new identity.
 * Existing recipient associations are rechecked per draft command, with atomic storage guards still required.
 */
const studentCenter=`(EXISTS (SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=?)
 OR EXISTS (SELECT 1 FROM subscriptions su JOIN enrollments en ON en.subscription_id=su.id
 JOIN running_classes rc ON rc.id=en.running_class_id
 WHERE su.student_profile_id=sp.id AND su.lifecycle='ACTIVE' AND en.effective_from_local_date<=?
 AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) AND rc.center_id=?))`;
const parentQuery=`SELECT 1 AS eligible FROM parent_user_identity_view p WHERE p.id=? AND p.status='ACTIVE'
 AND (EXISTS (SELECT 1 FROM parent_center_affiliations pa JOIN centers c ON c.id=pa.center_id AND c.status='active'
 WHERE pa.parent_user_id=p.id AND pa.status='ACTIVE' AND pa.center_id=?)
 OR EXISTS (SELECT 1 FROM guardian_relationships gr JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
 WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=?
 AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) AND ${studentCenter}))`;
const pairQuery=`SELECT 1 AS eligible FROM parent_user_identity_view p JOIN guardian_relationships gr ON gr.parent_user_id=p.id
 JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
 WHERE p.id=? AND p.status='ACTIVE' AND sp.id=? AND gr.status='ACTIVE'
 AND gr.effective_from<=? AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)
 AND ${studentCenter}`;
const adultGuestQuery="SELECT 1 FROM mytime_guest_identity_view g JOIN centers c ON c.id=g.center_id AND c.status='active' WHERE g.id=? AND g.center_id=? AND g.category='ADULT'";
/** Candidate recipient predicate for the same statement as a draft write, after validation.
 * This does not authorize the actor; it reuses the existing relationship and affiliation rules.
 * The timestamp is generated by the trusted server at the command boundary.
 */
export function quoteRecipientWriteFence(recipient:Recipient,centerId:string,at:Date):{sql:string;bindings:string[]} {
 if("learners" in recipient)return combine(familySingles(recipient).map(m=>quoteRecipientWriteFence(m,centerId,at)));
 const now=at.toISOString();
 const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(at);
 const exists=(query:string,...bindings:string[])=>({sql:"EXISTS ("+query+")",bindings});
 switch(recipient.mode){
  case "EXISTING_PARENT_EXISTING_LEARNER":return exists(pairQuery,recipient.parentId,recipient.learnerId,now,now,centerId,day,day,centerId);
  case "EXISTING_PARENT_NEW_LEARNER":return exists(parentQuery,recipient.parentId,centerId,now,now,centerId,day,day,centerId);
  case "INDEPENDENT_MYTIME":if("guestId" in recipient)return exists(adultGuestQuery,recipient.guestId,centerId);break;
  case "NEW_PARENT_NEW_LEARNER":break;
 }
 // Names are unlinked consultation/intake text, not canonical identity creation.
 return exists("SELECT 1 FROM centers WHERE id=? AND status='active'",centerId);
}
/** PAP-3153 internal only. Uses the actual active shift admission on every call. */
export class QuoteRecipientAdmission{
 constructor(private readonly db:D1Database,private readonly admission:Pick<QuoteLeaderAdmission,"require">,private readonly clock:()=>Date=()=>new Date()){}
 async resolve(principal:AccessPrincipal,centerId:string,input:unknown,action:"create"|"update"="create"):Promise<Recipient>{
  const scope=await this.admission.require(principal,action,centerId);
  if(!object(input))return invalid();
  if(Object.hasOwn(input,"learners")){
   const family=parseFamily(input);
   const fence=quoteRecipientWriteFence(family,scope.centerId,this.clock());
   if(!await this.db.prepare("SELECT 1 WHERE "+fence.sql).bind(...fence.bindings).first())return denied();
   return family;
  }
  const at=this.clock();const now=at.toISOString();
  const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(at);
  const c=scope.centerId;
  const check=async(q:string,...args:string[])=>{if(!await this.db.prepare(q).bind(...args).first())denied()};
  switch(input.mode){
   case "EXISTING_PARENT_EXISTING_LEARNER":{
    if(!exact(input,["mode","parentId","learnerId"]))return invalid();
    const parentId=rid(input.parentId),learnerId=rid(input.learnerId);
    await check(pairQuery,parentId,learnerId,now,now,c,day,day,c);
    return {mode:input.mode,parentId,learnerId};
   }
   case "EXISTING_PARENT_NEW_LEARNER":{
    if(!exact(input,["mode","parentId","learnerName"]))return invalid();
    const parentId=rid(input.parentId),learnerName=name(input.learnerName);
    await check(parentQuery,parentId,c,now,now,c,day,day,c);
    return {mode:input.mode,parentId,learnerName,intakeOnly:true};
   }
   case "NEW_PARENT_NEW_LEARNER":{
    if(!exact(input,["mode","parentName","learnerName"]))return invalid();
    return {mode:input.mode,parentName:name(input.parentName),learnerName:name(input.learnerName),intakeOnly:true};
   }
   case "INDEPENDENT_MYTIME":{
    if(exact(input,["mode","guestId"])){
     const guestId=rid(input.guestId);
     // Independent adult guest; minors/unknown categories require guardian/intake review.
     await check(adultGuestQuery,guestId,c);
     return {mode:input.mode,guestId,consultationOnly:true};
    }
    if(exact(input,["mode","learnerName"]))return {mode:input.mode,learnerName:name(input.learnerName),consultationOnly:true};
    return invalid();
   }
   default:return invalid();
  }
 }
}

/** Same-statement current recipient predicates. Use database time, not queued command time. */
const commitClock=(q:string)=>q
 .replaceAll("gr.effective_from<=?","gr.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')")
 .replaceAll("gr.effective_until_exclusive>?","gr.effective_until_exclusive>strftime('%Y-%m-%dT%H:%M:%fZ','now')")
 .replaceAll("en.effective_from_local_date<=?","en.effective_from_local_date<=date('now','+7 hours')")
 .replaceAll("en.effective_until_exclusive_local_date>?","en.effective_until_exclusive_local_date>date('now','+7 hours')");
export function quoteRecipientCommitFence(recipient:Recipient,centerId:string):{sql:string;bindings:string[]} {
 if("learners" in recipient)return combine(familySingles(recipient).map(m=>quoteRecipientCommitFence(m,centerId)));
 const exists=(q:string,...bindings:string[])=>({sql:"EXISTS ("+commitClock(q)+")",bindings});
 switch(recipient.mode){
  case "EXISTING_PARENT_EXISTING_LEARNER":return exists(pairQuery,recipient.parentId,recipient.learnerId,centerId,centerId);
  case "EXISTING_PARENT_NEW_LEARNER":return exists(parentQuery,recipient.parentId,centerId,centerId,centerId);
  case "INDEPENDENT_MYTIME":if("guestId" in recipient)return exists(adultGuestQuery,recipient.guestId,centerId);break;
  case "NEW_PARENT_NEW_LEARNER":break;
 }
 return exists("SELECT 1 FROM centers WHERE id=? AND status='active'",centerId);
}
/** Correlated read/update check of the already stored, validated recipient. The fixed
 * column expression is owned by this contract; never interpolate client SQL. */
export function quoteStoredRecipientCommitFence(centerId:string):{sql:string;bindings:string[]} {
 const j=(key:string)=>"json_extract(quotes.recipient_json,'$."+key+"')";
 const pair=commitClock(pairQuery).replace("p.id=?", "p.id="+j("parentId")).replace("sp.id=?", "sp.id="+j("learnerId"));
 const parent=commitClock(parentQuery).replace("p.id=?", "p.id="+j("parentId"));
 const guest=adultGuestQuery.replace("g.id=?", "g.id="+j("guestId"));
 // Existing internal single-recipient fixtures remain readable; the native family transport
 // uses the array shape. Every stored member is revalidated in the SAME D1 statement.
 const mode=j("mode"),members="CASE WHEN json_type(quotes.recipient_json,'$.learners')='array' THEN json_extract(quotes.recipient_json,'$.learners') ELSE '[]' END";
 const member="CASE WHEN m.type='object' THEN m.value ELSE '{}' END";
 const mk=(k:string)=>"json_extract(("+member+"),'$."+k+"')";
 const memberPair=commitClock(pairQuery).replace("p.id=?", "p.id="+j("parentId")).replace("sp.id=?", "sp.id="+mk("learnerId"));
 const familyParent=commitClock(parentQuery).replace("p.id=?", "p.id="+j("parentId"));
 const memberName="(typeof("+mk("learnerName")+")='text' AND length(trim("+mk("learnerName")+")) BETWEEN 1 AND 120)";
 const first="json_extract(quotes.recipient_json,'$.learners[0].kind')";
 const knownMode="("+mode+" IN ('EXISTING_PARENT_EXISTING_LEARNER','EXISTING_PARENT_NEW_LEARNER'))";
 const family="(json_type(quotes.recipient_json,'$.learners')='array' AND json_array_length("+members+") BETWEEN 1 AND 3"+
  " AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active')"+
  " AND (CASE "+mode+" WHEN 'EXISTING_PARENT_EXISTING_LEARNER' THEN "+first+"='EXISTING'"+
  " WHEN 'EXISTING_PARENT_NEW_LEARNER' THEN "+first+"='NEW'"+
  " WHEN 'NEW_PARENT_NEW_LEARNER' THEN typeof("+j("parentName")+")='text' AND length(trim("+j("parentName")+")) BETWEEN 1 AND 120 ELSE 0 END)"+
  " AND (CASE WHEN "+knownMode+" THEN EXISTS("+familyParent+") ELSE 1 END)"+
  " AND NOT EXISTS(SELECT 1 FROM json_each("+members+") m WHERE (CASE WHEN m.type<>'object' THEN 1"+
  " WHEN "+mk("kind")+"='NEW' THEN NOT ("+memberName+" AND (SELECT count(*) FROM json_each(("+member+")))=2)"+
  " WHEN "+mk("kind")+"='EXISTING' THEN NOT ("+knownMode+" AND typeof("+mk("learnerId")+")='text' AND (SELECT count(*) FROM json_each(("+member+")))=2 AND EXISTS("+memberPair+"))"+
  " ELSE 1 END))"+
  " AND NOT EXISTS(SELECT 1 FROM json_each("+members+") m WHERE "+mk("kind")+"='EXISTING' GROUP BY "+mk("learnerId")+" HAVING count(*)>1))";
 const namePresent=(key:string)=>"(typeof("+j(key)+")='text' AND length(trim("+j(key)+")) BETWEEN 1 AND 120)";
 return {sql:"(CASE WHEN json_type(quotes.recipient_json,'$.learners') IS NOT NULL THEN "+family+" ELSE (CASE "+j("mode")+
  " WHEN 'EXISTING_PARENT_EXISTING_LEARNER' THEN EXISTS ("+pair+")"+
  " WHEN 'EXISTING_PARENT_NEW_LEARNER' THEN "+namePresent("learnerName")+" AND EXISTS ("+parent+")"+
  " WHEN 'NEW_PARENT_NEW_LEARNER' THEN "+namePresent("parentName")+" AND "+namePresent("learnerName")+
  " WHEN 'INDEPENDENT_MYTIME' THEN CASE WHEN "+j("guestId")+" IS NOT NULL THEN EXISTS ("+guest+") ELSE "+namePresent("learnerName")+" END"+
  " ELSE 0 END) END)",bindings:[centerId,centerId,centerId,centerId,centerId,centerId,centerId,centerId,centerId,centerId,centerId,centerId]};
}

export type QuoteRecipientLabels=Readonly<{parentName:string|null;learnerName:string}>;
/** Internal identity projection for an already admitted quote command, not an API or actor grant.
 * Reuse the recipient eligibility predicate in the same read. No contact details, identity
 * creation, fallback names for known IDs, or inferred parent for an independent guest. */
export class QuoteRecipientLabelReader {
 constructor(private readonly db:D1Database){}
 async resolve(recipient:SingleRecipient,centerId:string,at:Date):Promise<QuoteRecipientLabels|null>{
  const eligible=quoteRecipientWriteFence(recipient,centerId,at);
  let select:string;
  let args:(string|null)[];
  switch(recipient.mode){
   case "EXISTING_PARENT_EXISTING_LEARNER":
    select="SELECT p.display_name AS parentName,s.display_name AS learnerName FROM parent_user_identity_view p JOIN student_profile_identity_view s ON s.id=? AND s.status='ACTIVE' WHERE p.id=? AND p.status='ACTIVE'";
    args=[recipient.learnerId,recipient.parentId];break;
   case "EXISTING_PARENT_NEW_LEARNER":
    select="SELECT p.display_name AS parentName,? AS learnerName FROM parent_user_identity_view p WHERE p.id=? AND p.status='ACTIVE'";
    args=[recipient.learnerName,recipient.parentId];break;
   case "NEW_PARENT_NEW_LEARNER":
    select="SELECT ? AS parentName,? AS learnerName WHERE 1=1";
    args=[recipient.parentName,recipient.learnerName];break;
   case "INDEPENDENT_MYTIME":
    if("guestId" in recipient){
     select="SELECT NULL AS parentName,g.name AS learnerName FROM mytime_guest_identity_view g WHERE g.id=? AND g.center_id=? AND g.category='ADULT'";
     args=[recipient.guestId,centerId];
    }else{
     select="SELECT NULL AS parentName,? AS learnerName WHERE 1=1";
     args=[recipient.learnerName];
    }
    break;
  }
  const rows=(await this.db.prepare(select+" AND "+eligible.sql+" AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active') LIMIT 2")
   .bind(...args,...eligible.bindings,centerId).all<QuoteRecipientLabels>()).results;
  const row=rows[0];
  if(rows.length!==1||!row||typeof row.learnerName!=="string"||!row.learnerName.trim())return null;
  if(recipient.mode!=="INDEPENDENT_MYTIME"&&(typeof row.parentName!=="string"||!row.parentName.trim()))return null;
  return {parentName:row.parentName===null?null:row.parentName.trim(),learnerName:row.learnerName.trim()};
 }

 async resolveFamily(recipient:QuoteFamilyRecipient,centerId:string,at:Date):Promise<{parentName:string;learners:QuoteRecipientLabels[]}|null>{
  const singles=familySingles(recipient),rows=await Promise.all(singles.map(m=>this.resolve(m,centerId,at)));
  const first=rows[0]?.parentName;
  if(!first||rows.some(row=>!row||row.parentName!==first))return null;
  return {parentName:first,learners:rows.filter((row):row is QuoteRecipientLabels=>row!==null)};
 }
}
