import type { ParentUserId } from "../domain/parent-user";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

/**
 * PAP-1549 / SCH-PARENTS-GUARDIANS — future PAP-1552 MIG-TBD current-only Center guard (ordinal allocated just-in-time).
 *
 * NOT WIRED into Contact Add/Retire or deployed. This expression must replace
 * the old temporal guard only in the coordinated PAP-1548/PAP-1552 cutover.
 * It is evaluated inside the same D1.batch as the conditional Contact writer.
 * Authentication, explicit Contact permission and PII rules are independently
 * enforced by the calling BO/Core transport; this only proves Parent visibility
 * through a current Guardian relationship in the selected active Center.
 */
export function currentOnlyParentCenterSql(
  parentUserId: ParentUserId,
  centerId: CanonicalId<"center">,
  now: Date,
): {sql: string; binds: string[]} {
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const sql =
    "EXISTS(SELECT 1 FROM guardian_relationships gr " +
    "JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE' " +
    "JOIN centers cc ON cc.id=? AND cc.status='active' " +
    "WHERE gr.parent_user_id=? " +
    "AND (EXISTS(SELECT 1 FROM student_center_affiliations a " +
      "WHERE a.student_profile_id=sp.id AND a.center_id=cc.id) " +
    "OR EXISTS(SELECT 1 FROM subscriptions sb " +
      "JOIN enrollments en ON en.subscription_id=sb.id " +
      "JOIN running_classes rc ON rc.id=en.running_class_id " +
      "WHERE sb.student_profile_id=sp.id AND sb.lifecycle='ACTIVE' " +
      "AND en.effective_from_local_date<=? " +
      "AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) " +
      "AND rc.center_id=cc.id)))";
  return {sql, binds:[centerId,parentUserId,localDate,localDate]};
}
