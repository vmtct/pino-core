// PAP-2942 — exact reverse BillItem relation; never guess from commercial_reference.
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {independentSaleBillCenterSql} from "./independent-sale-bill-center";
interface RelationRow{subscription_id:string;item_id:string|null;bill_id:string|null;quantity:number|null;
 unit_price_minor:number|null;discount_amount_minor:number|null;description_snapshot:string|null;proven:number}
const proof=independentSaleBillCenterSql.replace("WHERE b.id=?","WHERE b.id=i.bill_id");
export async function subscriptionBillRelation(db:D1Database,centerId:CanonicalId<"center">,subscriptionId:CanonicalId<"subscription">){
 parseCanonicalId<"center">(centerId);parseCanonicalId<"subscription">(subscriptionId);
 const rows=(await db.prepare(`
 SELECT s.id subscription_id,i.id item_id,i.bill_id,i.quantity,i.unit_price_minor,i.discount_amount_minor,i.description_snapshot,
 CASE WHEN i.id IS NULL THEN 1
 WHEN i.student_profile_id=s.student_profile_id AND i.product_plan_id=s.product_plan_id
 AND EXISTS(SELECT 1 FROM bills b WHERE b.id=i.bill_id)
 AND (EXISTS(SELECT 1 FROM bill_drafts d WHERE d.issued_bill_id=i.bill_id AND d.status='ISSUED' AND d.center_id=s.center_id)
 OR (${proof})=s.center_id)
 AND NOT EXISTS(SELECT 1 FROM specialty_bill_items x WHERE x.bill_id=i.bill_id)
 AND NOT EXISTS(SELECT 1 FROM open_studio_walkin_bill_items w WHERE w.bill_id=i.bill_id)
 THEN 1 ELSE 0 END proven
 FROM subscriptions s LEFT JOIN bill_items i ON i.subscription_id=s.id
 WHERE s.id=? AND s.center_id=? ORDER BY i.id LIMIT 101
 `).bind(subscriptionId,centerId).all<RelationRow>()).results;
 if(!rows.length)throw new DomainError({code:ErrorCode.NotFound,message:"Subscription not found in authorized Center",category:"not_found",httpStatus:404});
 if(rows.length>100||rows.some(r=>!r.proven))throw new DomainError({code:ErrorCode.BillingFinancialConflict,message:"Subscription Bill relation is inconsistent",category:"conflict",httpStatus:409});
 const items=rows.filter(r=>r.item_id!==null).map(r=>{
  if(!r.bill_id||!Number.isSafeInteger(r.quantity)||!Number.isSafeInteger(r.unit_price_minor)||!Number.isSafeInteger(r.discount_amount_minor)||
   r.quantity!<1||r.unit_price_minor!<0||r.discount_amount_minor!<0||!Number.isSafeInteger(r.quantity!*r.unit_price_minor!)||r.discount_amount_minor!>r.quantity!*r.unit_price_minor!)throw new DomainError({code:ErrorCode.BillingFinancialConflict,message:"Subscription Bill item amount inconsistent",category:"conflict",httpStatus:409});
  return {itemId:parseCanonicalId<"bill_item">(r.item_id!),billId:parseCanonicalId<"bill">(r.bill_id),
   subscriptionId,quantity:r.quantity!,unitPriceMinor:r.unit_price_minor!,discountAmountMinor:r.discount_amount_minor!,
   netItemAmountMinor:r.quantity!*r.unit_price_minor!-r.discount_amount_minor!,descriptionSnapshot:r.description_snapshot};
 });
 return {scopeCenterId:centerId,subscriptionId,items};
}
