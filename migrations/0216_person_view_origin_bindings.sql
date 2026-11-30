-- PAP-2455 MIG-0216: immutable Person VIEW originating session binding.
-- New issue must insert the support row and this binding in one atomic D1 batch.
CREATE TABLE access_person_view_origin_bindings (
  support_session_id TEXT PRIMARY KEY NOT NULL REFERENCES access_person_view_sessions(id) ON DELETE RESTRICT,
  origin_session_id TEXT NOT NULL REFERENCES access_staff_sessions(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  origin_expires_at TEXT NOT NULL CHECK(origin_expires_at IS strftime('%Y-%m-%dT%H:%M:%fZ',origin_expires_at)),
  bound_at TEXT NOT NULL CHECK(bound_at IS strftime('%Y-%m-%dT%H:%M:%fZ',bound_at)),
  environment TEXT NOT NULL CHECK(environment IN ('development','staging','production'))
);
CREATE TRIGGER access_person_view_origin_insert_guard BEFORE INSERT ON access_person_view_origin_bindings
BEGIN
  SELECT RAISE(ABORT,'PERSON_VIEW_ORIGIN_ALREADY_BOUND') WHERE EXISTS(
    SELECT 1 FROM access_person_view_origin_bindings b WHERE b.support_session_id=NEW.support_session_id
  );
  SELECT RAISE(ABORT,'PERSON_VIEW_ORIGIN_BINDING_DENIED') WHERE NOT EXISTS(
    SELECT 1 FROM access_person_view_sessions v
      JOIN access_staff_sessions s ON s.id=NEW.origin_session_id AND s.user_id=v.actor_user_id
      JOIN access_staff_password_credentials c ON c.user_id=s.user_id
      JOIN access_users u ON u.id=s.user_id
    WHERE v.id=NEW.support_session_id AND v.actor_user_id=NEW.actor_user_id
      AND v.environment=NEW.environment AND v.state='PENDING_LAUNCH' AND v.version=1
      AND v.issued_at=NEW.bound_at AND s.authentication_method='PASSWORD'
      AND s.revoked_at IS NULL AND s.issued_at<=NEW.bound_at
      AND s.expires_at=NEW.origin_expires_at AND s.expires_at>=v.expires_at
      AND c.password_change_required=0 AND u.status='active'
  );
END;
CREATE TRIGGER access_person_view_origin_update_guard BEFORE UPDATE ON access_person_view_origin_bindings
BEGIN SELECT RAISE(ABORT,'PERSON_VIEW_ORIGIN_IMMUTABLE'); END;
CREATE TRIGGER access_person_view_origin_delete_guard BEFORE DELETE ON access_person_view_origin_bindings
BEGIN SELECT RAISE(ABORT,'PERSON_VIEW_ORIGIN_IMMUTABLE'); END;
-- No tokens, digests or principal. This view is only one component of authorization.
-- Server must bind exact support ID, environment, current time, support digest and
-- independently verify current Founder grant and target entitlement.
CREATE VIEW access_person_view_current_origin_bindings AS
SELECT b.support_session_id,b.origin_session_id,b.actor_user_id,b.origin_expires_at,b.bound_at,b.environment,
       v.expires_at AS support_expires_at,v.state AS support_state
FROM access_person_view_origin_bindings b
JOIN access_person_view_sessions v ON v.id=b.support_session_id AND v.actor_user_id=b.actor_user_id AND v.environment=b.environment
JOIN access_staff_sessions s ON s.id=b.origin_session_id AND s.user_id=b.actor_user_id
JOIN access_users u ON u.id=s.user_id
JOIN access_staff_password_credentials c ON c.user_id=s.user_id
WHERE s.authentication_method='PASSWORD' AND s.revoked_at IS NULL
  AND s.expires_at=b.origin_expires_at AND s.expires_at>=v.expires_at
  AND s.issued_at<=b.bound_at AND b.bound_at=v.issued_at
  AND c.password_change_required=0 AND u.status='active'
  AND v.state IN ('PENDING_LAUNCH','ACTIVE');
