import type { ParentUserId } from "../domain/parent-user";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

/**
 * PAP-1549 / SCH-PARENTS-GUARDIANS.
 * SQL guard must be evaluated INSIDE the same D1.batch transaction as Contact
 * Add/Retire. The read-only preflight alone is vulnerable to link/Center drift.
 *
 * Caller authorization is a separate server-side BO surface+permission check;
 * this helper proves only that the Parent is visible in the selected Center.
 * Do not reuse this temporal-Guardian SQL after PAP-1552 current-only cutover
 * without updating its contract and test fixtures.
 */
export function currentParentCenterSql(
  parentUserId: ParentUserId,
  centerId: CanonicalId<"center">,
  now: Date,
): {sql: string; binds: unknown[]} {
  const at = now.toISOString();
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const sql =
    "EXISTS(SELECT 1 FROM guardian_relationships gr " +
    "JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE' " +
    "JOIN centers cc ON cc.id=? AND cc.status='active' " +
    "WHERE gr.parent_user_id=? AND gr.status='ACTIVE' " +
    "AND gr.effective_from<=? AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?) " +
    "AND (EXISTS(SELECT 1 FROM student_center_affiliations a " +
      "WHERE a.student_profile_id=sp.id AND a.center_id=cc.id) " +
    "OR EXISTS(SELECT 1 FROM subscriptions sb " +
      "JOIN enrollments en ON en.subscription_id=sb.id " +
      "JOIN running_classes rc ON rc.id=en.running_class_id " +
      "WHERE sb.student_profile_id=sp.id AND sb.lifecycle='ACTIVE' " +
      "AND en.effective_from_local_date<=? " +
      "AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) " +
      "AND rc.center_id=cc.id)))";
  return {sql, binds:[centerId,parentUserId,at,at,localDate,localDate]};
}
