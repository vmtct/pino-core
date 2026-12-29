/** PAP-2733: Access-owned SQL predicate for a trusted same-database command.
 * Bind actorId and staffId in that order. It checks only active identity linkage,
 * not action grants, surface entitlement, Center scope or workforce eligibility.
 * Use as a predicate inside the final statement, never as a cached Boolean.
 */
export const ACTIVE_STAFF_IDENTITY_COMMIT_PREDICATE =
 "EXISTS (SELECT 1 FROM access_users WHERE id=? AND staff_member_id=? AND status='active')";
