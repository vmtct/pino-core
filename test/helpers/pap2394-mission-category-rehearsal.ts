/// <reference types="vite/client" />
// PAP-2394 / PAP-2403: isolated historical-predecessor test mount of canonical MIG0212.
import sql from "../../migrations/0212_learning_mission_category_metadata.sql?raw";
export async function applyMissionCategoryRehearsal(db:D1Database):Promise<void>{
 const statements=sql.trim().split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean);
 if(statements.length!==4)throw new Error("Unexpected Mission rehearsal statement count");
 await db.batch(statements.map(s=>db.prepare(s)));
}
