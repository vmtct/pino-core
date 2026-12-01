// PAP-1527 / PAP-1362 / PLT-BILL-HO. Financial projection with exact authorized linked-record identity labels (PAP-2477).
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

interface TableRow {
 id:string;center_id:string;payer_parent_user_id:string;status:string;issued_bill_id:string|null;
 created_at:string;updated_at:string;version:number;currency:string;bill_discount_minor:number;
 bill_version:number|null;bill_updated_at:string|null;voided_at:string|null;bill_payer:string|null;
 gross:number;discount:number;line_count:number;student_count:number;students_json:string;linked_names_json:string;
 collected:number;latest_payment:string|null;transaction_count:number;transaction_versions:number;
 transaction_updated_at:string|null;invalid_ledger:number;foreign_items:number;
}
export interface BillTablePageInput {limit:number;after:string|null}
type LinkedSelector={kind:"draft";id:CanonicalId<"bill_draft">}|{kind:"issued";id:CanonicalId<"bill">};
export function billTablePage(path:string):BillTablePageInput {
 const params=new URLSearchParams(path.includes("?")?path.slice(path.indexOf("?")+1):"");
 if([...params.keys()].some(key=>!["limit","after"].includes(key))||
    params.getAll("limit").length>1||params.getAll("after").length>1)invalid("Invalid Bill Table pagination");
 const raw=params.get("limit"),limit=raw===null?50:Number(raw);
 if((raw!==null&&!/^\d+$/.test(raw))||!Number.isSafeInteger(limit)||limit<1||limit>100)invalid("Bill Table limit must be 1..100");
 const after=params.get("after");
 if(after!==null)parseCursor(after);
 return {limit,after};
}

