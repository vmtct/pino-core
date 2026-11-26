/** PAP-2364 — read-only relations by stable Product Plan identity. */
import type {ProductPlanId} from "../domain/billing";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId} from "../../../platform/ids/canonical-id";

interface PageInput {after:string|null;limit:number}
interface SubscriptionRow {
  id:string;student_profile_id:string;student_name:string|null;center_id:string|null;center_name:string|null;
  lifecycle:string;contractual_starts_on:string|null;contractual_ends_on:string|null;
  created_at:string;updated_at:string;created_actor:string|null;
}
interface HistoryRow {id:string;occurred_at:string;actor_id:string|null;action:string;payload_json:string}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Product Plan relation page",category:"validation",httpStatus:400});}
export function productPlanRelatedPage(query:URLSearchParams):PageInput{
  for(const k of query.keys())if(!["after","limit"].includes(k)||query.getAll(k).length!==1)invalid();
  const after=query.get("after"),raw=query.get("limit")??"25";
  if(after!==null&&!isCanonicalId(after))invalid();
  if(!/^[1-9][0-9]?$|^100$/.test(raw))invalid();
  return {after,limit:Number(raw)};
}
function values(value:unknown){
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const v=value as Record<string,unknown>;
  const out:Record<string,string|number|boolean>={};
  for(const k of ["displayName","cadence","termWeeks","listPriceMinor","enabled","badge","version"]){
    const x=v[k];
    if(typeof x==="string"||typeof x==="number"||typeof x==="boolean")out[k]=x;
  }
  return Object.keys(out).length?out:null;
}
function historyValues(json:string){
  let raw:unknown;
  try{raw=JSON.parse(json);}catch{return {previous:null,next:null};}
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return {previous:null,next:null};
  const v=raw as Record<string,unknown>;
  return {previous:values(v.previous),next:values(v.next??v)};
}
export class ProductPlanRelatedRead {
  constructor(private readonly db:D1Database){}
  private async exists(id:ProductPlanId){
    return Boolean(await this.db.prepare("SELECT 1 AS present FROM product_plans WHERE id=?").bind(id).first());
  }
  async subscriptions(id:ProductPlanId,page:PageInput){
    if(!await this.exists(id))return null;
    if(page.after!==null&&!await this.db.prepare("SELECT 1 AS present FROM subscriptions WHERE product_plan_id=? AND id=?").bind(id,page.after).first())invalid();
    const rows=(await this.db.prepare(
      "SELECT s.id,s.student_profile_id,sp.display_name AS student_name,s.center_id,c.display_name AS center_name,s.lifecycle,s.contractual_starts_on,s.contractual_ends_on,s.created_at,s.updated_at,"+
      "(SELECT CASE WHEN COUNT(*)=1 THEN MIN(a.actor_id) ELSE NULL END FROM audit_events a WHERE a.subject_type='subscription' AND a.subject_id=s.id AND a.action='membership.subscription_created' AND a.outcome='succeeded' AND a.actor_type='user' AND a.occurred_at=s.created_at) AS created_actor "+
      "FROM subscriptions s LEFT JOIN student_profile_identity_view sp ON sp.id=s.student_profile_id LEFT JOIN centers c ON c.id=s.center_id "+
      "WHERE s.product_plan_id=? AND (? IS NULL OR s.id>?) ORDER BY s.id LIMIT ?")
      .bind(id,page.after,page.after,page.limit+1).all<SubscriptionRow>()).results;
    const selected=rows.slice(0,page.limit);
    return {items:selected.map(r=>({id:r.id,studentProfileId:r.student_profile_id,studentDisplayName:r.student_name,centerId:r.center_id,centerDisplayName:r.center_name,
      lifecycle:r.lifecycle,contractualStartsOn:r.contractual_starts_on,contractualEndsOn:r.contractual_ends_on,
      createdAt:r.created_at,updatedAt:r.updated_at,createdByUserId:r.created_actor,updatedByUserId:null})),
      nextAfter:rows.length>page.limit?selected.at(-1)?.id??null:null};
  }
  async history(id:ProductPlanId,page:PageInput){
    if(!await this.exists(id))return null;
    if(page.after!==null&&!await this.db.prepare("SELECT 1 AS present FROM audit_events WHERE subject_type='product_plan' AND subject_id=? AND action='billing.product_plan_updated' AND outcome='succeeded' AND id=?").bind(id,page.after).first())invalid();
    const rows=(await this.db.prepare("SELECT id,occurred_at,actor_id,action,payload_json FROM audit_events WHERE subject_type='product_plan' AND subject_id=? AND action='billing.product_plan_updated' AND outcome='succeeded' AND (? IS NULL OR id<?) ORDER BY id DESC LIMIT ?")
      .bind(id,page.after,page.after,page.limit+1).all<HistoryRow>()).results;
    const selected=rows.slice(0,page.limit);
    return {items:selected.map(r=>({id:r.id,occurredAt:r.occurred_at,actorId:r.actor_id,action:r.action,...historyValues(r.payload_json)})),
      nextAfter:rows.length>page.limit?selected.at(-1)?.id??null:null};
  }
}
