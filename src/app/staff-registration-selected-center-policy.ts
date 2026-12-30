import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { getPermissionDefinition } from "../modules/access-control/domain/permission-registry";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import type { StaffAccessAssignmentInput } from "../modules/access-control/application/staff-access-provisioning";

// PAP-2004 / PAP-220. Separate from retired Center-token intake and GLOBAL Access administration.
export const STAFF_REGISTRATION_VIEW = "staff.registration.view";
export const STAFF_REGISTRATION_REVIEW = "staff.registration.review";
type CenterId = CanonicalId<"center">;
type Auth = Pick<AccessService, "authorizeSurface" | "authorize">;
export function registrationCenter(value: unknown): CenterId {
  if (typeof value !== "string" || !isCanonicalId(value)) {
    throw new DomainError({code:ErrorCode.InvalidInput,message:"An explicit canonical Center is required",category:"validation",httpStatus:400});
  }
  return parseCanonicalId<"center">(value);
}
function denied(): never {
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Staff registration is outside authorized Center or Staff role scope",category:"forbidden",httpStatus:403});
}

// PAP-2943: approved capability ceiling. HO owns the actual grants, never auto-fill them.
export const PA_REGISTRATION_ROLE_KEY = "pa-staff";
import { STATION_SHIFT_DEFAULTS } from "../modules/access-control/domain/station-shift-permissions";
export const PA_REGISTRATION_PERMISSION_KEYS = [
  ...STATION_SHIFT_DEFAULTS["pa-staff"],
  // PAP-3177: Founder-approved Staging PA baseline, including five Center BO permissions.
  "delivery.class_closing.confirm_self",
  "delivery.class_closing.view_self",
  "delivery.class_opening.append_self",
  "delivery.class_opening.confirm_self",
  "delivery.class_opening.view_self",
  "learning.mission.lesson.read",
  "pinoria.garden.execute",
  "pinoria.student_house.gift.resolve",
  "pinoria.tv.ads.receipt",
  "pinoria.tv.dressing.view",
  "student.mission_assignment.manage",
  "student.mission_assignment.view",
  "student.profile.edit",
  "student.visit.manage",
  "student.visit.view",
  "billing.manage",
  "open_studio.manage",
  "open_studio.walkin_pass.consume",
  "open_studio.walkin_pass.view",
  "payroll.extra_time.request",
  "payroll.extra_time.view_own",
  "payroll.income.view_own",
  "pinoria.activity.view",
  "pinoria.companion.feed",
  "pinoria.companion.hatch",
  "pinoria.companion.ritual",
  "pinoria.competency.award",
  "pinoria.onboarding.run",
  "pinoria.presentation.control",
  "pinoria.presentation.view",
  "pinoria.reward.grant",
  "pinoria.shop.purchase",
  "pinoria.shop.view",
  "pinoria.tv.published.view",
  "pinoria.tv.visibility.list",
  "pinoria.wardrobe.grant",
  "pinoria.wardrobe.manage",
  "pinoria.wardrobe.view",
  "pinoria.wish.draw",
  "pinoria.wish.view",
  "session.attendance.submit",
  "session.evidence.submit",
  "session.learning_owner.manage",
  "session.participation.manage",
  "session.roster.view",
  "staff.profile.update_self",
  "staff.profile.view_self",
  "staff.schedule.view_self",
  "staff.timekeeping.record_self",
  "staff.timekeeping.view_self",
  "student.arrival.manage",
  "student.content_preview.manage",
  "student.mission_assignment.execute",
  "student.profile.view",
  "toppi.attendance.manage",
  "toppi.attendance.view",
  "tv.launch",
  "workforce.absence.report",
  "workforce.availability.submit",
  "workforce.preference.submit",
  "workforce.reception.ready.append_self",
  "workforce.reception.ready.confirm_self",
  "workforce.reception.ready.view_self",
  "workforce.support.request",
  "workforce.training.progress_self",
  "workforce.training.view_self",
] as const;
const paPermissionSet: ReadonlySet<string> = new Set(PA_REGISTRATION_PERMISSION_KEYS);
function allowedPaPermissions(keys: readonly string[]): boolean {
  return keys.includes("staff.schedule.view_self") && new Set(keys).size === keys.length
    && keys.every(key => paPermissionSet.has(key) && getPermissionDefinition(key)?.allowedScopes.includes("CENTER"));
}

