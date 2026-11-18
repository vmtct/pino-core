// PAP-2163: catalog-owned proof of an active Specialty V2 association, not a grant.
export function prepareWorkshopSpecialtyCommitGuard(db:D1Database,id:string):D1PreparedStatement{
 return db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM learning_specialties_v2 WHERE id=? AND status='ACTIVE') THEN 1 ELSE abs(-9223372036854775808) END AS active_specialty_guard").bind(id);
}
