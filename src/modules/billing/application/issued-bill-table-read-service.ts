// PAP-2806 / PAP-2942 — versioned issued-only BO projection. Existing Draft/HO contract is unchanged.
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {billTablePage,type BillTablePageInput} from "./bill-table-read-service";
import {independentSaleBillCenterSql} from "./independent-sale-bill-center";

export function issuedBillTablePage(path:string):BillTablePageInput{
 const input=billTablePage(path);
 if(input.after!==null&&!input.after.startsWith("ISSUED~"))invalid();
 return input;
}
function invalid():never{
 throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid issued Bill page",category:"validation",httpStatus:400});
}
function conflict():never{
 throw new DomainError({code:ErrorCode.BillingFinancialConflict,message:"Issued Bill projection inconsistent",category:"conflict",httpStatus:409});
}
interface IssuedRow{
 bill_id:string;draft_id:string|null;draft_version:number|null;draft_payer:string|null;
 payer_parent_user_id:string;created_at:string;updated_at:string;version:number;currency:string;voided_at:string|null;
 bill_discount_minor:number;gross:number;discount:number;line_count:number;student_count:number;
 students_json:string;names_json:string;collected:number;latest_payment:string|null;
 transaction_count:number;transaction_versions:number;transaction_updated_at:string|null;invalid_ledger:number;foreign_items:number;
}
type IdentityScope={parent:boolean;student:boolean};
const redacted={state:"REDACTED" as const,label:null};
const display=(value:string|null|undefined)=>typeof value==="string"&&value.trim()?{state:"AVAILABLE" as const,label:value}:redacted;

