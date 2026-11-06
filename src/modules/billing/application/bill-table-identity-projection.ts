// PAP-1527 / PAP-1362 / PLT-BILL-HO.
// Identity names are read and projected ONLY inside Core after BO entry,
// financial billing.view, and independent Manager+Center-specific identity grants.
// Financial scope authorization and HTTP-level authentication belong to the
// calling BO transport. Never derive parent/student names from opaque IDs.
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {BillTableReadService} from "./bill-table-read-service";
import {BillCenterIdentityGrantReader} from "./bill-center-identity-grant";

type Page=Awaited<ReturnType<BillTableReadService["page"]>>;
type Display={state:"REDACTED";label:null}|{state:"VERIFIED";label:string};
interface IdentityRow {
 draftId:string;payerId:string;parentName:string|null;
 studentId:string;studentName:string;
}
const redacted=():Display=>({state:"REDACTED",label:null});
function verified(label:string|null|undefined):Display{
 if(typeof label!=="string"||label.trim()!==label||!label||label.length>160)return redacted();
 for(let i=0;i<label.length;i++){
   const code=label.charCodeAt(i);
   if(code<32||code===127)return redacted();
 }
 return {state:"VERIFIED",label};
}

/** Authoritative Bill/Guardian/current Center proof; never a browser permission. */
export class BillTableIdentityProjection {
 private readonly db:D1Database;
 constructor(db:D1Database){this.db=db;}
 async enrich(
   page:Page,userId:CanonicalId<"access_user">,centerId:CanonicalId<"center">,
   at:string,
 ){
   if(page.scopeCenterId!==centerId||page.items.length>100||
     !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at)||
     !Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at){
     throw new Error("BILL_IDENTITY_PROJECTION_SCOPE_INVALID");
   }
   if(!page.items.length)return page;
   const grants=new BillCenterIdentityGrantReader(this.db);
   const [parentGrant,studentGrant]=await Promise.all([
     grants.canDisclose(userId,centerId,"parent",at),
     grants.canDisclose(userId,centerId,"student",at),
   ]);
   if(!parentGrant&&!studentGrant)return page;
   const draftIds=[...new Set(page.items.map(item=>item.draftId))];
   const placeholders=draftIds.map(()=>"?").join(",");
   const rows=(await this.db.prepare(`
     SELECT DISTINCT d.id draftId,d.payer_parent_user_id payerId,
       pu.display_name parentName,sp.id studentId,sp.display_name studentName
     FROM bill_drafts d
     JOIN parent_users pu ON pu.id=d.payer_parent_user_id AND pu.status='ACTIVE'
     JOIN guardian_relationships gr ON gr.parent_user_id=pu.id
       AND gr.status='ACTIVE' AND gr.effective_from<=?
       AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)
     JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
     JOIN student_center_affiliations sca ON sca.student_profile_id=sp.id
       AND sca.center_id=d.center_id
     WHERE d.center_id=? AND d.id IN (${placeholders})
       AND (
         (d.status='DRAFT' AND EXISTS (
           SELECT 1 FROM bill_draft_items di
           WHERE di.bill_draft_id=d.id AND di.student_profile_id=sp.id
         ))
         OR (d.status='ISSUED' AND EXISTS (
           SELECT 1 FROM bill_issue_authorizations ia
           JOIN bills b ON b.id=ia.bill_id
             AND b.payer_parent_user_id=d.payer_parent_user_id
           JOIN bill_items bi ON bi.bill_id=b.id AND bi.student_profile_id=sp.id
           WHERE ia.draft_id=d.id AND ia.center_id=d.center_id
             AND ia.bill_id=d.issued_bill_id
         ))
       )
     ORDER BY d.id,sp.id
     LIMIT 10001
   `).bind(at,at,centerId,...draftIds).all<IdentityRow>()).results;
   // A bounded table page cannot legitimately require an unbounded identity
   // result. Fail closed instead of returning partial or uncertain PII.
   if(rows.length>10000)return page;
   const names=new Map<string,{payerId:string;parentName:string|null;students:Map<string,string>}>();
   const conflicted=new Set<string>();
   const itemsByDraft=new Map(page.items.map(item=>[item.draftId,item]));
   for(const row of rows){
     if(conflicted.has(row.draftId))continue;
     const item=itemsByDraft.get(row.draftId);
     if(!item||row.payerId!==item.payerParentUserId||
        !item.students.some(student=>student.studentProfileId===row.studentId))continue;
     const group=names.get(row.draftId);
     if(group&&group.payerId!==row.payerId){
       names.delete(row.draftId);conflicted.add(row.draftId);continue;
     }
     if(group){
       if(group.students.has(row.studentId)&&group.students.get(row.studentId)!==row.studentName){
         names.delete(row.draftId);continue;
       }
       group.students.set(row.studentId,row.studentName);
     }else{
       names.set(row.draftId,{
         payerId:row.payerId,parentName:row.parentName,
         students:new Map([[row.studentId,row.studentName]]),
       });
     }
   }
   return {...page,items:page.items.map(item=>{
     const evidence=names.get(item.draftId);
     return {...item,
       payerDisplay:parentGrant&&evidence?verified(evidence.parentName):redacted(),
       students:item.students.map(student=>({
         ...student,display:studentGrant&&evidence?
           verified(evidence.students.get(student.studentProfileId)):redacted(),
       })),
     };
   })};
 }
}
