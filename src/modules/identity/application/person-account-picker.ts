// PAP-2271 · Core Person Accounts read model and eligibility API.
// Internal selected-Center Person picker. This is a read preflight, never a write authorizer.
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export type PersonAccountRole = "Student" | "Parent" | "Guest" | "Staff";

interface CandidateRow {
  personId: string;
  personVersion: number;
  fullName: string | null;
  mobileLastFour: string | null;
  birthYear: number | null;
  birthMonth: number | null;
  birthDay: number | null;
  birthPrecision: "UNKNOWN" | "YEAR_ONLY" | "YEAR_MONTH" | "FULL_DATE";
  student: number;
  parent: number;
  guest: number;
  staff: number;
}

export function calculatePersonAge(row: Pick<CandidateRow, "birthYear" | "birthMonth" | "birthDay" | "birthPrecision">, localDate: string): number | null {
  if (row.birthPrecision !== "FULL_DATE" || row.birthYear === null || row.birthMonth === null || row.birthDay === null) return null;
  const [year, month, day] = localDate.split("-").map(Number);
  if (!year || !month || !day) return null;
  const years = year - row.birthYear;
  const hasHadBirthday = month > row.birthMonth || (month === row.birthMonth && day >= row.birthDay);
  const age = hasHadBirthday ? years : years - 1;
  return age >= 0 ? age : null;
}

