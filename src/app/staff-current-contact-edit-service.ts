import type { RequestContext } from "./request-context";
import type { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { normalizeStaffAccessEmail } from "../modules/access-control/application/staff-access-provisioning";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";

type Authority = Pick<AccessService, "validatePrincipal" | "authorizeSurface" | "authorize">;
type ContactField = "email" | "currentAddress";
type Edit = { field: ContactField; expectedStaffUpdatedAt: string; expectedValue: string | null; value: string | null };
type Snapshot = { current_value: string | null; updated_at: string; membership_id: string; membership_version: number };
export type StaffContactEditReceipt = {
  staffMemberId: CanonicalId<"staff_member">; selectedCenterId: CanonicalId<"center">;
  field: ContactField; staffUpdatedAt: string; changed: boolean;
};
const PERMISSIONS = ["team.bo.access", "staff.record.view", "staff.record.update"] as const;
function invalid(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Invalid Staff contact correction", category: "validation", httpStatus: 400 });
}
function denied(): never {
  throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Staff contact correction is outside the authorized record context", category: "forbidden", httpStatus: 403 });
}
function conflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Staff contact changed or could not be verified; reload", category: "conflict", httpStatus: 409 });
}
function unavailable(): never {
  throw new DomainError({ code: ErrorCode.DatabaseUnavailable, message: "Staff contact correction storage unavailable", category: "infrastructure", httpStatus: 503 });
}
const nullable = (value: unknown): value is string | null => value === null || typeof value === "string";
export function normalizeStaffContactEdit(input: unknown): Edit {
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
  const row = input as Record<string, unknown>;
  const keys = ["field", "expectedStaffUpdatedAt", "expectedValue", "value"];
  if (Object.keys(row).length !== keys.length || keys.some(key => !Object.hasOwn(row, key)) ||
      (row.field !== "email" && row.field !== "currentAddress") ||
      typeof row.expectedStaffUpdatedAt !== "string" || row.expectedStaffUpdatedAt.length > 64 ||
      !Number.isFinite(Date.parse(row.expectedStaffUpdatedAt)) || !nullable(row.expectedValue) ||
      (row.expectedValue !== null && row.expectedValue.length > 4096)) return invalid();
  let value: string | null;
  if (row.field === "email") value = normalizeStaffAccessEmail(row.value);
  else {
    if (!nullable(row.value) || (row.value !== null && row.value.trim().length > 500)) return invalid();
    value = row.value?.trim() || null;
  }
  return { field: row.field, expectedStaffUpdatedAt: row.expectedStaffUpdatedAt, expectedValue: row.expectedValue, value };
}

/** PAP-2488: current Staff-owned contact correction only. Never writes original submissions,
 * Access identity, Person demographics, assignments, credentials, bank or document records.
 * Explicit expected timestamp + exact old value, membership and commit-time authority guard.
 */
export class StaffCurrentContactEditService {
  constructor(private readonly db: D1Database, private readonly access: Authority, private readonly clock: () => Date = () => new Date()) {}

