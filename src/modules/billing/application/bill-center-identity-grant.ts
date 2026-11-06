// PAP-1527 / PAP-1362 / PLT-BILL-HO — BO Bill subject PII proof.
// Caller MUST already authorize BO entry and billing.view on the same Center,
// then enforce actual Bill->payer->guardian->student Center linkage.
// This query independently checks a Center-assigned Manager and a permission
// explicitly held on a Center-scoped role, never billing.view or a synthesized
// GLOBAL Founder grant. Missing, revoked or unassigned grants => false.
import type {CanonicalId} from "../../../platform/ids/canonical-id";

export type BillIdentityKind="parent"|"student";
export const BILL_CENTER_IDENTITY_PERMISSIONS={
  parent:"identity.parent_directory.view",
  student:"student.profile.view",
} as const;

export class BillCenterIdentityGrantReader {
  private readonly db:D1Database;
  constructor(db:D1Database){this.db=db;}

  async canDisclose(
    userId:CanonicalId<"access_user">,
    centerId:CanonicalId<"center">,
    kind:BillIdentityKind,
    at:string,
  ):Promise<boolean>{
    if((kind!=="parent"&&kind!=="student") ||
       !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(at) ||
       !Number.isFinite(Date.parse(at)))return false;
    const permissionKey=BILL_CENTER_IDENTITY_PERMISSIONS[kind];

    const row=await this.db.prepare(`
      SELECT 1 allowed
      FROM access_users u
      WHERE u.id=? AND u.status='active'
        AND EXISTS (
          SELECT 1
          FROM access_role_assignments ma
          JOIN access_roles mr ON mr.id=ma.role_id
          WHERE ma.user_id=u.id
            AND ma.status='active' AND mr.status='active'
            AND mr.role_key='manager' AND mr.role_type='system'
            AND ma.scope_type='CENTER' AND ma.scope_id=?
            AND ma.effective_from<=?
            AND (ma.effective_until IS NULL OR ma.effective_until>?)
        )
        AND EXISTS (
          SELECT 1
          FROM access_role_assignments ia
          JOIN access_roles ir ON ir.id=ia.role_id
          JOIN access_role_permissions rp ON rp.role_id=ir.id
          JOIN access_permissions p ON p.id=rp.permission_id
          WHERE ia.user_id=u.id
            AND ia.status='active' AND ir.status='active'
            AND ia.scope_type='CENTER' AND ia.scope_id=?
            AND ia.effective_from<=?
            AND (ia.effective_until IS NULL OR ia.effective_until>?)
            AND p.permission_key=?
        )
      LIMIT 1
    `).bind(userId,centerId,at,at,centerId,at,at,permissionKey)
       .first<{allowed:number}>();
    return row?.allowed===1;
  }
}
