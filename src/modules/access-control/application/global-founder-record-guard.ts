// The protected system Founder receives the registered GLOBAL Mission permissions.
// The transport also checks the action-specific permission through AccessService.
export const activeGlobalFounder = `EXISTS (
  SELECT 1
  FROM access_users u
  JOIN access_role_assignments a ON a.user_id = u.id
  JOIN access_roles r ON r.id = a.role_id
  WHERE u.id = ? AND u.status = 'active'
    AND a.status = 'active' AND r.status = 'active'
    AND r.role_key = 'founder' AND r.role_type = 'system'
    AND a.scope_type = 'GLOBAL' AND a.scope_id IS NULL
    AND julianday(a.effective_from) <= julianday('now')
    AND (a.effective_until IS NULL OR julianday(a.effective_until) > julianday('now'))
)`;
