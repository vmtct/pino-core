/// <reference types="vite/client" />
// PAP-2394 / PAP-2403: temporary isolated test mount until canonical migration allocation.
import sql from "../../ops/pap2394-mission-category.rehearsal.sql?raw";
export async function applyMissionCategoryRehearsal(db:D1Database):Promise<void>{
 const statements=sql.trim().split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean);
 if(statements.length!==4)throw new Error("Unexpected Mission rehearsal statement count");
 await db.batch(statements.map(s=>db.prepare(s)));
}