/** Legacy Staff composition or the active HO-configured PA role within its approved ceiling; never a role-name prefix. */
export function eligibleRegistrationStaffRole(role: { roleKey: string; status: string; permissionKeys: readonly string[] }): boolean {
  if (role.roleKey === PA_REGISTRATION_ROLE_KEY) {
    return role.status === "active" && allowedPaPermissions(role.permissionKeys);
  }
  return role.status === "active" && role.roleKey !== "founder"
    && role.permissionKeys.includes("staff.schedule.view_self")
    && role.permissionKeys.every(key => {
      const p = getPermissionDefinition(key);
      // These exact two existing canonical Staff capabilities are Center scoped by DayOfLearning transport.
      // No generic BOTH permission, BO entitlement, arbitrary role key or global assignment is admitted.
      const existingStaffSessionKey = key === "session.roster.view" || key === "session.evidence.submit";
      return !!p && p.allowedScopes.includes("CENTER") &&
        ((p.surfaceApplicability === "TOS" && p.contextualPolicy === "SELF_STAFF_ONLY") || existingStaffSessionKey);
    });
}

export class StaffRegistrationCenterPolicy {
  constructor(private readonly db: D1Database, private readonly access: Auth) {}
  async authorize(principal: AccessPrincipal, centerInput: unknown, review = false): Promise<CenterId> {
    const centerId = registrationCenter(centerInput);
    if (principal.externalProvider === "support") denied();
    const resource = {centerId};
    await this.access.authorizeSurface(principal, "BO", resource);
    await this.access.authorize(principal, STAFF_REGISTRATION_VIEW, resource);
    if (review) await this.access.authorize(principal, STAFF_REGISTRATION_REVIEW, resource);
    const active = await this.db.prepare("SELECT 1 present FROM centers WHERE id=? AND status='active'").bind(centerId).first<{present:number}>();
    if (!active) denied();
    return centerId;
  }
  async list(principal:AccessPrincipal, centerInput:unknown) {
    const centerId = await this.authorize(principal,centerInput);
    const rows = await this.db.prepare(`SELECT id,selected_center_id,display_label,submitted_at,version
      FROM workforce_staff_registration_requests WHERE selected_center_id=? AND status='PENDING'
      ORDER BY submitted_at,id LIMIT 100`).bind(centerId).all<{id:string;selected_center_id:string;display_label:string;submitted_at:string;version:number}>();
    return rows.results.map(row => {
      if (row.selected_center_id!==centerId || !isCanonicalId(row.id) || !Number.isSafeInteger(row.version) || row.version<1) denied();
      return {id:row.id,centerId,displayLabel:row.display_label,submittedAt:row.submitted_at,version:row.version};
    });
  }
  async requireReviewTarget(principal:AccessPrincipal, centerInput:unknown, requestIdInput:unknown): Promise<CenterId> {
    const centerId=await this.authorize(principal,centerInput,true);
    if(typeof requestIdInput!=="string" || !isCanonicalId(requestIdInput)) denied();
    // Check even when replaying a terminal review: routing is immutable and actor authorization is live.
    const match=await this.db.prepare("SELECT 1 present FROM workforce_staff_registration_requests WHERE id=? AND selected_center_id=?").bind(requestIdInput,centerId).first<{present:number}>();
    if(!match) denied();
    return centerId;
  }
  /** In the same batch as the review receipt and canonical provisioning, fail on revocation, rerouting, stale version or role policy drift. */
  prepareReviewCommitGuard(principal:AccessPrincipal, centerId:CenterId, requestId:string, expectedVersion:number,
    approval?:{roleId:string; permissionKeys:readonly string[]}):D1PreparedStatement {
    if (principal.externalProvider==="support" || !isCanonicalId(requestId) ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion<1) denied();
    const pa = approval !== undefined && allowedPaPermissions(approval.permissionKeys);
    const staff = approval !== undefined && eligibleRegistrationStaffRole({roleKey:"candidate",status:"active",permissionKeys:approval.permissionKeys});
    if (approval && (!isCanonicalId(approval.roleId) || (!pa && !staff))) denied();
    const eligibleRoleSql = approval ? `AND EXISTS (
      SELECT 1 FROM access_roles r WHERE r.id=? AND r.role_key<>'founder' AND r.status='active'
      AND ((r.role_key='pa-staff' AND ${pa?1:0}=1) OR (r.role_key<>'pa-staff' AND ${staff?1:0}=1))
      AND (SELECT COUNT(*) FROM access_role_permissions rp WHERE rp.role_id=r.id)=json_array_length(?)
      AND NOT EXISTS (SELECT 1 FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
        WHERE rp.role_id=r.id AND p.permission_key NOT IN (SELECT value FROM json_each(?)))
    )` : "";
    // Invalid enabled value aborts the entire D1 batch if any predicate fails; never updates intake settings.
    return this.db.prepare(`INSERT INTO workforce_staff_registration_intake_settings(singleton_key,enabled,updated_at,version)
      SELECT 'staff_registration_intake',2,'',1 WHERE NOT EXISTS (
        SELECT 1 FROM workforce_staff_registration_requests req
        JOIN centers c ON c.id=req.selected_center_id AND c.status='active'
        JOIN access_users u ON u.id=? AND u.status='active'
        WHERE req.id=? AND req.selected_center_id=? AND req.status='PENDING' AND req.version=?
        AND (SELECT COUNT(DISTINCT p.permission_key) FROM access_role_assignments a
          JOIN access_roles r ON r.id=a.role_id AND r.status='active'
          JOIN access_role_permissions rp ON rp.role_id=r.id
          JOIN access_permissions p ON p.id=rp.permission_id
          WHERE a.user_id=u.id AND a.status='active'
            AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            AND ((a.scope_type='CENTER' AND a.scope_id=c.id AND p.permission_key IN ('team.bo.access','staff.registration.view','staff.registration.review'))
              OR (a.scope_type='GLOBAL' AND a.scope_id IS NULL AND p.permission_key='team.bo.access')))=3
        ${eligibleRoleSql}
      )`).bind(principal.userId,requestId,centerId,expectedVersion,
          ...(approval?[approval.roleId,JSON.stringify(approval.permissionKeys),JSON.stringify(approval.permissionKeys)]:[]));
  }