  async update(context: RequestContext, principal: AccessPrincipal, staffInput: unknown, centerInput: unknown, input: unknown): Promise<StaffContactEditReceipt> {
    if (context.environment !== "staging" && context.environment !== "development")
      throw new DomainError({ code: ErrorCode.NotFound, message: "Staff contact correction is unavailable", category: "not_found", httpStatus: 404 });
    if (typeof staffInput !== "string" || !isCanonicalId(staffInput) || typeof centerInput !== "string" || !isCanonicalId(centerInput)) invalid();
    if (principal.externalProvider === "support") denied();
    const staffMemberId = parseCanonicalId<"staff_member">(staffInput), selectedCenterId = parseCanonicalId<"center">(centerInput);
    const edit = normalizeStaffContactEdit(input);
    const resource = { centerId: selectedCenterId, targetStaffMemberId: staffMemberId };
    const authorize = async () => {
      await this.access.validatePrincipal(principal);
      await this.access.authorizeSurface(principal, "BO", { centerId: selectedCenterId });
      await this.access.authorize(principal, "staff.record.view", resource);
      await this.access.authorize(principal, "staff.record.update", resource);
    };
    const column = edit.field === "email" ? "email" : "legal_address";
    const read = async () => {
      const row = await this.db.prepare("SELECT w." + column + " current_value,w.updated_at,m.id membership_id,m.version membership_version " +
        "FROM workforce_staff_members w JOIN workforce_staff_center_memberships m ON m.staff_member_id=w.id AND m.status='ACTIVE' " +
        "JOIN centers c ON c.id=m.center_id AND c.status='active' WHERE w.id=? AND w.status='active' AND c.id=?")
        .bind(staffMemberId, selectedCenterId).first<Snapshot>();
      if (!row) denied();
      if (!nullable(row.current_value) || typeof row.updated_at !== "string" || !Number.isFinite(Date.parse(row.updated_at)) ||
          !isCanonicalId(row.membership_id) || !Number.isSafeInteger(row.membership_version) || row.membership_version < 1) conflict();
      return row;
    };
    await authorize();
    const current = await read();
    if (current.updated_at !== edit.expectedStaffUpdatedAt || current.current_value !== edit.expectedValue) conflict();
    await authorize();
    if (edit.value === current.current_value) {
      if (JSON.stringify(current) !== JSON.stringify(await read())) conflict();
      await authorize();
      return { staffMemberId, selectedCenterId, field: edit.field, staffUpdatedAt: current.updated_at, changed: false };
    }
    const now = this.clock().getTime();
    if (!Number.isFinite(now)) unavailable();
    const at = new Date(Math.max(now, Date.parse(current.updated_at) + 1)).toISOString();
    // Actual AccessService semantics for this exact resource: GLOBAL or selected CENTER
    // grants only, including the existing implicit system Founder role. No new grants.
    const authorityGuard = this.db.prepare(`SELECT CASE WHEN EXISTS (
      SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active' AND u.staff_member_id IS ?
      AND (
        EXISTS (SELECT 1 FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id
          WHERE a.user_id=u.id AND a.status='active' AND r.status='active'
            AND r.role_key='founder' AND r.role_type='system'
            AND ((a.scope_type='GLOBAL' AND a.scope_id IS NULL) OR (a.scope_type='CENTER' AND a.scope_id=?))
            AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')))
        OR (SELECT COUNT(DISTINCT p.permission_key) FROM access_role_assignments a
          JOIN access_roles r ON r.id=a.role_id AND r.status='active'
          JOIN access_role_permissions rp ON rp.role_id=r.id
          JOIN access_permissions p ON p.id=rp.permission_id
          WHERE a.user_id=u.id AND a.status='active'
            AND ((a.scope_type='GLOBAL' AND a.scope_id IS NULL) OR (a.scope_type='CENTER' AND a.scope_id=?))
            AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            AND p.permission_key IN (?,?,?))=3
      )) THEN 1 ELSE abs(-9223372036854775808) END AS staff_contact_authority_guard`)
      .bind(principal.userId, principal.staffMemberId, selectedCenterId, selectedCenterId, ...PERMISSIONS);
    const update = this.db.prepare("UPDATE workforce_staff_members SET " + column + "=?,updated_at=? WHERE id=? AND status='active' " +
      "AND updated_at=? AND " + column + " IS ? AND EXISTS (SELECT 1 FROM workforce_staff_center_memberships m JOIN centers c ON c.id=m.center_id " +
      "WHERE m.staff_member_id=workforce_staff_members.id AND m.id=? AND m.version=? AND m.status='ACTIVE' AND c.id=? AND c.status='active')")
      .bind(edit.value, at, staffMemberId, current.updated_at, current.current_value, current.membership_id, current.membership_version, selectedCenterId);
    const changedGuard = this.db.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE abs(-9223372036854775808) END AS staff_contact_cas_guard");
    const event = createAuditEvent(context, "WORKFORCE_STAFF_CURRENT_CONTACT_CORRECTED", "staff_member", staffMemberId,
      { centerId: selectedCenterId, changedFields: [edit.field], previousStaffUpdatedAt: current.updated_at, staffUpdatedAt: at },
      { type: "user", id: principal.userId }, at);
    try {
      await new D1AtomicWriter(this.db).commit([authorityGuard, update, changedGuard, new AuditRepository(this.db).prepareAppend(event)]);
    } catch (cause) {
      await authorize();
      if (/unique|constraint|integer overflow/i.test(String(cause))) conflict();
      unavailable();
    }
    await authorize();
    const verified = await read();
    if (verified.current_value !== edit.value || verified.updated_at !== at ||
        verified.membership_id !== current.membership_id || verified.membership_version !== current.membership_version) conflict();
    return { staffMemberId, selectedCenterId, field: edit.field, staffUpdatedAt: at, changed: true };
  }
}
