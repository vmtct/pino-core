// PAP-2163: workforce-owned minimal operational labels for already authorized Workshop references.
// Caller derives ids exclusively from authorized event rows, never arbitrary BO directory input.
// No status/eligibility mutation or unrelated profile fields; historical labels remain readable.
export async function readWorkshopStaffLabels(db:D1Database,ids:readonly string[]):Promise<ReadonlyMap<string,string>>{
 const values=[...new Set(ids)],out=new Map<string,string>();
 for(let i=0;i<values.length;i+=40){
  const batch=values.slice(i,i+40);
  const rows=await db.prepare("SELECT id,display_label AS label FROM workforce_staff_members WHERE id IN ("+batch.map(()=>"?").join(",")+")").bind(...batch).all<{id:string;label:string}>();
  for(const row of rows.results)if(typeof row.label==="string"&&row.label.trim())out.set(row.id,row.label);
 }
 return out;
}
