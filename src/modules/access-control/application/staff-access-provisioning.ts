import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessPrincipal, AccessScopeType } from "../domain/types";
import { AccessRepository } from "../infrastructure/d1/access-repository";

export interface StaffAccessAssignmentInput {
  roleId: CanonicalId<"access_role">;
  scopeType: AccessScopeType;
  scopeId: CanonicalId | null;
  effectiveFrom?: string;
  effectiveUntil?: string | null;
}

export interface StaffAccessIds {
  userId: CanonicalId<"access_user">;
  assignmentIds: CanonicalId<"access_role_assignment">[];
}

export interface PreparedStaffAccessProvisioning extends StaffAccessIds {
  normalizedEmail: string;
  statements: D1PreparedStatement[];
}

export async function prepareExistingStaffAccessLinking(
  db: D1Database,
  context: RequestContext,
  principal: AccessPrincipal,
  input: { staffMemberId: CanonicalId<"staff_member">; email: string; assignments: StaffAccessAssignmentInput[] },
  assignmentIds: CanonicalId<"access_role_assignment">[],
  at: string,
): Promise<{ userId: CanonicalId<"access_user">; assignmentIds: CanonicalId<"access_role_assignment">[]; normalizedEmail: string; statements: D1PreparedStatement[] }> {
  if (input.assignments.length === 0) fail(ErrorCode.WorkforceStaffAccessRoleRequired, "At least one explicit role is required", 400, "validation");
  if (assignmentIds.length !== input.assignments.length) fail(ErrorCode.Internal, "Canonical assignment allocation is incomplete", 500, "internal");
  const normalizedEmail = normalizeStaffAccessEmail(input.email);
  const users = await db.prepare(`SELECT DISTINCT user_id FROM (
    SELECT user_id FROM access_staff_password_credentials WHERE login_identifier=?
    UNION SELECT user_id FROM access_user_external_identities WHERE normalized_email=?
  )`).bind(normalizedEmail, normalizedEmail).all<{ user_id: string }>();
  if (users.results.length !== 1) fail(ErrorCode.WorkforceStaffAccessEmailConflict, users.results.length === 0 ? "Existing Access user was not found for this email" : "Access email resolves to multiple users", 409, "conflict");
  const userId = users.results[0]!.user_id as CanonicalId<"access_user">;
  const user = await db.prepare(`SELECT staff_member_id,status FROM access_users WHERE id=?`).bind(userId).first<{ staff_member_id: string | null; status: string }>();
  if (!user || user.status !== "active") fail(ErrorCode.WorkforceStaffAccessLinkConflict, "Existing Access user is not active", 409, "conflict");
  if (user.staff_member_id && user.staff_member_id !== input.staffMemberId) fail(ErrorCode.WorkforceStaffAccessLinkConflict, "Access user is already linked to another StaffMember", 409, "conflict");
  const staff = await db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`).bind(input.staffMemberId).first<{ status: string }>();
  if (!staff) fail(ErrorCode.WorkforceStaffMemberNotFound, "StaffMember not found", 404, "not_found");
  if (staff.status !== "active") fail(ErrorCode.WorkforceStaffAccessLinkConflict, "StaffMember must be active before Access can be linked", 409, "conflict");
  const other = await db.prepare(`SELECT id FROM access_users WHERE staff_member_id=? AND id<>? LIMIT 1`).bind(input.staffMemberId, userId).first<{ id: string }>();
  if (other) fail(ErrorCode.WorkforceStaffAccessLinkConflict, "StaffMember is already linked to another Access User", 409, "conflict");

  const repository = new AccessRepository(db);
  const normalizedAssignments: Array<StaffAccessAssignmentInput & { effectiveFrom: string; effectiveUntil: string | null }> = [];
  const unique = new Set<string>();
  for (const assignment of input.assignments) {
    validateScope(assignment.scopeType, assignment.scopeId);
    const role = await repository.getRole(assignment.roleId);
    if (!role) fail(ErrorCode.WorkforceStaffAccessRoleNotFound, "Role not found", 404, "not_found");
    if (role.status !== "active") fail(ErrorCode.WorkforceStaffAccessRoleInactive, "Role is inactive", 409, "conflict");
    if (role.roleKey === "founder") fail(ErrorCode.AccessProtectedFounder, "Founder authority cannot be assigned through staff onboarding", 403, "forbidden");
    const effectiveFrom = assignment.effectiveFrom === undefined ? at : canonicalInstant(assignment.effectiveFrom, "effectiveFrom");
    const effectiveUntil = assignment.effectiveUntil === undefined || assignment.effectiveUntil === null ? null : canonicalInstant(assignment.effectiveUntil, "effectiveUntil");
    if (effectiveUntil !== null && effectiveUntil <= effectiveFrom) invalid("effectiveUntil must be later than effectiveFrom");
    const key = `${assignment.roleId}:${assignment.scopeType}:${assignment.scopeId ?? ""}`;
    if (unique.has(key)) invalid("Duplicate role/scope assignments are not allowed");
    unique.add(key);
    normalizedAssignments.push({ ...assignment, effectiveFrom, effectiveUntil });
  }
  const audit = new AuditRepository(db);
  const statements: D1PreparedStatement[] = [
    db.prepare(`UPDATE access_users SET staff_member_id=?,updated_at=? WHERE id=? AND (staff_member_id IS NULL OR staff_member_id=?)`).bind(input.staffMemberId, at, userId, input.staffMemberId),
    audit.prepareAppend(createAuditEvent(context, "ACCESS_USER_STAFF_MEMBER_LINKED", "access_user", userId, { staffMemberId: input.staffMemberId, staffMemberActive: true, source: "STAFF_REGISTRATION_REVIEW" }, { type: "user", id: principal.userId }, at)),
  ];
  normalizedAssignments.forEach((assignment, index) => {
    const assignmentId = assignmentIds[index]!;
    statements.push(
      db.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id)
        VALUES(?,(SELECT id FROM access_users WHERE id=? AND staff_member_id=?),(SELECT id FROM access_roles WHERE id=? AND status='active' AND role_key<>'founder'),?,?,?,?,'active',?,?,NULL,NULL)`)
        .bind(assignmentId, userId, input.staffMemberId, assignment.roleId, assignment.scopeType, assignment.scopeId, assignment.effectiveFrom, assignment.effectiveUntil, at, principal.userId),
      audit.prepareAppend(createAuditEvent(context, "ACCESS_ROLE_ASSIGNED", "access_role_assignment", assignmentId, { userId, roleId: assignment.roleId, scopeType: assignment.scopeType, scopeId: assignment.scopeId }, { type: "user", id: principal.userId }, at)),
    );
  });
  return { userId, assignmentIds, normalizedEmail, statements };
}

