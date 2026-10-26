import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export class StaffCenterAssignmentReader {
  constructor(private readonly db: D1Database) {}
  async listCenterIds(staffId: CanonicalId<"staff_member">, at: string): Promise<string[]> {
    const rows=await this.db.prepare(`SELECT DISTINCT a.scope_id id FROM access_users u
      JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id
      JOIN centers c ON c.id=a.scope_id
      WHERE u.staff_member_id=? AND u.status='active' AND a.scope_type='CENTER'
        AND a.status='active' AND r.status='active' AND c.status='active'
        AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
      ORDER BY a.scope_id`).bind(staffId,at,at).all<{id:string}>();
    return rows.results.map(row=>row.id);
  }
  async listStaffIds(centerId: CanonicalId<"center">, at: string): Promise<string[]> {
    const rows=await this.db.prepare(`SELECT DISTINCT u.staff_member_id id
      FROM access_users u JOIN access_role_assignments a ON a.user_id=u.id
      JOIN access_roles r ON r.id=a.role_id JOIN centers c ON c.id=a.scope_id
      WHERE u.status='active' AND u.staff_member_id IS NOT NULL AND a.scope_type='CENTER'
        AND a.scope_id=? AND a.status='active' AND r.status='active' AND c.status='active'
        AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
      ORDER BY u.staff_member_id`).bind(centerId,at,at).all<{id:string}>();
    return rows.results.map(row=>row.id);
  }
  async require(staffId: CanonicalId<"staff_member">, centerId: CanonicalId<"center">, at: string): Promise<void> {
    if(!(await this.listStaffIds(centerId,at)).includes(staffId))throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"StaffMember has no active assignment to this Center",category:"forbidden",httpStatus:403});
  }
}