  async listEligibleRoles(principal:AccessPrincipal, centerInput:unknown):Promise<Array<{id:string;displayName:string}>> {
    await this.authorize(principal,centerInput,true);
    const rows=await this.db.prepare(`SELECT r.id,r.role_key,r.display_name,r.status,
      json_group_array(p.permission_key) permission_keys
      FROM access_roles r JOIN access_role_permissions rp ON rp.role_id=r.id
      JOIN access_permissions p ON p.id=rp.permission_id
      WHERE r.status='active' AND r.role_key<>'founder'
      GROUP BY r.id,r.role_key,r.display_name,r.status ORDER BY r.display_name,r.id`).all<{id:string;role_key:string;display_name:string;status:string;permission_keys:string}>();
    return rows.results.flatMap(row=>{
      const keys:unknown=JSON.parse(row.permission_keys);
      if(!isCanonicalId(row.id)||!Array.isArray(keys)||!keys.every((key:unknown):key is string=>typeof key==="string")) return [];
      return eligibleRegistrationStaffRole({roleKey:row.role_key,status:row.status,permissionKeys:keys})?[{id:row.id,displayName:row.display_name}]:[];
    });
  }

  async requireStaffAssignment(centerId:CenterId, assignments:readonly StaffAccessAssignmentInput[], existingStaffMemberId?:string):Promise<readonly string[]> {
    // No linking/changing existing Access user, no multiple roles and no arbitrary global grants.
    if(existingStaffMemberId || assignments.length!==1) denied();
    const a=assignments[0]!;
    if(a.scopeType!=="CENTER" || a.scopeId!==centerId || !isCanonicalId(a.roleId)) denied();
    const role=await this.db.prepare("SELECT role_key,status FROM access_roles WHERE id=?").bind(a.roleId).first<{role_key:string;status:string}>();
    if(!role) denied();
    const permissions=await this.db.prepare(`SELECT p.permission_key FROM access_role_permissions rp
      JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key`).bind(a.roleId).all<{permission_key:string}>();
    const keys=permissions.results.map(p=>p.permission_key);
    if(!eligibleRegistrationStaffRole({roleKey:role.role_key,status:role.status,permissionKeys:keys})) denied();
    return keys;
  }
}