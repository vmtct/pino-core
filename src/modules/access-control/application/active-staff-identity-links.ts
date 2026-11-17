/** PAP-1959 · Compensation & Payroll.
 * Access-owned bounded active actor/staff linkage read. Internal only; consumers
 * must authorize their own subject scope before passing IDs derived from rows.
 * No contact/credential/role data is returned.
 */
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export interface ActiveStaffIdentityLink {actorId:string;staffId:string}
export async function readActiveStaffIdentityLinks(
 db:Pick<D1Database,"prepare">,staffIds:readonly string[],actorIds:readonly string[],
):Promise<ActiveStaffIdentityLink[]> {
 const links=new Map<string,ActiveStaffIdentityLink>();
 async function load(ids:readonly string[],field:"id"|"staff_member_id"){
  const unique=[...new Set(ids.filter(id=>uuid.test(id)))];
  for(let i=0;i<unique.length;i+=40){
   const keys=unique.slice(i,i+40);
   const rows=await db.prepare("SELECT id AS actorId,staff_member_id AS staffId FROM access_users "+
    "WHERE status='active' AND staff_member_id IS NOT NULL AND "+field+" IN ("+keys.map(()=>"?").join(",")+")")
    .bind(...keys).all<ActiveStaffIdentityLink>();
   for(const row of rows.results){
    if(uuid.test(row.actorId)&&uuid.test(row.staffId)&&keys.includes(field==="id"?row.actorId:row.staffId))
     links.set(row.actorId+"/"+row.staffId,row);
   }
  }
 }
 await Promise.all([load(staffIds,"staff_member_id"),load(actorIds,"id")]);
 return [...links.values()];
}
