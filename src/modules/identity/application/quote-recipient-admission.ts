import type {AccessPrincipal} from "../../access-control/domain/types";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {QuoteLeaderAdmission} from "../../workforce/application/quote-leader-admission";
type Recipient =
 | {mode:"EXISTING_PARENT_EXISTING_LEARNER";parentId:string;learnerId:string}
 | {mode:"EXISTING_PARENT_NEW_LEARNER";parentId:string;learnerName:string;intakeOnly:true}
 | {mode:"NEW_PARENT_NEW_LEARNER";parentName:string;learnerName:string;intakeOnly:true}
 | {mode:"INDEPENDENT_MYTIME";guestId:string;consultationOnly:true}
 | {mode:"INDEPENDENT_MYTIME";learnerName:string;consultationOnly:true};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid quote recipient",category:"validation",httpStatus:400})};
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Quote recipient unavailable",category:"forbidden",httpStatus:403})};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const rid=(v:unknown):string=>typeof v==="string"&&isCanonicalId(v)?v:invalid();
const name=(v:unknown):string=>typeof v==="string"&&v.trim().length>0&&v.trim().length<=120?v.trim():invalid();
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
/** PAP-3153 internal only. Uses the actual active shift admission on every call. */
export class QuoteRecipientAdmission{
 constructor(private readonly db:D1Database,private readonly admission:Pick<QuoteLeaderAdmission,"require">,private readonly clock:()=>Date=()=>new Date()){}
 async resolve(principal:AccessPrincipal,centerId:string,input:unknown):Promise<Recipient>{
  const scope=await this.admission.require(principal,"create",centerId);
  if(!object(input))return invalid();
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
     await check("SELECT 1 FROM mytime_guest_identity_view g JOIN centers c ON c.id=g.center_id AND c.status='active' WHERE g.id=? AND g.center_id=? AND g.category='ADULT'",guestId,c);
     return {mode:input.mode,guestId,consultationOnly:true};
    }
    if(exact(input,["mode","learnerName"]))return {mode:input.mode,learnerName:name(input.learnerName),consultationOnly:true};
    return invalid();
   }
   default:return invalid();
  }
 }
}