/** Only billing-owned Draft Center is authoritative; never infer legacy Center from students. */
export class BillTableReadService {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async page(centerId:CanonicalId<"center">,input:BillTablePageInput){
  return this.readPage(centerId,input);
 }
 /** Internal only. Caller must prove current record authorization and compare
  * the exact record/version before emitting labels in an existing read response. */
 async linkedRecord(centerId:CanonicalId<"center">,selector:LinkedSelector){
  parseCanonicalId<"center">(centerId);
  if(selector.kind==="draft")parseCanonicalId<"bill_draft">(selector.id);
  else if(selector.kind==="issued")parseCanonicalId<"bill">(selector.id);
  else invalid("Invalid linked Bill selector");
  const result=await this.readPage(centerId,{limit:2,after:null},selector);
  if(result.items.length>1||result.hasMore)conflict();
  const row=result.items[0];
  if(!row)return null;
  if(row.centerId!==centerId||(selector.kind==="draft"?row.draftId!==selector.id:row.billId!==selector.id))conflict();
  return {draftId:row.draftId,billId:row.billId,centerId:row.centerId,payerParentUserId:row.payerParentUserId,
   payerDisplay:row.payerDisplay,students:row.students,studentsTruncated:row.studentsTruncated,distinctStudentCount:row.distinctStudentCount,
   draftVersion:row.freshness.draftVersion,billVersion:row.freshness.billVersion};
 }
 /** Internal HO-only caller contract: exact already-authorized issued IDs.
  * Never a directory or unbounded cross-Center list. */
 async linkedIssuedRecords(ids:readonly CanonicalId<"bill">[]):Promise<BillLinkedRecord[]>{
  if(!ids.length)return [];
  if(ids.length>100||new Set(ids).size!==ids.length)invalid("Invalid issued Bill batch");
  for(const id of ids)parseCanonicalId<"bill">(id);
  const result=await this.readPage(null,{limit:ids.length,after:null},{kind:"issuedBatch",ids});
  if(result.hasMore)conflict();
  const allowed=new Set<string>(ids),seen=new Set<string>();
  return result.items.map(row=>{
   if(!row.billId||!allowed.has(row.billId)||seen.has(row.billId))conflict();
   parseCanonicalId<"center">(row.centerId);parseCanonicalId<"bill_draft">(row.draftId);
   seen.add(row.billId);
   return {draftId:row.draftId,billId:row.billId,centerId:row.centerId,payerParentUserId:row.payerParentUserId,
    payerDisplay:row.payerDisplay,students:row.students,studentsTruncated:row.studentsTruncated,distinctStudentCount:row.distinctStudentCount,
    draftVersion:row.freshness.draftVersion,billVersion:row.freshness.billVersion};
  });
 }
 private async readPage<T extends CanonicalId<"center">|null>(centerId:T,input:BillTablePageInput,selector?:LinkedSelector|{kind:"issuedBatch";ids:readonly CanonicalId<"bill">[]}){
  if(!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>100)invalid("Bill Table limit must be 1..100");
  if((centerId===null)!==(selector?.kind==="issuedBatch"))invalid("Invalid Bill read scope");
  const cursor=input.after===null?null:parseCursor(input.after);
  const exact=selector?.kind==="draft"?" AND d.id=?":selector?.kind==="issued"?" AND d.issued_bill_id=? AND d.status='ISSUED'":"";
  const batch=selector?.kind==="issuedBatch";
  const predicate=batch?"d.issued_bill_id IN (SELECT value FROM json_each(?)) AND d.status='ISSUED'":"d.center_id=?"+exact;
  const scopeArgs=batch?[JSON.stringify(selector.ids)]:[centerId,...(selector?[selector.id]:[])];
  // One statement gives a consistent ledger + item + lifecycle snapshot. Indexed
  // lookups are restricted to a page of Draft IDs, never frontend N+1 requests.
  const rows=(await this.db.prepare(`
WITH page AS MATERIALIZED (
 SELECT d.* FROM bill_drafts d
 WHERE ${predicate} AND (? IS NULL OR (d.status,d.updated_at,d.id)<(?,?,?))
 ORDER BY d.status DESC,d.updated_at DESC,d.id DESC LIMIT ?
), lines AS MATERIALIZED (
 SELECT d.id draft_id,i.student_profile_id,i.quantity,i.unit_price_minor,i.discount_amount_minor
 FROM page d JOIN bill_draft_items i ON i.bill_draft_id=d.id WHERE d.status='DRAFT'
 UNION ALL
 SELECT d.id,i.student_profile_id,i.quantity,i.unit_price_minor,i.discount_amount_minor
 FROM page d JOIN bill_items i ON i.bill_id=d.issued_bill_id WHERE d.status='ISSUED'
), bounded_students AS MATERIALIZED (
 SELECT draft_id,student_profile_id FROM (
   SELECT draft_id,student_profile_id,ROW_NUMBER() OVER(PARTITION BY draft_id ORDER BY student_profile_id) AS n
   FROM (SELECT DISTINCT draft_id,student_profile_id FROM lines)
 ) WHERE n<=100
), read_clock AS (SELECT ? AS at),
linked_names AS MATERIALIZED (
 SELECT d.id draft_id, s.student_profile_id,
   MAX(p.display_name) payer_label,MAX(st.display_name) student_label
 FROM page d JOIN bounded_students s ON s.draft_id=d.id
 JOIN centers c ON c.id=d.center_id AND c.status='active'
 JOIN parent_user_identity_view p ON p.id=d.payer_parent_user_id AND p.status='ACTIVE'
 JOIN student_profile_identity_view st ON st.id=s.student_profile_id AND st.status='ACTIVE'
 CROSS JOIN read_clock t
 WHERE p.person_id IS NOT NULL AND st.person_id IS NOT NULL
   AND EXISTS(SELECT 1 FROM guardian_relationships g
     WHERE g.student_id=s.student_profile_id AND g.parent_user_id=d.payer_parent_user_id
       AND g.status='ACTIVE' AND g.effective_from<=t.at
       AND (g.effective_until_exclusive IS NULL OR t.at<g.effective_until_exclusive))
   AND EXISTS(SELECT 1 FROM student_center_affiliations a
     WHERE a.student_profile_id=s.student_profile_id AND a.center_id=d.center_id)
   AND (d.status='DRAFT' OR (d.status='ISSUED' AND EXISTS(
     SELECT 1 FROM bill_issue_authorizations ia
       WHERE ia.draft_id=d.id AND ia.bill_id=d.issued_bill_id AND ia.center_id=d.center_id
   )))
 GROUP BY d.id,s.student_profile_id
 HAVING COUNT(*)=1
), totals AS (
 SELECT draft_id,COUNT(*) line_count,COUNT(DISTINCT student_profile_id) student_count,
 SUM(quantity*unit_price_minor) gross,SUM(discount_amount_minor) discount
 FROM lines GROUP BY draft_id
), ledger AS (
 SELECT d.id draft_id,COUNT(*) transaction_count,SUM(t.version) transaction_versions,
 MAX(t.updated_at) transaction_updated_at,
 SUM(CASE WHEN t.status='CONFIRMED' AND t.voided_at IS NULL THEN
   CASE WHEN t.transaction_kind='PAYMENT' THEN t.amount_minor ELSE -t.amount_minor END ELSE 0 END) collected,
 MAX(CASE WHEN t.status='CONFIRMED' AND t.voided_at IS NULL AND t.transaction_kind='PAYMENT'
   THEN strftime('%Y-%m-%dT%H:%M:%fZ',t.occurred_at) END) latest_payment,
 SUM(CASE WHEN t.status NOT IN ('CONFIRMED','VOID') OR t.transaction_kind NOT IN ('PAYMENT','REFUND')
   OR (t.status='CONFIRMED' AND t.voided_at IS NOT NULL) OR t.amount_minor<=0
   OR (t.status='CONFIRMED' AND t.transaction_kind='PAYMENT' AND julianday(t.occurred_at) IS NULL)
   THEN 1 ELSE 0 END) invalid_ledger
 FROM page d JOIN payment_transactions t ON t.bill_id=d.issued_bill_id GROUP BY d.id
)
SELECT d.id,d.center_id,d.payer_parent_user_id,d.status,d.issued_bill_id,
 d.created_at,d.updated_at,d.version,d.currency,
 CASE WHEN d.status='DRAFT' THEN d.bill_discount_minor ELSE b.bill_discount_minor END bill_discount_minor,
 b.version bill_version,b.updated_at bill_updated_at,b.voided_at,b.payer_parent_user_id bill_payer,
 COALESCE(a.line_count,0) line_count,COALESCE(a.student_count,0) student_count,
 COALESCE(a.gross,0) gross,COALESCE(a.discount,0) discount,
 (SELECT json_group_array(student_profile_id) FROM
   (SELECT DISTINCT student_profile_id FROM lines WHERE draft_id=d.id ORDER BY student_profile_id LIMIT 100)) students_json,
 (SELECT json_group_array(json_object('studentProfileId',student_profile_id,'payerLabel',payer_label,'studentLabel',student_label)) FROM linked_names WHERE draft_id=d.id) linked_names_json,
 COALESCE(l.collected,0) collected,l.latest_payment,COALESCE(l.transaction_count,0) transaction_count,
 COALESCE(l.transaction_versions,0) transaction_versions,l.transaction_updated_at,
 COALESCE(l.invalid_ledger,0) invalid_ledger,
 (EXISTS(SELECT 1 FROM specialty_bill_items s WHERE s.bill_id=d.issued_bill_id)
  OR EXISTS(SELECT 1 FROM open_studio_walkin_bill_items w WHERE w.bill_id=d.issued_bill_id)) foreign_items
FROM page d LEFT JOIN bills b ON b.id=d.issued_bill_id
 LEFT JOIN totals a ON a.draft_id=d.id LEFT JOIN ledger l ON l.draft_id=d.id
ORDER BY d.status DESC,d.updated_at DESC,d.id DESC`).bind(...scopeArgs,input.after,
 cursor?.status??null,cursor?.updatedAt??null,cursor?.id??null,input.limit+1,this.clock().toISOString()).all<TableRow>()).results;
  const hasMore=rows.length>input.limit;
  const items=rows.slice(0,input.limit).map(row=>{
   if((centerId!==null&&row.center_id!==centerId)||!['DRAFT','ISSUED'].includes(row.status)||row.foreign_items||
      (row.status==='ISSUED'&&(!row.bill_version||!row.line_count||row.bill_payer!==row.payer_parent_user_id)))conflict();
   const net=row.gross-row.discount-row.bill_discount_minor;
   const valid=[row.gross,row.discount,row.bill_discount_minor,net,row.collected].every(Number.isSafeInteger)&&
     net>=0&&row.collected>=0&&row.collected<=net&&!row.invalid_ledger&&!(row.voided_at&&row.collected!==0);
   // Incomplete editable Drafts can have an over-discount; never invent a payable amount.
   if(!valid&&row.status==='ISSUED')conflict();
   const studentIds=JSON.parse(row.students_json) as string[];
   const linkedNames=JSON.parse(row.linked_names_json) as {studentProfileId:string;payerLabel:string|null;studentLabel:string|null}[];
   const byStudent=new Map(linkedNames.map(item=>[item.studentProfileId,item]));
   const labels=linkedNames.map(item=>item.payerLabel).filter((label):label is string=>typeof label==='string'&&label.trim().length>0);
   const payerLabel=labels.length>0&&new Set(labels).size===1?labels[0]:null;
   const display=(label:string|null|undefined)=>typeof label==='string'&&label.trim()?{state:'AVAILABLE' as const,label}:{state:'REDACTED' as const,label:null};
   return {
    draftId:row.id,billId:row.issued_bill_id,centerId:row.center_id,
    billCode:null,billCodeState:'UNAVAILABLE' as const,
    payerParentUserId:row.payer_parent_user_id,payerDisplay:display(payerLabel),
    distinctStudentCount:row.student_count,
    students:studentIds.map(studentProfileId=>({studentProfileId,display:display(byStudent.get(studentProfileId)?.studentLabel)})),
    studentsTruncated:row.student_count>studentIds.length,subscriptionLineCount:row.line_count,
    currency:row.currency,financialSource:row.status==='DRAFT'?'DRAFT_SNAPSHOT':'ISSUED_LEDGER',
    financialState:valid?'AVAILABLE':'UNAVAILABLE',netAmountMinor:valid?net:null,
    collectedAmountMinor:valid?row.collected:null,balanceMinor:valid?net-row.collected:null,
    status:row.status==='DRAFT'?'DRAFT':row.voided_at?'VOID':row.collected===0?'OPEN':row.collected===net?'PAID':'PARTIALLY_PAID',
    latestConfirmedPaymentAt:row.latest_payment,createdAt:row.created_at,creationSource:'BILL_DRAFT' as const,
    freshness:{draftVersion:row.version,billVersion:row.bill_version,transactionCount:row.transaction_count,
     transactionVersionSum:row.transaction_versions,updatedAt:[row.updated_at,row.bill_updated_at,row.transaction_updated_at]
      .filter((x):x is string=>x!==null).sort().at(-1)!},
   };
  });
  const last=rows[Math.min(input.limit,rows.length)-1];
  return {items,hasMore,nextCursor:hasMore&&last?`${last.status}~${last.updated_at}~${last.id}`:null,scopeCenterId:centerId,
   coverage:'CENTER_BOUND_DRAFT_ORIGIN_ONLY' as const,snapshot:'SINGLE_SQL_STATEMENT' as const};
 }
}
function parseCursor(value:string){
 const [status,updatedAt,id,...extra]=value.split('~');
 if(extra.length||!id||!updatedAt||!['DRAFT','ISSUED'].includes(status??'')||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(updatedAt)||
    !Number.isFinite(Date.parse(updatedAt))||new Date(updatedAt).toISOString()!==updatedAt)invalid('Invalid Bill Table cursor');
 parseCanonicalId<'bill_draft'>(id);
 return {status:status!,updatedAt,id};
}
function invalid(message:string):never {
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function conflict():never {
 throw new DomainError({code:ErrorCode.BillingFinancialConflict,message:'Bill Table snapshot is inconsistent',category:'conflict',httpStatus:409});
}

/** Match a linked-record receipt against an independently authorized current
 * financial snapshot. Never reuse labels from a list, a different Center,
 * a stale version, a partial student set, or a legacy/unproven record. */
export type BillLinkedRecord=NonNullable<Awaited<ReturnType<BillTableReadService["linkedRecord"]>>>;
export interface BillLinkedSnapshot {
 centerId:string;draftId:string;billId:string|null;payerParentUserId:string;
 draftVersion:number;billVersion:number|null;studentProfileIds:readonly string[];
}
export function matchBillLinkedRecord(receipt:BillLinkedRecord|null,snapshot:BillLinkedSnapshot):BillLinkedRecord|null {
 if(!receipt||receipt.studentsTruncated||receipt.centerId!==snapshot.centerId||
    receipt.draftId!==snapshot.draftId||receipt.billId!==snapshot.billId||
    receipt.payerParentUserId!==snapshot.payerParentUserId||
    receipt.draftVersion!==snapshot.draftVersion||receipt.billVersion!==snapshot.billVersion||
    !Number.isSafeInteger(snapshot.draftVersion)||snapshot.draftVersion<1||
    (snapshot.billId===null?snapshot.billVersion!==null:!Number.isSafeInteger(snapshot.billVersion)||Number(snapshot.billVersion)<1))return null;
 const expected=new Set(snapshot.studentProfileIds),actual=new Set(receipt.students.map(s=>s.studentProfileId));
 if(expected.size>100||receipt.distinctStudentCount!==expected.size||actual.size!==expected.size||
    receipt.students.length!==actual.size||[...actual].some(id=>!expected.has(id)))return null;
 return receipt;
}