function hoChiMinhDate(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(instant);
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export async function readPersonAccountPickerPage(db: D1Database, input: {
  centerId: CanonicalId<"center">;
  // The transport supplies only scopes authorized for the current principal.
  readableRoles: ReadonlySet<PersonAccountRole>;
  afterPersonId?: CanonicalId<"person">;
  personId?: CanonicalId<"person">;
  accountOnly?: boolean;
  search?: string;
  limit: number;
  includeInheritedParentScope: boolean;
  now?: Date;
}) {
  const centerId = parseCanonicalId<"center">(input.centerId);
  const after = input.afterPersonId ? parseCanonicalId<"person">(input.afterPersonId) : "";
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50) {
    throw new RangeError("Person picker page size must be between 1 and 50");
  }
  const search = (input.search ?? "").trim().replace(/\s+/g, " ");
  if (search.length > 120) throw new RangeError("Person picker search must be at most 120 characters");
  const lastFourSearch = /^[0-9]{4}$/.test(search) ? search : "";
  const enabled = (role: PersonAccountRole) => Number(input.readableRoles.has(role));
  const now = input.now ?? new Date();
  const localDate = hoChiMinhDate(now);
  const instant = now.toISOString();
  const { results } = await db.prepare(`
    WITH scope AS (
      SELECT id, ? AS instant, ? AS local_date FROM centers WHERE id = ? AND status = 'active'
    ), student_links AS (
      SELECT person_id, student_profile_id FROM person_student_profile_links
      UNION ALL
      SELECT person_id, student_profile_id FROM person_student_profile_explicit_links
    ), visible_actors AS (
      SELECT link.person_id, 'Student' AS role
      FROM scope JOIN student_center_affiliations a ON a.center_id = scope.id
      JOIN student_profile_identity_view student ON student.id = a.student_profile_id AND student.status = 'ACTIVE'
      JOIN student_links link ON link.student_profile_id = student.id
      WHERE ? = 1
      UNION ALL
      SELECT link.person_id, 'Parent'
      FROM scope
      JOIN parent_user_identity_view parent ON parent.status = 'ACTIVE'
      JOIN person_parent_user_links link ON link.parent_user_id = parent.id
      WHERE ? = 1 AND (EXISTS (
        SELECT 1 FROM parent_center_affiliations a
        WHERE a.center_id = scope.id AND a.parent_user_id = parent.id AND a.status = 'ACTIVE'
      ) OR (? = 1 AND EXISTS (
        SELECT 1 FROM guardian_relationships guardian
        JOIN student_profile_identity_view student ON student.id = guardian.student_id AND student.status = 'ACTIVE'
        WHERE guardian.parent_user_id = parent.id AND guardian.status = 'ACTIVE'
          AND guardian.effective_from <= scope.instant
          AND (guardian.effective_until_exclusive IS NULL OR guardian.effective_until_exclusive > scope.instant)
          AND (EXISTS (
            SELECT 1 FROM student_center_affiliations a
            WHERE a.student_profile_id = student.id AND a.center_id = scope.id
          ) OR EXISTS (
            SELECT 1 FROM subscriptions subscription
            JOIN enrollments enrollment ON enrollment.subscription_id = subscription.id
            JOIN running_classes class ON class.id = enrollment.running_class_id
            WHERE subscription.student_profile_id = student.id AND subscription.lifecycle = 'ACTIVE'
              AND class.center_id = scope.id
              AND enrollment.effective_from_local_date <= scope.local_date
              AND (enrollment.effective_until_exclusive_local_date IS NULL
                   OR enrollment.effective_until_exclusive_local_date > scope.local_date)
          ))
      )))
      UNION ALL
      SELECT guest.person_id, 'Guest'
      FROM scope JOIN mytime_guest_identity_view guest ON guest.center_id = scope.id
      WHERE ? = 1
      UNION ALL
      SELECT link.person_id, 'Staff'
      FROM scope JOIN access_role_assignments a ON a.scope_id = scope.id AND a.scope_type = 'CENTER'
      JOIN access_roles role ON role.id = a.role_id AND role.status = 'active'
      JOIN access_users u ON u.id = a.user_id AND u.status = 'active'
      JOIN workforce_staff_members staff ON staff.id = u.staff_member_id AND upper(staff.status) = 'ACTIVE'
      JOIN person_staff_member_links link ON link.staff_member_id = staff.id
      WHERE ? = 1 AND a.status = 'active' AND a.effective_from <= scope.instant
        AND (a.effective_until IS NULL OR a.effective_until > scope.instant)
    )
    SELECT p.id AS personId,p.version AS personVersion,p.full_name AS fullName,
      CASE WHEN length(p.mobile) >= 5 THEN substr(p.mobile, -4) END AS mobileLastFour,
      p.birth_year AS birthYear,p.birth_month AS birthMonth,p.birth_day AS birthDay,p.birth_precision AS birthPrecision,
      max(a.role = 'Student') AS student, max(a.role = 'Parent') AS parent,
      max(a.role = 'Guest') AS guest, max(a.role = 'Staff') AS staff
    FROM visible_actors a JOIN persons p ON p.id = a.person_id
    WHERE p.id > ? AND (? IS NULL OR p.id=?) AND (
      ? = 0 OR EXISTS(SELECT 1 FROM person_piner_accounts account WHERE account.person_id=p.id)
    ) AND (
      ? = '' OR instr(lower(coalesce(p.full_name,'')),lower(?)) > 0
      OR (? <> '' AND substr(coalesce(p.mobile,''),-4) = ?)
    )
    GROUP BY p.id,p.full_name,p.mobile,p.birth_year,p.birth_month,p.birth_day,p.birth_precision
    ORDER BY p.id
    LIMIT ?
  `).bind(now.toISOString(), localDate, centerId, enabled("Student"), enabled("Parent"), Number(input.includeInheritedParentScope), enabled("Guest"), enabled("Staff"),
    after, input.personId ?? null, input.personId ?? null, Number(input.accountOnly === true), search, search, lastFourSearch, lastFourSearch, input.limit + 1).all<CandidateRow>();
  const items = results.slice(0, input.limit).map(row => {
    const roles = (["Student", "Parent", "Guest", "Staff"] as const).filter(role =>
      ({ Student: row.student, Parent: row.parent, Guest: row.guest, Staff: row.staff })[role] === 1);
    const age = calculatePersonAge(row, localDate);
    const fullName = row.fullName?.trim() || null;
    return {
      personId: parseCanonicalId<"person">(row.personId),
      personVersion: row.personVersion,
      fullName,
      // Keep the existing field while making Person.fullName the only source.
      displayName: fullName,
      age,
      mobileLastFour: row.mobileLastFour,
      label: `${fullName ?? "—"} - ${age === null ? "—" : `${age}t`} - ${row.mobileLastFour ?? "—"}`,
      roles,
      roleEligibility: roles.some(role => role === "Student" || role === "Parent" || role === "Guest")
        ? "ELIGIBLE_ACTOR_LINK" as const
        : "STAFF_ONLY" as const,
    };
  });
  return { items, nextPersonId: results.length > input.limit ? items.at(-1)?.personId ?? null : null };
}
