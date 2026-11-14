/**
 * PAP-1959 · Core Payroll Read Projection Gaps / PAP-1063 · Compensation & Payroll.
 * Internal enrichment of already authorized Payroll rows. Never accept directory
 * lookup IDs from clients: callers derive keys from scoped Payroll results.
 * Access owns active identity linkage; Workforce owns reviewed registration evidence.
 */
import {readActiveStaffIdentityLinks} from "../../access-control/application/active-staff-identity-links";
type NameRow={actorId:string;staffId:string;legal_name:string};
export async function resolvePayrollVerifiedNames(
 db:Pick<D1Database,"prepare">,staffIds:readonly string[],actorIds:readonly string[],
):Promise<{staff:ReadonlyMap<string,string>;actors:ReadonlyMap<string,string>}>{
 const staff=new Map<string,string>(),actors=new Map<string,string>();
 const subjectKeys=new Set(staffIds),actorKeys=new Set(actorIds);
 const links=await readActiveStaffIdentityLinks(db,staffIds,actorIds);
 const perStaff=new Map<string,Set<string>>();
 for(const link of links){
  const set=perStaff.get(link.staffId)??new Set<string>();
  set.add(link.actorId);perStaff.set(link.staffId,set);
 }
 // Ambiguous active links are not verified identity; never choose a candidate.
 const eligible=links.filter(link=>perStaff.get(link.staffId)?.size===1);
 for(let i=0;i<eligible.length;i+=40){
  const batch=eligible.slice(i,i+40);
  const pairs=new Map(batch.map(link=>[link.actorId,link.staffId]));
  const sql=[
   "SELECT r.approved_access_user_id AS actorId,w.id AS staffId,trim(w.display_label) AS legal_name",
   "FROM workforce_staff_members w JOIN workforce_staff_registration_requests r ON r.approved_staff_member_id=w.id",
   "WHERE w.status='active' AND r.approved_access_user_id IN ("+batch.map(()=>"?").join(",")+")",
   "AND r.status='APPROVED' AND r.reviewed_at IS NOT NULL AND r.reviewed_by_user_id IS NOT NULL",
   "AND r.government_id_last4 IS NOT NULL",
   "AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='front')",
   "AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='back')",
   "GROUP BY r.approved_access_user_id,w.id,w.display_label",
   "HAVING count(DISTINCT trim(r.display_label))=1 AND min(trim(r.display_label))=trim(w.display_label)",
  ].join(" ");
  const result=await db.prepare(sql).bind(...batch.map(link=>link.actorId)).all<NameRow>();
  for(const row of result.results){
   const name=row.legal_name?.trim()??"";
   if(pairs.get(row.actorId)!==row.staffId||name.length===0||name.length>160)continue;
   if(subjectKeys.has(row.staffId))staff.set(row.staffId,name);
   if(actorKeys.has(row.actorId))actors.set(row.actorId,name);
  }
 }
 return {staff,actors};
}
