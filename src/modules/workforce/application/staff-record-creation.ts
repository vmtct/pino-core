import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { StaffProfileInput } from "./staff-records-service";
import { normalizePersonMobile, preparePersonBootstrap } from "../../identity/application/person-actor-bootstrap";

export interface PreparedStaffRecordCreation {
  staffMemberId: CanonicalId<"staff_member">;
  statements: D1PreparedStatement[];
}

/** Workforce-owned validation, normalization, persistence, and audit preparation. */
export function prepareStaffRecordCreation(
  db: D1Database,
  context: RequestContext,
  principal: AccessPrincipal,
  input: { displayLabel: string; personBootstrap?: boolean } & StaffProfileInput,
  staffMemberId: CanonicalId<"staff_member">,
  at: string,
  initialStatus: "active" | "inactive" = "active",
): PreparedStaffRecordCreation {
  const values = normalizeProfile(input);
  const displayLabel = required(input.displayLabel);
  const person = input.personBootstrap === false ? null : preparePersonBootstrap(
    db,
    context,
    { kind: "STAFF", actorId: staffMemberId },
    at,
    normalizePersonMobile(input.mobile),
    { fullName: displayLabel },
  );
  return {
    staffMemberId,
    statements: [
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,employment_type,department,role_label,date_of_birth,gender,government_id,government_id_issue_date,government_id_issue_place,legal_address,start_date,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(staffMemberId, displayLabel, initialStatus, values[0], ...values.slice(2), at, at),
      ...(person?.statements ?? []),
      new AuditRepository(db).prepareAppend(createAuditEvent(
        context,
        "WORKFORCE_STAFF_CREATED",
        "staff_member",
        staffMemberId,
        person ? { personId: person.personId } : {},
        { type: "user", id: principal.userId },
        at,
      )),
    ],
  };
}

const RECOVERY_EMAIL_MATCH = `lower(trim(email))=? AND NOT EXISTS (
  SELECT 1 FROM workforce_staff_members other WHERE other.id<>? AND lower(trim(other.email))=?
)`;

export async function requireActiveStaffMember(db: D1Database, staffMemberId: CanonicalId<"staff_member">, recoveryEmail?: string): Promise<void> {
  if (recoveryEmail !== undefined) {
    const match = await db.prepare(`SELECT 1 FROM workforce_staff_members WHERE id=? AND status='active' AND ${RECOVERY_EMAIL_MATCH}`)
      .bind(staffMemberId, recoveryEmail, staffMemberId, recoveryEmail).first();
    if (!match) throw new Error("WORKFORCE_RECOVERY_EMAIL_MISMATCH");
    return;
  }
  const row = await db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`).bind(staffMemberId).first<{ status: string }>();
  if (!row) throw new Error("WORKFORCE_STAFF_MEMBER_NOT_FOUND");
  if (row.status !== "active") throw new Error("WORKFORCE_STAFF_MEMBER_INACTIVE");
}

/**
 * Workforce-owned commit-time assertion. While the canonical StaffMember exists and is
 * active, the SELECT yields no row and this statement is a no-op. If that precondition
 * became false after preflight (inactive or missing), it attempts an intentionally invalid
 * Workforce status value so the surrounding D1 batch aborts before Access state can commit.
 */
export function prepareActiveStaffMemberCommitGuard(
  db: D1Database,
  staffMemberId: CanonicalId<"staff_member">,
  recoveryEmail?: string,
): D1PreparedStatement {
  if (recoveryEmail !== undefined) {
    return db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at)
      SELECT ?,'Staff recovery commit guard','__commit_guard_failure__','',''
      WHERE NOT EXISTS (
        SELECT 1 FROM workforce_staff_members WHERE id=? AND status='active' AND ${RECOVERY_EMAIL_MATCH}
      )`).bind(staffMemberId, staffMemberId, recoveryEmail, staffMemberId, recoveryEmail);
  }
  return db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at)
    SELECT ?,'Staff onboarding commit guard','__commit_guard_failure__','',''
    WHERE NOT EXISTS (
      SELECT 1 FROM workforce_staff_members WHERE id=? AND status='active'
    )`)
    .bind(staffMemberId, staffMemberId);
}

function normalizeProfile(input: StaffProfileInput): unknown[] {
  return [optional(input.email), optional(input.mobile), optional(input.employmentType), optional(input.department), optional(input.roleLabel), optional(input.dateOfBirth), optional(input.gender), optional(input.governmentId), optional(input.governmentIdIssueDate), optional(input.governmentIdIssuePlace), optional(input.legalAddress), optional(input.startDate)];
}

function required(value: unknown): string {
  if (typeof value !== "string") invalid();
  const result = value.trim();
  if (!result || result.length > 160) invalid();
  return result;
}

function optional(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") invalid();
  return value.trim() || null;
}

function invalid(): never {
  throw new DomainError({ code: ErrorCode.WorkforceStaffInvalidInput, message: "Staff input is invalid", category: "validation", httpStatus: 400 });
}
