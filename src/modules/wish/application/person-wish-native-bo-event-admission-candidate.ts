// PAP-2029: Person Wish BO event admission, local candidate; no route or new grant.
import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {wishReversalConflict} from "./pls-wish-bo-event-admission";
import type {PlsWishPublishedItemRead} from "./pls-wish-published-item-read";
import type {NativeWishReversalRepositoryCandidate} from "./person-wish-native-reversal-repository-candidate";
import type {WishOutcomeRow} from "./pls-wish-event-read-repository";
const deny=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish BO access denied",category:"forbidden",httpStatus:403});
const absent=()=>new DomainError({code:ErrorCode.NotFound,message:"Wish record unavailable in selected Center",category:"not_found",httpStatus:404});
const invalid=()=>new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Wish BO scope",category:"validation",httpStatus:400});
type Event={eventId:string;personId:string;centerId:string;selfId:string;actorUserId:string;sourceType:string;sourceId:string;createdAt:string;count:number;unitCost:number;spent:number;balanceBefore:number;balanceAfter:number;policyRevisionId:string;bannerRevisionId:string;familyId:string;refundEventId:string|null;reversedAt:string|null;reversedBy:string|null;reversalReason:string|null;reversalDelta:number|null;personName:string;personGender:"MALE"|"FEMALE"|null;centerName:string;actorName:string|null;reversedByName:string|null;policyName:string;bannerName:string};
type DisplayOutcome=WishOutcomeRow&{itemName:string|null};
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
 private async readRows(c:RequestContext,centerId:string,options:{eventId?:string;personId?:string;before?:{createdAt:string;eventId:string};limit:number}){
  const {eventId=null,personId=null,before,limit}=options;
  const rows=(await this.db.prepare(`SELECT e.id eventId,e.person_id personId,e.center_id centerId,s.self_id selfId,e.actor_ref actorUserId,x.source_type sourceType,x.source_id sourceId,s.created_at createdAt,s.draw_count count,s.unit_cost unitCost,-e.delta spent,s.balance_before balanceBefore,s.balance_after balanceAfter,s.policy_revision_id policyRevisionId,s.banner_revision_id bannerRevisionId,s.family_id familyId,rc.refund_id refundEventId,r.created_at reversedAt,r.actor_id reversedBy,r.reason reversalReason,f.delta reversalDelta,person.full_name personName,person.gender personGender,ce.display_name centerName,aw.display_label actorName,rw.display_label reversedByName,pr.name policyName,br.name bannerName
   FROM candidate_person_pls_events e JOIN candidate_person_wish_native_commits dc ON dc.event_id=e.id AND dc.environment=?
   JOIN candidate_person_wish_native_requests q ON q.event_id=e.id
   JOIN candidate_person_wish_native_settlements s ON s.event_id=e.id
   JOIN candidate_person_wish_draw_presence x ON x.event_id=e.id
   JOIN centers ce ON ce.id=e.center_id AND ce.status='active'
   JOIN pinoria_selfs ps ON ps.id=s.self_id AND ps.person_id=e.person_id
   JOIN persons person ON person.id=e.person_id
   JOIN pinoria_pls_wish_policy_revisions pr ON pr.id=s.policy_revision_id
   JOIN pinoria_pls_wish_banner_revisions br ON br.id=s.banner_revision_id
   LEFT JOIN access_users au ON au.id=e.actor_ref
   LEFT JOIN workforce_staff_members aw ON aw.id=au.staff_member_id
   LEFT JOIN candidate_person_wish_native_reversal_commits rc ON rc.draw_id=e.id
   LEFT JOIN candidate_person_wish_native_reversals r ON r.draw_id=rc.draw_id AND r.refund_id=rc.refund_id
   LEFT JOIN access_users ru ON ru.id=r.actor_id
   LEFT JOIN workforce_staff_members rw ON rw.id=ru.staff_member_id
   LEFT JOIN candidate_person_pls_events f ON f.id=rc.refund_id AND f.source_kind='WISH_REFUND' AND f.reversal_of=e.id AND f.source_id=e.id AND f.person_id=e.person_id AND f.center_id=e.center_id AND f.actor_ref=r.actor_id AND f.occurred_at=r.created_at AND rc.environment=dc.environment
   WHERE (? IS NULL OR e.id=?) AND e.center_id=? AND (? IS NULL OR e.person_id=?) AND (? IS NULL OR s.created_at<? OR (s.created_at=? AND e.id<?)) AND e.source_kind='WISH_DRAW' AND e.source_id=e.id AND e.reversal_of IS NULL
   AND NOT EXISTS(SELECT 1 FROM pinoria_wish_pls_debits l WHERE l.id=e.id)
   AND ((x.source_type='STUDENT_VISIT' AND EXISTS(
    SELECT 1 FROM student_visits v JOIN student_profile_identity_view st ON st.id=v.student_profile_id AND st.person_id=e.person_id AND st.status='ACTIVE'
    JOIN student_center_affiliations a ON a.student_profile_id=st.id AND a.center_id=e.center_id
    WHERE v.id=x.source_id AND v.center_id=e.center_id AND (SELECT count(*) FROM student_profile_identity_view WHERE id=st.id)=1))
   OR (x.source_type='TIMEKEEPING_SESSION' AND EXISTS(
    SELECT 1 FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id AND l.person_id=e.person_id
    JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active' WHERE t.id=x.source_id AND t.center_id=e.center_id)))
   ORDER BY s.created_at DESC,e.id DESC LIMIT ?`).bind(c.environment,eventId,eventId,centerId,personId,personId,before?.createdAt??null,before?.createdAt??null,before?.createdAt??null,before?.eventId??null,limit).all<Event>()).results;
  if(!rows.length)return [];
  if(new Set(rows.map(row=>row.eventId)).size!==rows.length)throw Error("WISH_RECEIPT_CORRUPT");
  const all=(await this.db.prepare("SELECT o.event_id,o.ordinal,o.item_id,o.item_revision,o.rarity,o.duplicate,o.grant_event_id,o.before4,o.before5,o.before_featured,o.after4,o.after5,o.after_featured,CASE WHEN json_type(v.snapshot_json,'$.displayName')='text' THEN json_extract(v.snapshot_json,'$.displayName') END itemName FROM candidate_person_wish_native_outcomes o JOIN pinoria_item_revisions v ON v.item_id=o.item_id AND v.revision=o.item_revision AND v.action='PUBLISHED' WHERE o.event_id IN (SELECT value FROM json_each(?)) ORDER BY o.event_id,o.ordinal").bind(JSON.stringify(rows.map(row=>row.eventId))).all<DisplayOutcome&{event_id:string}>()).results;
  const grouped=new Map<string,DisplayOutcome[]>();
  for(const {event_id,...outcome} of all){const group=grouped.get(event_id)??[];group.push(outcome);grouped.set(event_id,group)}
  return rows.map(row=>this.project(row,grouped.get(row.eventId)??[]));
 }
 private project(row:Event,outcomes:DisplayOutcome[]){
  if(!Number.isSafeInteger(row.count)||row.count<1||row.count>10||!Number.isSafeInteger(row.unitCost)||row.unitCost<1||!Number.isSafeInteger(row.balanceBefore)||!Number.isSafeInteger(row.balanceAfter)||row.spent!==row.unitCost*row.count||row.balanceBefore-row.balanceAfter!==row.spent||outcomes.length!==row.count||outcomes.some((o,i)=>o.ordinal!==i+1||![3,4,5].includes(o.rarity)||(o.duplicate===0?o.grant_event_id===null:o.duplicate!==1||o.grant_event_id!==null))||(row.refundEventId!==null&&(row.reversalDelta!==row.spent||!row.reversedBy||!row.reversedAt||!row.reversalReason)))throw Error("WISH_RECEIPT_CORRUPT");
  return {...row,status:row.refundEventId===null?"COMMITTED" as const:"INVALIDATED" as const,highestRarity:Math.max(...outcomes.map(o=>o.rarity)),outcomes:outcomes.map(o=>({...o,provenance:o.duplicate===1?null:"WISH_DRAW" as const}))};
 }
 private async read(c:RequestContext,centerId:string,eventId:string){
  const rows=await this.readRows(c,centerId,{eventId,limit:2});
  if(!rows.length)throw absent();
  if(rows.length!==1)throw Error("WISH_RECEIPT_CORRUPT");
  return rows[0]!;
 }
 async list(c:RequestContext,p:AccessPrincipal,center:string,options:{limit:number;personId?:string;before?:{createdAt:string;eventId:string}}){
  const centerId=await this.admit(c,p,center);
  if(!Number.isSafeInteger(options.limit)||options.limit<1||options.limit>100)throw invalid();
  const personId=options.personId===undefined?undefined:id<"person">(options.personId);
  const before=options.before;
  if(before){id<"person_pls_event">(before.eventId);if(!Number.isFinite(Date.parse(before.createdAt))||new Date(before.createdAt).toISOString()!==before.createdAt)throw invalid()}
  const rows=await this.readRows(c,centerId,{limit:options.limit,...(personId?{personId}:{}),...(before?{before}:{})});
  return rows.map(({outcomes,...summary})=>{void outcomes;return summary;});
 }
 async detail(c:RequestContext,p:AccessPrincipal,center:string,event:string){
  const centerId=await this.admit(c,p,center);
  return this.read(c,centerId,id<"person_pls_event">(event));
 }
 async rewardMedia(c:RequestContext,p:AccessPrincipal,center:string,event:string,ordinal:number,reader:Pick<PlsWishPublishedItemRead,"preview">){
  if(!Number.isSafeInteger(ordinal)||ordinal<1||ordinal>10)throw invalid();
  const detail=await this.detail(c,p,center,event),outcome=detail.outcomes.find(o=>o.ordinal===ordinal);
  if(!outcome)throw absent();
  const media=await reader.preview(outcome.item_id,outcome.item_revision);
  if(media.itemId!==outcome.item_id||media.revision!==outcome.item_revision||media.rarity!==outcome.rarity)throw absent();
  const fresh=await this.detail(c,p,center,event),again=fresh.outcomes.find(o=>o.ordinal===ordinal);
  if(fresh.personId!==detail.personId||fresh.sourceType!==detail.sourceType||fresh.sourceId!==detail.sourceId||!again||again.item_id!==outcome.item_id||again.item_revision!==outcome.item_revision||again.rarity!==outcome.rarity)throw absent();
  return media;
 }
 async invalidate(c:RequestContext,p:AccessPrincipal,key:{centerId:string;eventId:string;reason:string;requestKeyHash:string}){
  const centerId=await this.admit(c,p,key.centerId,true),eventId=id<"person_pls_event">(key.eventId);
  if(!/^[0-9a-f]{64}$/.test(key.requestKeyHash)||typeof key.reason!=="string"||!key.reason.trim()||key.reason.trim().length>1000)throw invalid();
  const current=await this.read(c,centerId,eventId),reason=key.reason.trim();
  const receipt=await this.reverse.reverse(c,{...key,centerId,eventId,personId:current.personId,reason},p.staffMemberId).catch((error:unknown)=>{if(wishReversalConflict(error))throw new DomainError({code:ErrorCode.Conflict,message:"Wish Event changed or has dependent activity",category:"conflict",httpStatus:409});throw error});
  await this.admit(c,p,centerId,true);
  const readback=await this.detail(c,p,centerId,eventId);
  if(readback.status!=="INVALIDATED"||readback.refundEventId!==receipt.refundEventId||readback.reversedBy!==p.userId||readback.reversalReason!==reason||receipt.eventId!==eventId||receipt.refund!==readback.spent)throw Error("WISH_REVERSE_READBACK_MISMATCH");
  return {receipt,readback};
 }
}
