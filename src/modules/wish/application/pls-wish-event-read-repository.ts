// PAP-2029 / PNR-WISH. Internal committed-ledger read model, not authorization.
import type { PlsWishRarity } from "../domain/pls-wish-plan";
export interface WishOutcomeRow {
  ordinal:number;item_id:string;item_revision:number;rarity:PlsWishRarity;duplicate:0|1;grant_event_id:string|null;
  before4:number;before5:number;before_featured:0|1;after4:number;after5:number;after_featured:0|1;
}
export interface WishEventSummary {
  eventId:string;learnerId:string;selfId:string;centerId:string;actorUserId:string;visitId:string;
  createdAt:string;count:number;unitCost:number;spent:number;balanceBefore:number;balanceAfter:number;
  policyRevisionId:string;bannerRevisionId:string;familyId:string;highestRarity:PlsWishRarity;
  status:"COMMITTED"|"INVALIDATED";reversedAt:string|null;reversedBy:string|null;reversalReason:string|null;
}
interface EventRow {
  debit_id:string;student_profile_id:string;self_id:string;center_id:string;actor_user_id:string;visit_id:string;created_at:string;
  draw_count:number;unit_cost:number;balance_before:number;balance_after:number;policy_revision_id:string;banner_revision_id:string;
  family_id:string;highest_rarity:PlsWishRarity;reversed_at:string|null;reversed_by:string|null;reversal_reason:string|null;
}
function check(ok:boolean,message:string):asserts ok{if(!ok)throw new Error(message);}
const sql=`SELECT s.*,d.actor_user_id,d.draw_count,d.unit_cost,
 (SELECT max(o.rarity) FROM pinoria_pls_wish_outcomes o WHERE o.debit_id=s.debit_id) highest_rarity,
 r.created_at reversed_at,r.actor_user_id reversed_by,r.reason reversal_reason
 FROM pinoria_pls_wish_settlements s JOIN pinoria_wish_pls_debits d ON d.id=s.debit_id
 JOIN pinoria_pls_wish_settlement_commits done ON done.debit_id=s.debit_id
 LEFT JOIN pinoria_pls_wish_reversal_commits rc ON rc.debit_id=s.debit_id
 LEFT JOIN pinoria_pls_wish_reversals r ON r.debit_id=rc.debit_id`;
function project(r:EventRow):WishEventSummary{
 check([3,4,5].includes(r.highest_rarity)&&Number.isSafeInteger(r.draw_count)&&r.draw_count>=1&&r.draw_count<=10&&Number.isSafeInteger(r.unit_cost)&&r.unit_cost>0&&r.balance_before-r.balance_after===r.unit_cost*r.draw_count,"WISH_RECEIPT_CORRUPT");
 return {eventId:r.debit_id,learnerId:r.student_profile_id,selfId:r.self_id,centerId:r.center_id,actorUserId:r.actor_user_id,visitId:r.visit_id,
 createdAt:r.created_at,count:r.draw_count,unitCost:r.unit_cost,spent:r.unit_cost*r.draw_count,balanceBefore:r.balance_before,balanceAfter:r.balance_after,
 policyRevisionId:r.policy_revision_id,bannerRevisionId:r.banner_revision_id,familyId:r.family_id,highestRarity:r.highest_rarity,
 status:r.reversed_at===null?"COMMITTED":"INVALIDATED",reversedAt:r.reversed_at,reversedBy:r.reversed_by,reversalReason:r.reversal_reason};
}
export async function readWishOutcomes(db:D1Database,eventId:string,count:number):Promise<WishOutcomeRow[]>{
 const rows=(await db.prepare("SELECT ordinal,item_id,item_revision,rarity,duplicate,grant_event_id,before4,before5,before_featured,after4,after5,after_featured FROM pinoria_pls_wish_outcomes WHERE debit_id=? ORDER BY ordinal").bind(eventId).all<WishOutcomeRow>()).results;
 check(rows.length===count&&rows.every((o,i)=>o.ordinal===i+1&&[3,4,5].includes(o.rarity)&&(o.duplicate===0?o.grant_event_id!==null:o.duplicate===1&&o.grant_event_id===null)),"WISH_RECEIPT_CORRUPT");
 return rows;
}
export interface WishEventDisplayLabels {
 learnerName:string|null;learnerGender:"MALE"|"FEMALE"|null;centerName:string|null;
 actorName:string|null;reversedByName:string|null;policyName:string|null;bannerName:string|null;
}
type LabelRow=WishEventDisplayLabels&{eventId:string};
const labelSql=`SELECT s.debit_id eventId,st.display_name learnerName,st.gender learnerGender,c.display_name centerName,
 w.display_label actorName,rw.display_label reversedByName,p.name policyName,b.name bannerName
 FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_settlement_commits done ON done.debit_id=s.debit_id
 JOIN pinoria_wish_pls_debits d ON d.id=s.debit_id
 JOIN student_profile_identity_view st ON st.id=s.student_profile_id JOIN centers c ON c.id=s.center_id
 JOIN pinoria_pls_wish_policy_revisions p ON p.id=s.policy_revision_id
 JOIN pinoria_pls_wish_banner_revisions b ON b.id=s.banner_revision_id
 LEFT JOIN access_users u ON u.id=d.actor_user_id LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
 LEFT JOIN pinoria_pls_wish_reversal_commits rc ON rc.debit_id=s.debit_id
 LEFT JOIN pinoria_pls_wish_reversals r ON r.debit_id=rc.debit_id
 LEFT JOIN access_users ru ON ru.id=r.actor_user_id LEFT JOIN workforce_staff_members rw ON rw.id=ru.staff_member_id
 WHERE s.center_id=? AND s.debit_id IN (SELECT value FROM json_each(?))`;