// Use the same exact-Bill ownership proof as detail; candidate selection uses the Center-indexed
// Subscription relation before the correlated proof. All finance, identity and pagination is one snapshot.
const saleProof=independentSaleBillCenterSql.replace("WHERE b.id=?","WHERE b.id=candidate.bill_id");
export class IssuedBillTableReadService{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async exact(centerId:CanonicalId<"center">,billId:CanonicalId<"bill">,identity:IdentityScope){
  parseCanonicalId<"bill">(billId);
  const result=await this.page(centerId,{limit:1,after:null},identity,billId);
  if(result.hasMore||result.items.some(i=>i.billId!==billId))conflict();
  return result.items[0]??null;
 }
 async page(centerId:CanonicalId<"center">,input:BillTablePageInput,identity:IdentityScope,exactBillId?:CanonicalId<"bill">){
  parseCanonicalId<"center">(centerId);
  if(!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>100)invalid();
  const cursor=input.after===null?null:issuedBillTablePage("billing?after="+encodeURIComponent(input.after)).after!.split("~");
  const rows=(await this.db.prepare(`
WITH args AS (SELECT ? center_id,? at,? parent_identity,? student_identity),
candidate AS MATERIALIZED (
 SELECT DISTINCT i.bill_id FROM subscriptions s JOIN bill_items i ON i.subscription_id=s.id
 WHERE s.center_id=(SELECT center_id FROM args)
),
eligible AS MATERIALIZED (
 SELECT d.issued_bill_id bill_id,d.id draft_id,d.version draft_version,d.payer_parent_user_id draft_payer
 FROM bill_drafts d WHERE d.center_id=(SELECT center_id FROM args) AND d.status='ISSUED'
 UNION ALL
 SELECT candidate.bill_id,NULL,NULL,NULL FROM candidate
 WHERE ( ${saleProof} )=(SELECT center_id FROM args)
),
page AS MATERIALIZED (
 SELECT b.*,e.draft_id,e.draft_version,e.draft_payer
 FROM eligible e JOIN bills b ON b.id=e.bill_id
 WHERE (? IS NULL OR b.id=?) AND (? IS NULL OR (b.created_at,b.id)<(?,?))
 ORDER BY b.created_at DESC,b.id DESC LIMIT ?
),
lines AS MATERIALIZED (
 SELECT i.* FROM page b JOIN bill_items i ON i.bill_id=b.id
),
students AS MATERIALIZED (
 SELECT bill_id,student_profile_id FROM (
  SELECT bill_id,student_profile_id,ROW_NUMBER() OVER(PARTITION BY bill_id ORDER BY student_profile_id) n
  FROM (SELECT DISTINCT bill_id,student_profile_id FROM lines)
 ) WHERE n<=100
),
identity_names AS MATERIALIZED (
 SELECT b.id bill_id,s.student_profile_id,
 CASE WHEN a.parent_identity=1 THEN MAX(p.display_name) ELSE NULL END payer_label,
 CASE WHEN a.student_identity=1 THEN MAX(st.display_name) ELSE NULL END student_label
 FROM page b JOIN students s ON s.bill_id=b.id CROSS JOIN args a
 JOIN centers c ON c.id=a.center_id AND c.status='active'
 JOIN parent_user_identity_view p ON p.id=b.payer_parent_user_id AND p.status='ACTIVE'
 JOIN student_profile_identity_view st ON st.id=s.student_profile_id AND st.status='ACTIVE'
 WHERE (a.parent_identity=1 OR a.student_identity=1)
 AND p.person_id IS NOT NULL AND st.person_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM guardian_relationships g WHERE g.student_id=s.student_profile_id
  AND g.parent_user_id=b.payer_parent_user_id AND g.status='ACTIVE' AND g.effective_from<=a.at
  AND (g.effective_until_exclusive IS NULL OR a.at<g.effective_until_exclusive))
 AND EXISTS (SELECT 1 FROM student_center_affiliations sc WHERE sc.student_profile_id=s.student_profile_id AND sc.center_id=a.center_id)
 AND (b.draft_id IS NULL OR EXISTS (SELECT 1 FROM bill_issue_authorizations ia
  WHERE ia.draft_id=b.draft_id AND ia.bill_id=b.id AND ia.center_id=a.center_id))
 GROUP BY b.id,s.student_profile_id HAVING COUNT(*)=1
),
totals AS (
 SELECT bill_id,COUNT(*) line_count,COUNT(DISTINCT student_profile_id) student_count,
 SUM(quantity*unit_price_minor) gross,SUM(discount_amount_minor) discount FROM lines GROUP BY bill_id
),
ledger AS (
 SELECT b.id bill_id,COUNT(*) transaction_count,SUM(t.version) transaction_versions,MAX(t.updated_at) transaction_updated_at,
 SUM(CASE WHEN t.status='CONFIRMED' AND t.voided_at IS NULL THEN
  CASE WHEN t.transaction_kind='PAYMENT' THEN t.amount_minor ELSE -t.amount_minor END ELSE 0 END) collected,
 MAX(CASE WHEN t.status='CONFIRMED' AND t.voided_at IS NULL AND t.transaction_kind='PAYMENT'
  THEN strftime('%Y-%m-%dT%H:%M:%fZ',t.occurred_at) END) latest_payment,
 SUM(CASE WHEN t.status NOT IN ('CONFIRMED','VOID') OR t.transaction_kind NOT IN ('PAYMENT','REFUND')
  OR (t.status='CONFIRMED' AND t.voided_at IS NOT NULL) OR t.amount_minor<=0
  OR (t.status='CONFIRMED' AND t.transaction_kind='PAYMENT' AND julianday(t.occurred_at) IS NULL)
  THEN 1 ELSE 0 END) invalid_ledger
 FROM page b JOIN payment_transactions t ON t.bill_id=b.id GROUP BY b.id
)
SELECT b.id bill_id,b.draft_id,b.draft_version,b.draft_payer,b.payer_parent_user_id,
 b.created_at,b.updated_at,b.version,b.currency,b.voided_at,b.bill_discount_minor,
 COALESCE(t.gross,0) gross,COALESCE(t.discount,0) discount,COALESCE(t.line_count,0) line_count,COALESCE(t.student_count,0) student_count,
 (SELECT json_group_array(student_profile_id) FROM (SELECT student_profile_id FROM students WHERE bill_id=b.id ORDER BY student_profile_id)) students_json,
 (SELECT json_group_array(json_object('studentProfileId',student_profile_id,'payerLabel',payer_label,'studentLabel',student_label)) FROM identity_names WHERE bill_id=b.id) names_json,
 COALESCE(l.collected,0) collected,l.latest_payment,COALESCE(l.transaction_count,0) transaction_count,
 COALESCE(l.transaction_versions,0) transaction_versions,l.transaction_updated_at,COALESCE(l.invalid_ledger,0) invalid_ledger,
 (EXISTS(SELECT 1 FROM specialty_bill_items s WHERE s.bill_id=b.id) OR EXISTS(SELECT 1 FROM open_studio_walkin_bill_items w WHERE w.bill_id=b.id)) foreign_items
FROM page b LEFT JOIN totals t ON t.bill_id=b.id LEFT JOIN ledger l ON l.bill_id=b.id
ORDER BY b.created_at DESC,b.id DESC
`).bind(centerId,this.clock().toISOString(),identity.parent?1:0,identity.student?1:0,
 exactBillId??null,exactBillId??null,cursor?.[1]??null,cursor?.[1]??null,cursor?.[2]??null,input.limit+1).all<IssuedRow>()).results;
  const items=rows.slice(0,input.limit).map(r=>{
   const net=r.gross-r.discount-r.bill_discount_minor;
   if(r.foreign_items||r.currency!=="VND"||!r.line_count||!r.version||
      (r.draft_id!==null&&(r.draft_payer!==r.payer_parent_user_id||!r.draft_version))||
      ![r.gross,r.discount,r.bill_discount_minor,net,r.collected].every(Number.isSafeInteger)||
      net<0||r.collected<0||r.collected>net||r.invalid_ledger||(r.voided_at&&r.collected!==0))conflict();
   const ids=JSON.parse(r.students_json) as string[];
   const names=JSON.parse(r.names_json) as {studentProfileId:string;payerLabel:string|null;studentLabel:string|null}[];
   const byStudent=new Map(names.map(n=>[n.studentProfileId,n]));
   const parentLabels=names.map(n=>n.payerLabel).filter((n):n is string=>typeof n==="string"&&!!n.trim());
   return {billId:r.bill_id,draftId:r.draft_id,centerId,billCode:null,billCodeState:"UNAVAILABLE" as const,
    creationSource:r.draft_id===null?"INDEPENDENT_SALE" as const:"BILL_DRAFT" as const,
    payerParentUserId:r.payer_parent_user_id,payerDisplay:display(parentLabels.length&&new Set(parentLabels).size===1?parentLabels[0]:null),
    students:ids.map(studentProfileId=>({studentProfileId,display:display(byStudent.get(studentProfileId)?.studentLabel)})),
    distinctStudentCount:r.student_count,studentsTruncated:r.student_count>ids.length,subscriptionLineCount:r.line_count,
    currency:"VND" as const,financialSource:"ISSUED_LEDGER" as const,financialState:"AVAILABLE" as const,
    netAmountMinor:net,collectedAmountMinor:r.collected,balanceMinor:net-r.collected,
    status:r.voided_at?"VOID":r.collected===0?"OPEN":r.collected===net?"PAID":"PARTIALLY_PAID",
    latestConfirmedPaymentAt:r.latest_payment,createdAt:r.created_at,
    freshness:{draftVersion:r.draft_version,billVersion:r.version,transactionCount:r.transaction_count,
     transactionVersionSum:r.transaction_versions,updatedAt:[r.updated_at,r.transaction_updated_at].filter((x):x is string=>x!==null).sort().at(-1)!}};
  });
  if(new Set(items.map(r=>r.billId)).size!==items.length)conflict();
  const hasMore=rows.length>input.limit,last=rows[Math.min(rows.length,input.limit)-1];
  return {items,hasMore,nextCursor:hasMore&&last?`ISSUED~${last.created_at}~${last.bill_id}`:null,scopeCenterId:centerId,
   coverage:"CENTER_BOUND_ISSUED_SUBSCRIPTION_BILLS" as const,snapshot:"SINGLE_SQL_STATEMENT" as const};
 }
}
