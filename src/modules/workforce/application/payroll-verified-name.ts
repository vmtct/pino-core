/**
 * PAP-1959 · Core Payroll Read Projection Gaps / PAP-1063 · Compensation & Payroll.
 * Internal enrichment of already authorized Payroll rows. Never call with client-provided
 * directory IDs: callers derive subject/actor IDs from the scoped query result only.
 * Existing reviewed registration evidence is the name-verification authority.
 */
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type NameRow={key:string;legal_name:string};
const batchSize=40;
export async function resolvePayrollVerifiedNames(
 db:Pick<D1Database,"prepare">,staffIds:readonly string[],actorIds:readonly string[],
):Promise<{staff:ReadonlyMap<string,string>;actors:ReadonlyMap<string,string>}>{
 const staff=new Map<string,string>(),actors=new Map<string,string>();
 async function load(ids:readonly string[],kind:"staff"|"actor",out:Map<string,string>){
  const unique=[...new Set(ids.filter(id=>uuid.test(id)))];
  for(let i=0;i<unique.length;i+=batchSize){
   const keys=unique.slice(i,i+batchSize);
   const field=kind==="staff"?"w.id":"u.id";
   // No document keys, number, encrypted PII, email or unrelated staff data are selected.
   // Require the approved registration's exact linked actor and current staff identity.
   const sql=[
    "SELECT "+field+" AS key, trim(w.display_label) AS legal_name",
    "FROM workforce_staff_members w JOIN access_users u ON u.staff_member_id=w.id AND u.status='active'",
    "JOIN workforce_staff_registration_requests r ON r.approved_staff_member_id=w.id AND r.approved_access_user_id=u.id",
    "WHERE w.status='active' AND "+field+" IN ("+keys.map(()=>"?").join(",")+")",
    "AND r.status='APPROVED' AND r.reviewed_at IS NOT NULL AND r.reviewed_by_user_id IS NOT NULL",
    "AND r.government_id_last4 IS NOT NULL",
    "AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='front')",
    "AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='back')",
    "GROUP BY "+field+",w.display_label",
    "HAVING count(DISTINCT trim(r.display_label))=1 AND min(trim(r.display_label))=trim(w.display_label)",
   ].join(" ");
   const result=await db.prepare(sql).bind(...keys).all<NameRow>();
   for(const row of result.results){
    const name=row.legal_name?.trim()??"";
    if(keys.includes(row.key)&&name.length>0&&name.length<=160)out.set(row.key,name);
   }
  }
 }
 await Promise.all([load(staffIds,"staff",staff),load(actorIds,"actor",actors)]);
 return {staff,actors};
}
