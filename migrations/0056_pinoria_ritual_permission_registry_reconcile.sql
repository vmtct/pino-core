-- Reconcile the persisted Companion Ritual permission to the canonical source registry.
-- This is intentionally bounded to one known key and does not grant roles or assignments.
UPDATE access_permissions
SET domain = 'pinoria',
    display_label = 'Advance Pinoria Companion materialization',
    description = 'Commit a ready Companion materialization ritual for an authorized learner within Center scope.',
    access_kind = 'mutation',
    surface_applicability = 'TOS',
    allowed_scopes_json = '["GLOBAL","CENTER"]',
    contextual_policy = NULL,
    updated_at = '2026-08-30T00:00:00.000Z'
WHERE permission_key = 'pinoria.companion.ritual'
  AND NOT (
    domain = 'pinoria' AND display_label = 'Advance Pinoria Companion materialization'
    AND description = 'Commit a ready Companion materialization ritual for an authorized learner within Center scope.'
    AND access_kind = 'mutation' AND surface_applicability = 'TOS'
    AND allowed_scopes_json = '["GLOBAL","CENTER"]' AND contextual_policy IS NULL
  );
