// PAP-2029: Person Wish BO event admission, local candidate; no route or new grant.
import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {wishReversalConflict} from "./pls-wish-bo-event-admission";
import type {NativeWishReversalRepositoryCandidate} from "./person-wish-native-reversal-repository-candidate";
import type {WishOutcomeRow} from "./pls-wish-event-read-repository";
const deny=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish BO access denied",category:"forbidden",httpStatus:403});
const absent=()=>new DomainError({code:ErrorCode.NotFound,message:"Wish record unavailable in selected Center",category:"not_found",httpStatus:404});
const invalid=()=>new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Wish BO scope",category:"validation",httpStatus:400});
type Event={eventId:string;personId:string;centerId:string;selfId:string;actorUserId:string;sourceType:string;sourceId:string;createdAt:string;count:number;unitCost:number;spent:number;balanceBefore:number;balanceAfter:number;policyRevisionId:string;bannerRevisionId:string;familyId:string;refundEventId:string|null;reversedAt:string|null;reversedBy:string|null;reversalReason:string|null;reversalDelta:number|null};
function id<K extends string>(v:string){try{return parseCanonicalId<K>(v)}catch{throw invalid()}}
export class NativeWishBoEventAdmissionCandidate {
 constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,private readonly reverse:Pick<NativeWishReversalRepositoryCandidate,"reverse">){}
 private async admit(c:RequestContext,p:AccessPrincipal,center:string,mutate=false){
  if((c.environment!=="development"&&c.environment!=="staging")||c.actor?.actorType!=="user"||c.actor.actorId!==p.userId||c.actor.support||p.externalProvider==="support"||p.externalProvider==="staff_pin")throw deny();
  const centerId=id<"center">(center);
  await this.access.authorizeSurface(p,"BO",{centerId});
  await this.access.authorize(p,"pinoria.wish_event.view",{centerId});
  if(mutate)await this.access.authorize(p,"pinoria.wish_event.invalidate",{centerId});
  return centerId;
 }
 private async read(c:RequestContext,centerId:string,eventId:string){
  const row=await this.db.prepare(`SELECT e.id eventId,e.person_id personId,e.center_id centerId,s.self_id selfId,e.actor_ref actorUserId,x.source_type sourceType,x.source_id sourceId,s.created_at createdAt,s.draw_count count,s.unit_cost unitCost,-e.delta spent,s.balance_before balanceBefore,s.balance_after balanceAfter,s.policy_revision_id policyRevisionId,s.banner_revision_id bannerRevisionId,s.family_id familyId,rc.refund_id refundEventId,r.created_at reversedAt,r.actor_id reversedBy,r.reason reversalReason,f.delta reversalDelta
   FROM candidate_person_pls_events e JOIN candidate_person_wish_native_commits dc ON dc.event_id=e.id AND dc.environment=?
   JOIN candidate_person_wish_native_requests q ON q.event_id=e.id
   JOIN candidate_person_wish_native_settlements s ON s.event_id=e.id
   JOIN candidate_person_wish_draw_presence x ON x.event_id=e.id
   JOIN centers ce ON ce.id=e.center_id AND ce.status='active'
   JOIN pinoria_selfs ps ON ps.id=s.self_id AND ps.person_id=e.person_id
   LEFT JOIN candidate_person_wish_native_reversal_commits rc ON rc.draw_id=e.id
   LEFT JOIN candidate_person_wish_native_reversals r ON r.draw_id=rc.draw_id AND r.refund_id=rc.refund_id
   LEFT JOIN candidate_person_pls_events f ON f.id=rc.refund_id AND f.source_kind='WISH_REFUND' AND f.reversal_of=e.id AND f.source_id=e.id AND f.person_id=e.person_id AND f.center_id=e.center_id AND f.actor_ref=r.actor_id AND f.occurred_at=r.created_at AND rc.environment=dc.environment
   WHERE e.id=? AND e.center_id=? AND e.source_kind='WISH_DRAW' AND e.source_id=e.id AND e.reversal_of IS NULL
   AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_debits l WHERE l.id=e.id)
   AND ((x.source_type='STUDENT_VISIT' AND EXISTS(
    SELECT 1 FROM student_visits v JOIN student_profile_identity_view st ON st.id=v.student_profile_id AND st.person_id=e.person_id AND st.status='ACTIVE'
    JOIN student_center_affiliations a ON a.student_profile_id=st.id AND a.center_id=e.center_id
    WHERE v.id=x.source_id AND v.center_id=e.center_id AND (SELECT count(*) FROM student_profile_identity_view WHERE id=st.id)=1))
   OR (x.source_type='TIMEKEEPING_SESSION' AND EXISTS(
    SELECT 1 FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id AND l.person_id=e.person_id
    JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active' WHERE t.id=x.source_id AND t.center_id=e.center_id)))`).bind(c.environment,eventId,centerId).first<Event>();
  if(!row)throw absent();
  const outcomes=(await this.db.prepare("SELECT ordinal,item_id,item_revision,rarity,duplicate,grant_event_id,before4,before5,before_featured,after4,after5,after_featured FROM candidate_person_wish_native_outcomes WHERE event_id=? ORDER BY ordinal").bind(eventId).all<WishOutcomeRow>()).results;
  if(!Number.isSafeInteger(row.count)||row.count<1||row.count>10||!Number.isSafeInteger(row.unitCost)||row.unitCost<1||!Number.isSafeInteger(row.balanceBefore)||!Number.isSafeInteger(row.balanceAfter)||row.spent!==row.unitCost*row.count||row.balanceBefore-row.balanceAfter!==row.spent||outcomes.length!==row.count||outcomes.some((o,i)=>o.ordinal!==i+1||![3,4,5].includes(o.rarity)||(o.duplicate===0?o.grant_event_id===null:o.duplicate!==1||o.grant_event_id!==null))||(row.refundEventId!==null&&(row.reversalDelta!==row.spent||!row.reversedBy||!row.reversedAt||!row.reversalReason)))throw Error("WISH_RECEIPT_CORRUPT");
  return {...row,status:row.refundEventId===null?"COMMITTED" as const:"INVALIDATED" as const,highestRarity:Math.max(...outcomes.map(o=>o.rarity)),outcomes};
 }
 async detail(c:RequestContext,p:AccessPrincipal,center:string,event:string){
  const centerId=await this.admit(c,p,center);
  return this.read(c,centerId,id<"person_pls_event">(event));
 }
 async invalidate(c:RequestContext,p:AccessPrincipal,key:{centerId:string;eventId:string;reason:string;requestKeyHash:string}){
  const centerId=await this.admit(c,p,key.centerId,true),eventId=id<"person_pls_event">(key.eventId);
  if(!/^[0-9a-f]{64}$/.test(key.requestKeyHash)||typeof key.reason!=="string"||!key.reason.trim()||key.reason.trim().length>1000)throw invalid();
  const current=await this.read(c,centerId,eventId),reason=key.reason.trim();
  const receipt=await this.reverse.reverse(c,{...key,centerId,eventId,personId:current.personId,reason}).catch((error:unknown)=>{if(wishReversalConflict(error))throw new DomainError({code:ErrorCode.Conflict,message:"Wish Event changed or has dependent activity",category:"conflict",httpStatus:409});throw error});
  const readback=await this.detail(c,p,centerId,eventId);
  if(readback.status!=="INVALIDATED"||readback.refundEventId!==receipt.refundEventId||readback.reversedBy!==p.userId||readback.reversalReason!==reason||receipt.eventId!==eventId||receipt.refund!==readback.spent)throw Error("WISH_REVERSE_READBACK_MISMATCH");
  return {receipt,readback};
 }
}
