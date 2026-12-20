// PAP-2806 / PAP-2942 · Center-bound independent Sale Bill read proof.
// Reusable by the new issued-only BO projection and exact Bill GET.
// Never derive financial ownership from mutable Student affiliations.
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

export const independentSaleBillCenterSql = `
 SELECT MIN(s.center_id) AS center_id
 FROM bills b
 JOIN bill_items i ON i.bill_id=b.id
 LEFT JOIN subscriptions s ON s.id=i.subscription_id
 WHERE b.id=?
   AND NOT EXISTS(SELECT 1 FROM bill_drafts d WHERE d.issued_bill_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM specialty_bill_items x WHERE x.bill_id=b.id)
   AND NOT EXISTS(SELECT 1 FROM open_studio_walkin_bill_items w WHERE w.bill_id=b.id)
 GROUP BY b.id
 HAVING COUNT(*)>0
  AND COUNT(s.center_id)=COUNT(*)
  AND COUNT(DISTINCT s.center_id)=1
  AND SUM(CASE WHEN s.student_profile_id=i.student_profile_id
      AND s.product_plan_id=i.product_plan_id
      AND s.commercial_reference='bill:'||b.id THEN 0 ELSE 1 END)=0
`;

export async function independentSaleBillCenter(
 db:D1Database,billId:CanonicalId<"bill">,
):Promise<CanonicalId<"center">|null>{
 parseCanonicalId<"bill">(billId);
 const result=await db.prepare(independentSaleBillCenterSql).bind(billId).first<{center_id:string}>();
 return result?parseCanonicalId<"center">(result.center_id):null;
}
