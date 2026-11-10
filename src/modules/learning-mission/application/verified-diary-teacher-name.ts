/** PAP-1819 / Epic PAP-1676 MISSION-ASSIGNMENT.
 * Reveal only a reviewed legal-name label from a source registration that
 * includes BOTH government-ID document sides. Never return the ID itself.
 * Caller MUST have already passed the linked Diary's scoped Core read.
 */
interface VerifiedNameRow { legal_full_name: string }
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export async function verifiedDiaryTeacherLegalName(
 db:Pick<D1Database,'prepare'>,registeredByUserId:string,
):Promise<string|null>{
 if(!uuid.test(registeredByUserId))return null;
 const row=await db.prepare([
  'SELECT w.display_label AS legal_full_name',
  'FROM access_users u',
  'JOIN workforce_staff_members w ON w.id=u.staff_member_id',
  "WHERE u.id=? AND u.status='active' AND w.status='active'",
  'AND EXISTS (',
  ' SELECT 1 FROM workforce_staff_registration_requests r',
  " WHERE r.approved_staff_member_id=w.id AND r.status='APPROVED'",
  ' AND r.reviewed_at IS NOT NULL AND r.reviewed_by_user_id IS NOT NULL',
  ' AND r.government_id_last4 IS NOT NULL',
  ' AND TRIM(r.display_label)=TRIM(w.display_label)',
  ' AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d',
  "  WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='front')",
  ' AND EXISTS (SELECT 1 FROM workforce_staff_registration_documents d',
  "  WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='back')",
  ') LIMIT 1',
 ].join(' ')).bind(registeredByUserId).first<VerifiedNameRow>();
 const name=row?.legal_full_name?.trim()??'';
 return name.length>0&&name.length<=160?name:null;
}
