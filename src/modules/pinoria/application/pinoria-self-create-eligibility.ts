// PAP-1977: canonical selected-Center Person eligibility, shared by both Create modes.
export const eligiblePersonForSelfCreateSql=[
 "SELECT p.id FROM persons p WHERE p.id=? AND (",
 " EXISTS(SELECT 1 FROM person_staff_member_links l",
 " JOIN workforce_staff_members s ON s.id=l.staff_member_id",
 " JOIN access_users u ON u.staff_member_id=s.id",
 " JOIN access_role_assignments a ON a.user_id=u.id",
 " JOIN access_roles r ON r.id=a.role_id JOIN centers c ON c.id=a.scope_id",
 " WHERE l.person_id=p.id AND upper(s.status)='ACTIVE'",
 " AND u.status='active' AND a.scope_type='CENTER' AND a.scope_id=?",
 " AND a.status='active' AND r.status='active' AND c.status='active'",
 " AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?))",
 " OR EXISTS(SELECT 1 FROM person_student_profile_links l",
 " JOIN student_profile_identity_view s ON s.id=l.student_profile_id",
 " JOIN student_center_affiliations a ON a.student_profile_id=s.id",
 " JOIN centers c ON c.id=a.center_id",
 " WHERE l.person_id=p.id AND s.status='ACTIVE' AND a.center_id=? AND c.status='active'))"
 ].join(" ");
export async function isEligiblePersonForSelfCreate(db:D1Database,personId:string,centerId:string,now=new Date().toISOString()):Promise<boolean>{
 return !!await db.prepare(eligiblePersonForSelfCreateSql).bind(personId,centerId,now,now,centerId).first<{id:string}>();
}
