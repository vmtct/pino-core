// PAP-1539 / PAP-1362 / PLT-BILL-HO: HO cross-Center Bill subject privacy.
// Caller MUST already have an authenticated Founder HO principal and
// independently authorized billing.view. This service additionally requires
// the explicit active custom GLOBAL Bill-identity grant, never Founder-synthesized.
// Only current Guardian + canonical Center + immutable Draft Issue provenance
// may provide names. Legacy/ambiguous relationships remain REDACTED.
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {BillSummary} from "../domain/billing";
import {BillGlobalIdentityGrantReader} from "../../access-control/application/bill-global-identity-grant";

type Display={state:"REDACTED";label:null}|{state:"VERIFIED";label:string};
export interface BillSubjects {
 payerDisplay:Display;
 students:Array<{studentProfileId:string;display:Display}>;
}
interface IdentityRow {
 billId:string;payerId:string;parentName:string|null;
 studentId:string;studentName:string;
}
function redact():Display{return {state:"REDACTED",label:null};}
function safeLabel(label:string|null|undefined):Display{
 if(typeof label!=="string"||!label||label.trim()!==label||label.length>160)return redact();
 for(let i=0;i<label.length;i++){
   const cp=label.charCodeAt(i);
   if(cp<32||cp===127)return redact();
 }
 return {state:"VERIFIED",label};
}
function empty(bill:BillSummary):BillSubjects{
 const students=[...new Set(bill.items.map(item=>item.studentProfileId))];
 return {payerDisplay:redact(),students:students.map(studentProfileId=>({studentProfileId,display:redact()}))};
}

/** Returns a strictly scoped per-Bill identity overlay; never a role grant. */
export class BillGlobalIdentityProjection {
 private readonly db:D1Database;
 constructor(db:D1Database){this.db=db;}
 async project(
  userId:CanonicalId<"access_user">,bills:readonly BillSummary[],at:string,
 ):Promise<Map<string,BillSubjects>>{
  if(bills.length>100||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at)||
   !Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at){
    throw new Error("HO_BILL_IDENTITY_SCOPE_INVALID");
  }
  const result=new Map<string,BillSubjects>(bills.map(b=>[b.bill.id,empty(b)]));
  if(!bills.length)return result;
  // This proof is NOT AccessRepository.listEffectiveGrants: Founder autoexpands
  // every ordinary permission and is NOT sufficient for Bill subject identities.
  if(!await new BillGlobalIdentityGrantReader(this.db).hasIndependentFounderGlobalGrant(userId,at)){
    return result;
  }
  const ids=[...new Set(bills.map(b=>b.bill.id))],placeholders=ids.map(()=>"?").join(",");
  const rows=(await this.db.prepare(`
    SELECT DISTINCT b.id billId,b.payer_parent_user_id payerId,
      pu.display_name parentName,sp.id studentId,sp.display_name studentName
    FROM bill_issue_authorizations ia
    JOIN bill_drafts d ON d.id=ia.draft_id
      AND d.status='ISSUED' AND d.center_id=ia.center_id
      AND d.issued_bill_id=ia.bill_id
    JOIN bills b ON b.id=ia.bill_id
      AND b.payer_parent_user_id=d.payer_parent_user_id
    JOIN parent_users pu ON pu.id=b.payer_parent_user_id AND pu.status='ACTIVE'
    JOIN bill_items bi ON bi.bill_id=b.id
    JOIN student_profiles sp ON sp.id=bi.student_profile_id AND sp.status='ACTIVE'
    JOIN student_center_affiliations sca
      ON sca.student_profile_id=sp.id AND sca.center_id=ia.center_id
    JOIN guardian_relationships gr ON gr.parent_user_id=pu.id
      AND gr.student_id=sp.id AND gr.status='ACTIVE'
      AND gr.effective_from<=?
      AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)
    WHERE b.id IN (${placeholders})
    ORDER BY b.id,sp.id
    LIMIT 10001
  `).bind(at,at,...ids).all<IdentityRow>()).results;
  if(rows.length>10000)return result;
  const known=new Map<string,BillSummary>(bills.map(b=>[b.bill.id,b]));
  const proofs=new Map<string,{payerId:string;parentName:string|null;students:Map<string,string>}>();
  const conflicts=new Set<string>();
  for(const row of rows){
   if(conflicts.has(row.billId))continue;
   const bill=known.get(row.billId);
   if(!bill||bill.bill.payerParentUserId!==row.payerId||
      !bill.items.some(item=>item.studentProfileId===row.studentId))continue;
   const existing=proofs.get(row.billId);
   if(existing&&
      (existing.payerId!==row.payerId||existing.parentName!==row.parentName||
       existing.students.has(row.studentId)&&existing.students.get(row.studentId)!==row.studentName)){
      conflicts.add(row.billId);proofs.delete(row.billId);continue;
   }
   if(existing)existing.students.set(row.studentId,row.studentName);
   else proofs.set(row.billId,{payerId:row.payerId,parentName:row.parentName,
       students:new Map([[row.studentId,row.studentName]])});
  }
  for(const bill of bills){
   const proof=proofs.get(bill.bill.id);
   if(!proof)continue;
   result.set(bill.bill.id,{
    payerDisplay:safeLabel(proof.parentName),
    students:[...new Set(bill.items.map(i=>i.studentProfileId))].map(studentProfileId=>({
     studentProfileId,display:safeLabel(proof.students.get(studentProfileId)),
    })),
   });
  }
  return result;
 }
}
