// PAP-2163: Center-owned commit proof for a newly selected Workshop Center.
export function prepareWorkshopCenterCommitGuard(db:D1Database,id:string):D1PreparedStatement{
 return db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active') THEN 1 ELSE abs(-9223372036854775808) END AS active_center_guard").bind(id);
}
