// PAP-2211 · Person-linked Piner User — internal selected-Center picker projection.
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

type Role = "Student" | "Parent" | "Guest" | "Staff";

interface CandidateRow {
  personId: string;
  displayName: string | null;
  mobileLastFour: string | null;
  student: number;
  parent: number;
  guest: number;
  staff: number;
}

export async function readPersonAccountPickerPage(db: D1Database, input: {
  centerId: CanonicalId<"center">;
  // The transport supplies only scopes authorized for the current principal.
  readableRoles: ReadonlySet<Role>;
  afterPersonId?: CanonicalId<"person">;
  limit: number;
  includeInheritedParentScope: boolean;
  now?: Date;
}) {
  const centerId = parseCanonicalId<"center">(input.centerId);
  const after = input.afterPersonId ? parseCanonicalId<"person">(input.afterPersonId) : "";
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50) {
    throw new RangeError("Person picker page size must be between 1 and 50");
  }
  const enabled = (role: Role) => Number(input.readableRoles.has(role));
  const instant = input.now ?? new Date();
  const now = instant.toISOString();
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(instant);
  const { results } = await db.prepare(`
    WITH scope AS (
      SELECT id, ? AS instant, ? AS local_date FROM centers WHERE id = ? AND status = 'active'
    ), student_links AS (
      SELECT person_id, student_profile_id FROM person_student_profile_links
      UNION ALL
      SELECT person_id, student_profile_id FROM person_student_profile_explicit_links
    ), visible_actors AS (
      SELECT link.person_id, 'Student' AS role, student.display_name AS name
      FROM scope JOIN student_center_affiliations a ON a.center_id = scope.id
      JOIN student_profiles student ON student.id = a.student_profile_id AND student.status = 'ACTIVE'
      JOIN student_links link ON link.student_profile_id = student.id
      WHERE ? = 1
      UNION ALL
      SELECT link.person_id, 'Parent', parent.display_name
      FROM scope
      JOIN parent_users parent ON parent.status = 'ACTIVE'
      JOIN person_parent_user_links link ON link.parent_user_id = parent.id
      WHERE ? = 1 AND (EXISTS (
        SELECT 1 FROM parent_center_affiliations a
        WHERE a.center_id = scope.id AND a.parent_user_id = parent.id AND a.status = 'ACTIVE'
      ) OR (? = 1 AND EXISTS (
        SELECT 1 FROM guardian_relationships guardian
        JOIN student_profiles student ON student.id = guardian.student_id AND student.status = 'ACTIVE'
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
      SELECT guest.person_id, 'Guest', guest.name
      FROM scope JOIN mytime_guest_profiles guest ON guest.center_id = scope.id
      WHERE ? = 1
      UNION ALL
      SELECT link.person_id, 'Staff', staff.display_label
      FROM scope JOIN access_role_assignments a ON a.scope_id = scope.id AND a.scope_type = 'CENTER'
      JOIN access_roles role ON role.id = a.role_id AND role.status = 'active'
      JOIN access_users u ON u.id = a.user_id AND u.status = 'active'
      JOIN workforce_staff_members staff ON staff.id = u.staff_member_id AND upper(staff.status) = 'ACTIVE'
      JOIN person_staff_member_links link ON link.staff_member_id = staff.id
      WHERE ? = 1 AND a.status = 'active' AND a.effective_from <= scope.instant
        AND (a.effective_until IS NULL OR a.effective_until > scope.instant)
    )
    SELECT p.id AS personId,
      coalesce(min(CASE WHEN a.role = 'Student' THEN a.name END),
        min(CASE WHEN a.role = 'Parent' THEN a.name END),
        min(CASE WHEN a.role = 'Guest' THEN a.name END),
        min(CASE WHEN a.role = 'Staff' THEN a.name END)) AS displayName,
      CASE WHEN length(p.mobile) >= 5 THEN substr(p.mobile, -4) END AS mobileLastFour,
      max(a.role = 'Student') AS student, max(a.role = 'Parent') AS parent,
      max(a.role = 'Guest') AS guest, max(a.role = 'Staff') AS staff
    FROM visible_actors a JOIN persons p ON p.id = a.person_id
    WHERE p.id > ?
    GROUP BY p.id
    ORDER BY p.id
    LIMIT ?
  `).bind(now, localDate, centerId, enabled("Student"), enabled("Parent"), Number(input.includeInheritedParentScope), enabled("Guest"), enabled("Staff"),
    after, input.limit + 1).all<CandidateRow>();
  const items = results.slice(0, input.limit).map(row => ({
    personId: parseCanonicalId<"person">(row.personId),
    displayName: row.displayName,
    mobileLastFour: row.mobileLastFour,
    roles: (["Student", "Parent", "Guest", "Staff"] as const).filter(role =>
      ({ Student: row.student, Parent: row.parent, Guest: row.guest, Staff: row.staff })[role] === 1),
  }));
  return { items, nextPersonId: results.length > input.limit ? items.at(-1)?.personId ?? null : null };
}