export class PlsWishEventReadRepository {
 constructor(private readonly db:D1Database){}
 // Caller must independently authorize historical event Center for every read.
 async list(centerId:string,options:{learnerId?:string;limit:number;before?:{createdAt:string;eventId:string};currentAffiliationOnly?:boolean}):Promise<WishEventSummary[]>{
  check(centerId.length>0&&Number.isSafeInteger(options.limit)&&options.limit>=1&&options.limit<=100,"WISH_INVALID_LIST");
  const learner=options.learnerId??null,before=options.before??null;
  const rows=(await this.db.prepare(sql+` WHERE s.center_id=? AND (? IS NULL OR s.student_profile_id=?)
   AND (?=0 OR EXISTS(SELECT 1 FROM student_profile_identity_view st JOIN student_center_affiliations a ON a.student_profile_id=st.id AND a.center_id=s.center_id JOIN centers ce ON ce.id=a.center_id AND ce.status='active' WHERE st.id=s.student_profile_id AND st.status='ACTIVE'))
   AND (? IS NULL OR s.created_at<? OR (s.created_at=? AND s.debit_id<?))
   ORDER BY s.created_at DESC,s.debit_id DESC LIMIT ?`).bind(centerId,learner,learner,options.currentAffiliationOnly?1:0,before?.createdAt??null,before?.createdAt??null,before?.createdAt??null,before?.eventId??null,options.limit).all<EventRow>()).results;
  return rows.map(project);
 }
 // Aggregate-only Reception read. Caller must authorize TOS Center and derive windows from own canonical shift.
 async countReceptionSupported(centerId:string,windows:readonly {startsAt:string;endsAt:string}[]):Promise<number|null>{
  if(!windows.length)return null;
  check(centerId.length>0&&windows.length<=100,"WISH_INVALID_SHIFT_SCOPE");
  const instant=(value:string)=>Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
  check(windows.every(w=>instant(w.startsAt)&&instant(w.endsAt)&&w.startsAt<w.endsAt),"WISH_INVALID_SHIFT_SCOPE");
  const row=await this.db.prepare("SELECT COUNT(*) total FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_settlement_commits done ON done.debit_id=s.debit_id JOIN student_profile_identity_view st ON st.id=s.student_profile_id AND st.status='ACTIVE' JOIN centers c ON c.id=s.center_id AND c.status='active' WHERE s.center_id=? AND EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=s.student_profile_id AND a.center_id=s.center_id) AND NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_reversal_commits r WHERE r.debit_id=s.debit_id) AND EXISTS(SELECT 1 FROM json_each(?) w WHERE s.created_at>=json_extract(w.value,'$.startsAt') AND s.created_at<json_extract(w.value,'$.endsAt'))").bind(centerId,JSON.stringify(windows)).first<{total:number}>();
  check(row!==null&&Number.isSafeInteger(row.total)&&row.total>=0,"WISH_COUNT_UNAVAILABLE");
  return row.total;
 }
 async detail(centerId:string,eventId:string){
  const row=await this.db.prepare(sql+" WHERE s.center_id=? AND s.debit_id=?").bind(centerId,eventId).first<EventRow>();
  if(!row)return null;
  const event=project(row),outcomes=await readWishOutcomes(this.db,eventId,event.count);
  return {...event,outcomes};
 }
 // Labels are current canonical learner/Center/staff names, not invented historical snapshots.
 // Policy/Banner and outcome Item names are exact immutable revisions.
 private async labels(centerId:string,events:readonly WishEventSummary[]){
  if(!events.length)return new Map<string,LabelRow>();
  const rows=(await this.db.prepare(labelSql).bind(centerId,JSON.stringify(events.map(e=>e.eventId))).all<LabelRow>()).results;
  check(rows.length===events.length,"WISH_DISPLAY_PROJECTION_MISSING");
  return new Map(rows.map(r=>[r.eventId,r]));
 }
 async displayList(centerId:string,options:Parameters<PlsWishEventReadRepository["list"]>[1]){
  const events=await this.list(centerId,options),labels=await this.labels(centerId,events);
  return events.map(e=>{const label=labels.get(e.eventId);check(label!==undefined,"WISH_DISPLAY_PROJECTION_MISSING");return {...e,...label};});
 }
 async displayDetail(centerId:string,eventId:string){
  const event=await this.detail(centerId,eventId);if(!event)return null;
  const label=(await this.labels(centerId,[event])).get(eventId);check(label!==undefined,"WISH_DISPLAY_PROJECTION_MISSING");
  const rows=(await this.db.prepare(`SELECT o.ordinal,CASE WHEN json_type(v.snapshot_json,'$.displayName')='text' THEN json_extract(v.snapshot_json,'$.displayName') END itemName
   FROM pinoria_pls_wish_outcomes o JOIN pinoria_item_revisions v ON v.item_id=o.item_id AND v.revision=o.item_revision
   WHERE o.debit_id=? ORDER BY o.ordinal`).bind(eventId).all<{ordinal:number;itemName:string|null}>()).results;
  check(rows.length===event.count&&rows.every((r,i)=>r.ordinal===i+1),"WISH_DISPLAY_PROJECTION_MISSING");
  return {...event,...label,outcomes:event.outcomes.map((o,i)=>({...o,itemName:rows[i]!.itemName,provenance:o.duplicate===1?null:"WISH_DRAW" as const}))};
 }

}
