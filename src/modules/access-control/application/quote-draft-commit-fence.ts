/** PAP-2733 candidate: commit-time explicit CENTER-scoped Quote draft grant.
 * Not an ACL registry entry, grant or authorization service. Before use, register
 * the exact TOS-only permission with CENTER scope and verify parity with
 * AccessService.authorize and authorizeSurface. No synthetic Founder grant.
 * Compose this with current identity, workforce, recipient, record and CAS
 * predicates in one server-side statement. Bind actor and Center; the database clock prevents stale queued grant proofs.
 */
export const QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE =
 "EXISTS (SELECT 1 FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id " +
 "JOIN access_role_permissions rp ON rp.role_id=r.id JOIN access_permissions p ON p.id=rp.permission_id " +
 "WHERE a.user_id=? AND a.status='active' AND r.status='active' " +
 "AND NOT (r.role_type='system' AND r.role_key='founder') " +
 "AND a.scope_type='CENTER' AND a.scope_id=? AND p.permission_key='quote.operator.draft.manage' " +
 "AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')))";

/** Quote reads require the same explicit Center grant shape, but independently require view. */
export const QUOTE_DRAFT_VIEW_COMMIT_PREDICATE =
 QUOTE_DRAFT_PERMISSION_COMMIT_PREDICATE.replace("'quote.operator.draft.manage'","'quote.operator.view'");
