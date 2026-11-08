/** PAP-1518 / PAP-1491 SPEC-UNLOCK S2: Core-only, read-only grant evidence.
 * This is not a Grant writer or a substitute for a verified Manager principal.
 * No caller-supplied Student Path, Center timezone or role value is trusted.
 */
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";

export interface VerifiedStudentSpecialtyGrantScope {
  centerId: string;
  studentId: string;
  specialtyId: string;
  pathProgramId: string;
  currentLocalDate: string;
  prerequisiteSpecialtyIds: string[];
}

function deny(reason: string): never {
  throw new DomainError({
    code: ErrorCode.AccessPermissionDenied,
    message: reason,
    category: "forbidden",
    httpStatus: 403,
  });
}

function localDate(now: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(now);
    const part = (key: string) => parts.find(item => item.type === key)?.value;
    const year = part("year"), month = part("month"), day = part("day");
    if (!year || !month || !day) throw new RangeError("Date parts unavailable");
    return `${year}-${month}-${day}`;
  } catch {
    throw new DomainError({
      code: ErrorCode.DatabaseUnavailable, message: "SPECIALTY_GRANT_CENTER_TIMEZONE_INVALID",
      category: "infrastructure", httpStatus: 503,
    });
  }
}

/** Requires a live Core AccessService and an authenticated AccessPrincipal.
 * The returned context is usable only as input to the pure grant-admission
 * policy and later authorized writer. It does not create or grant anything.
 */
export async function readVerifiedStudentSpecialtyGrantScope(
  db: D1Database,
  access: AccessService,
  principal: AccessPrincipal,
  input: { centerId: string; studentId: string; specialtyId: string },
  clock: () => Date = () => new Date(),
): Promise<VerifiedStudentSpecialtyGrantScope> {
  if (![input.centerId, input.studentId, input.specialtyId].every(isCanonicalId)) {
    throw new DomainError({
      code: ErrorCode.InvalidInput, message: "SPECIALTY_GRANT_CANONICAL_IDS_REQUIRED",
      category: "validation", httpStatus: 400,
    });
  }
  const centerId = parseCanonicalId<"center">(input.centerId);
  await access.authorizeSurfaceEntry(principal, "BO");
  await access.authorizeSurface(principal, "BO", { centerId });
  await access.authorize(principal, "student.specialty_grant.manage", { centerId });

  const center = await db.prepare(
    "SELECT time_zone timeZone FROM centers WHERE id=? AND status='active'",
  ).bind(centerId).first<{ timeZone: string }>();
  if (!center) deny("SPECIALTY_GRANT_CENTER_INACTIVE_OR_UNKNOWN");
  const now = clock();
  const asOf = now.toISOString();
  const today = localDate(now, center.timeZone);

  // Permission alone is insufficient: Founder/Staff/another-Center actors
  // must not become BO Managers merely because they hold other BO grants.
  const manager = await db.prepare(
    "SELECT 1 ok FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id " +
    "WHERE a.user_id=? AND a.scope_type='CENTER' AND a.scope_id=? " +
    "AND a.status='active' AND a.effective_from<=? " +
    "AND (a.effective_until IS NULL OR a.effective_until>?) " +
    "AND r.role_type='system' AND r.role_key='manager' AND r.status='active' LIMIT 1",
  ).bind(principal.userId, centerId, asOf, asOf).first<{ ok: number }>();
  if (!manager) deny("SPECIALTY_GRANT_MANAGER_CENTER_REQUIRED");

  const target = await db.prepare(
    "SELECT s.status studentStatus, sp.status specialtyStatus, " +
    "sp.path_program_id pathProgramId FROM student_profiles s " +
    "JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=? " +
    "JOIN learning_specialties_v2 sp ON sp.id=? WHERE s.id=?",
  ).bind(centerId, input.specialtyId, input.studentId).first<{
    studentStatus: string; specialtyStatus: string; pathProgramId: string;
  }>();
  if (!target || target.studentStatus !== "ACTIVE" || target.specialtyStatus !== "ACTIVE") {
    deny("SPECIALTY_GRANT_STUDENT_OR_SPECIALTY_NOT_ACTIVE");
  }

  // A Student can study multiple Paths. Bind the requested Specialty Path to
  // an actual active same-Center enrollment; never pick a client-supplied Path.
  const enrollment = await db.prepare(
    "SELECT 1 ok FROM subscriptions sub JOIN enrollments e ON e.subscription_id=sub.id " +
    "JOIN running_classes rc ON rc.id=e.running_class_id " +
    "WHERE sub.student_profile_id=? AND sub.path_program_id=? " +
    "AND sub.lifecycle='ACTIVE' AND sub.service_starts_on<=? " +
    "AND e.effective_from_local_date<=? " +
    "AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>?) " +
    "AND rc.center_id=? AND rc.path_program_id=? AND rc.status='ACTIVE' LIMIT 1",
  ).bind(input.studentId, target.pathProgramId, today, today, today,
    centerId, target.pathProgramId).first<{ ok: number }>();
  if (!enrollment) deny("SPECIALTY_GRANT_ACTIVE_SAME_PATH_ENROLLMENT_REQUIRED");

  const prerequisites = await db.prepare(
    "SELECT prerequisite_specialty_id id FROM learning_specialty_v2_prerequisites " +
    "WHERE specialty_id=? ORDER BY prerequisite_specialty_id",
  ).bind(input.specialtyId).all<{ id: string }>();
  return {
    centerId, studentId: input.studentId, specialtyId: input.specialtyId,
    pathProgramId: target.pathProgramId, currentLocalDate: today,
    prerequisiteSpecialtyIds: prerequisites.results.map(row => row.id),
  };
}
