import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { ParentUserId } from "../domain/parent-user";

type Student = {
  id: CanonicalId<"student_profile">;
  displayName: string;
  centers: { id: CanonicalId<"center">; displayName: string }[];
};

export async function listAfterschoolMemberStudents(
  db: D1Database,
  parentId: ParentUserId,
  at: string,
): Promise<Student[]> {
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(at));

  const rows = (await db.prepare(`
    WITH linked_students AS (
      SELECT s.id, s.display_name
      FROM parent_user_identity_view p
      JOIN guardian_relationships g ON g.parent_user_id=p.id
      JOIN student_profile_identity_view s ON s.id=g.student_id
      WHERE p.id=? AND p.status='ACTIVE' AND s.status='ACTIVE' AND g.status='ACTIVE'
        AND g.effective_from<=?
        AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive)
      UNION
      SELECT s.id, s.display_name
      FROM parent_user_identity_view p
      JOIN student_profile_identity_view s ON s.person_id=p.person_id
      WHERE p.id=? AND p.status='ACTIVE' AND p.person_id IS NOT NULL AND s.status='ACTIVE'
    ),
    student_centers AS (
      SELECT student.id AS student_id, affiliation.center_id
      FROM linked_students student
      JOIN student_center_affiliations affiliation ON affiliation.student_profile_id=student.id
      UNION
      SELECT student.id, class.center_id
      FROM linked_students student
      JOIN subscriptions subscription ON subscription.student_profile_id=student.id
      JOIN enrollments enrollment ON enrollment.subscription_id=subscription.id
      JOIN running_classes class ON class.id=enrollment.running_class_id
      WHERE subscription.lifecycle='ACTIVE' AND enrollment.effective_from_local_date<=?
        AND (enrollment.effective_until_exclusive_local_date IS NULL
          OR ?<enrollment.effective_until_exclusive_local_date)
    )
    SELECT student.id AS student_id, student.display_name AS student_name,
      center.id AS center_id, center.display_name AS center_name
    FROM linked_students student
    JOIN student_centers membership ON membership.student_id=student.id
    JOIN centers center ON center.id=membership.center_id AND center.status='active'
    ORDER BY student.display_name, student.id, center.display_name, center.id
  `).bind(parentId, at, at, parentId, localDate, localDate).all<{
    student_id: string;
    student_name: string;
    center_id: string;
    center_name: string;
  }>()).results;

  const students = new Map<string, Student>();
  for (const row of rows) {
    let student = students.get(row.student_id);
    if (!student) {
      student = {
        id: parseCanonicalId<"student_profile">(row.student_id),
        displayName: row.student_name,
        centers: [],
      };
      students.set(row.student_id, student);
    }
    student.centers.push({
      id: parseCanonicalId<"center">(row.center_id),
      displayName: row.center_name,
    });
  }
  return [...students.values()];
}