/** Access-owned validation and persistence/audit preparation for composed onboarding. */
export async function prepareStaffAccessProvisioning(
  db: D1Database,
  context: RequestContext,
  principal: AccessPrincipal,
  input: {
    staffMemberId: CanonicalId<"staff_member">;
    email: string;
    assignments: StaffAccessAssignmentInput[];
  },
  ids: StaffAccessIds,
  at: string,
): Promise<PreparedStaffAccessProvisioning> {
  if (input.assignments.length === 0) fail(ErrorCode.WorkforceStaffAccessRoleRequired, "At least one explicit role is required", 400, "validation");
  if (ids.assignmentIds.length !== input.assignments.length) fail(ErrorCode.Internal, "Canonical assignment allocation is incomplete", 500, "internal");
  const normalizedEmail = normalizeStaffAccessEmail(input.email);
  const repository = new AccessRepository(db);
  const existingCredential = await db.prepare(`SELECT user_id FROM access_staff_password_credentials WHERE login_identifier=? LIMIT 1`).bind(normalizedEmail).first<{ user_id: string }>();
  if (existingCredential) fail(ErrorCode.WorkforceStaffAccessEmailConflict, "Access email already exists", 409, "conflict");
  const linked = await db.prepare(`SELECT id FROM access_users WHERE staff_member_id=? LIMIT 1`).bind(input.staffMemberId).first<{ id: string }>();
  if (linked) fail(ErrorCode.WorkforceStaffAccessLinkConflict, "StaffMember is already linked to an Access User", 409, "conflict");

  const normalizedAssignments: Array<StaffAccessAssignmentInput & { effectiveFrom: string; effectiveUntil: string | null }> = [];
  const unique = new Set<string>();
  for (const assignment of input.assignments) {
    validateScope(assignment.scopeType, assignment.scopeId);
    const role = await repository.getRole(assignment.roleId);
    if (!role) fail(ErrorCode.WorkforceStaffAccessRoleNotFound, "Role not found", 404, "not_found");
    if (role.status !== "active") fail(ErrorCode.WorkforceStaffAccessRoleInactive, "Role is inactive", 409, "conflict");
    if (role.roleKey === "founder") fail(ErrorCode.AccessProtectedFounder, "Founder authority cannot be assigned through staff onboarding", 403, "forbidden");
    const effectiveFrom = assignment.effectiveFrom === undefined ? at : canonicalInstant(assignment.effectiveFrom, "effectiveFrom");
    const effectiveUntil = assignment.effectiveUntil === undefined || assignment.effectiveUntil === null ? null : canonicalInstant(assignment.effectiveUntil, "effectiveUntil");
    if (effectiveUntil !== null && effectiveUntil <= effectiveFrom) invalid("effectiveUntil must be later than effectiveFrom");
    const key = `${assignment.roleId}:${assignment.scopeType}:${assignment.scopeId ?? ""}`;
    if (unique.has(key)) invalid("Duplicate role/scope assignments are not allowed");
    unique.add(key);
    normalizedAssignments.push({ ...assignment, effectiveFrom, effectiveUntil });
  }

  const audit = new AuditRepository(db);
  const statements: D1PreparedStatement[] = [
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
      .bind(ids.userId, input.staffMemberId, at, at),
    audit.prepareAppend(createAuditEvent(context, "ACCESS_USER_CREATED", "access_user", ids.userId, {}, { type: "user", id: principal.userId }, at)),
    audit.prepareAppend(createAuditEvent(context, "ACCESS_USER_STAFF_MEMBER_LINKED", "access_user", ids.userId, { staffMemberId: input.staffMemberId, staffMemberActive: true }, { type: "user", id: principal.userId }, at)),
  ];
  normalizedAssignments.forEach((assignment, index) => {
    const assignmentId = ids.assignmentIds[index]!;
    statements.push(
      // Re-assert active/non-Founder role state at commit time. The subquery yields
      // NULL if the role was archived/protected after preflight; role_id is NOT NULL,
      // so D1 aborts the entire batch including audits and the success receipt.
      db.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id)
        VALUES(?,?,(SELECT id FROM access_roles WHERE id=? AND status='active' AND role_key<>'founder'),?,?,?,?,'active',?,?,NULL,NULL)`)
        .bind(assignmentId, ids.userId, assignment.roleId, assignment.scopeType, assignment.scopeId, assignment.effectiveFrom, assignment.effectiveUntil, at, principal.userId),
      audit.prepareAppend(createAuditEvent(context, "ACCESS_ROLE_ASSIGNED", "access_role_assignment", assignmentId, { userId: ids.userId, roleId: assignment.roleId, scopeType: assignment.scopeType, scopeId: assignment.scopeId }, { type: "user", id: principal.userId }, at)),
    );
  });
  return { ...ids, normalizedEmail, statements };
}

export function staffAccessScopeResource(scopeType: AccessScopeType, scopeId: CanonicalId | null): Record<string, CanonicalId> {
  validateScope(scopeType, scopeId);
  if (scopeType === "GLOBAL") return {};
  if (scopeType === "CENTER") return { centerId: scopeId! };
  if (scopeType === "PATH") return { pathId: scopeId! };
  return { runningClassId: scopeId! };
}

export function normalizeStaffAccessEmail(value: unknown): string {
  if (typeof value !== "string") invalid("A valid email is required");
  const normalized = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 320) invalid("A valid email is required");
  return normalized;
}

function validateScope(scopeType: AccessScopeType, scopeId: CanonicalId | null): void {
  if (!(["GLOBAL", "CENTER", "PATH", "RUNNING_CLASS"] as const).includes(scopeType)) invalid("Invalid role scope");
  if (scopeType === "GLOBAL" && scopeId !== null) invalid("GLOBAL assignments must not have a scopeId");
  if (scopeType !== "GLOBAL" && scopeId === null) invalid(`${scopeType} assignments require a canonical scopeId`);
}

function canonicalInstant(value: string, name: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) invalid(`${name} must use canonical UTC ISO format`);
  return value;
}

function invalid(message: string): never { fail(ErrorCode.InvalidInput, message, 400, "validation"); }
function fail(code: (typeof ErrorCode)[keyof typeof ErrorCode], message: string, httpStatus: number, category: "validation" | "conflict" | "not_found" | "forbidden" | "internal"): never {
  throw new DomainError({ code, message, httpStatus, category });
}
