// PAP-2445: shared predicates only; callers must authorize reads and writes independently.
import type { PersonAccountRole } from './person-account-picker';

export const PERSON_VISIBLE_ACTORS_CTE = `WITH scope AS (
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
    )`;

export function personActorVisibilityBindings(centerId: string, readableRoles: ReadonlySet<PersonAccountRole>, includeInheritedParentScope: boolean, now: Date) {
  const localDate = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const enabled = (role: PersonAccountRole) => Number(readableRoles.has(role));
  return [now.toISOString(), localDate, centerId, enabled('Student'), enabled('Parent'), Number(includeInheritedParentScope), enabled('Guest'), enabled('Staff')];
}
