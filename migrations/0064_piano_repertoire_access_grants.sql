-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE piano_repertoire_access_grants (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  piano_repertoire_item_id TEXT NOT NULL REFERENCES piano_repertoire_items(id) ON DELETE RESTRICT,
  valid_from TEXT NOT NULL,
  valid_until_exclusive TEXT CHECK(valid_until_exclusive IS NULL OR valid_until_exclusive>valid_from),
  granted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  grant_reason TEXT NOT NULL CHECK(length(trim(grant_reason)) BETWEEN 1 AND 500),
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  revoke_reason TEXT CHECK(revoke_reason IS NULL OR length(trim(revoke_reason)) BETWEEN 1 AND 500),
  revoke_audit_event_id TEXT CHECK(revoke_audit_event_id IS NULL OR (length(revoke_audit_event_id)=36 AND lower(revoke_audit_event_id)=revoke_audit_event_id AND substr(revoke_audit_event_id,15,1)='7')),
  created_at TEXT NOT NULL,
  CHECK((revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL AND revoke_audit_event_id IS NULL)
    OR (revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL AND revoke_reason IS NOT NULL AND revoke_audit_event_id IS NOT NULL AND revoked_at>=granted_at))
);
CREATE INDEX idx_piano_repertoire_access_resolution
  ON piano_repertoire_access_grants(student_profile_id,piano_repertoire_item_id,valid_from,valid_until_exclusive,revoked_at);
CREATE TRIGGER piano_repertoire_access_target_insert
BEFORE INSERT ON piano_repertoire_access_grants WHEN
  NOT EXISTS(SELECT 1 FROM house_memberships h WHERE h.student_id=NEW.student_profile_id)
  OR NOT EXISTS(
    SELECT 1 FROM piano_repertoire_items i
    WHERE i.id=NEW.piano_repertoire_item_id AND i.status='PUBLISHED'
  )
BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_REPERTOIRE_GRANT_INVALID_TARGET'); END;

CREATE TRIGGER piano_repertoire_access_overlap_insert
BEFORE INSERT ON piano_repertoire_access_grants WHEN EXISTS(
  SELECT 1 FROM piano_repertoire_access_grants g
  WHERE g.student_profile_id=NEW.student_profile_id
    AND g.piano_repertoire_item_id=NEW.piano_repertoire_item_id
    AND g.revoked_at IS NULL
    AND NEW.valid_from < COALESCE(g.valid_until_exclusive,'9999-12-31T23:59:59.999Z')
    AND g.valid_from < COALESCE(NEW.valid_until_exclusive,'9999-12-31T23:59:59.999Z')
)
BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_REPERTOIRE_GRANT_CONFLICT'); END;

CREATE TRIGGER piano_repertoire_access_update_guard
BEFORE UPDATE ON piano_repertoire_access_grants WHEN NOT(
  OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
  AND NEW.revoked_by_user_id IS NOT NULL AND NEW.revoke_reason IS NOT NULL AND NEW.revoke_audit_event_id IS NOT NULL
  AND NEW.id=OLD.id AND NEW.student_profile_id=OLD.student_profile_id
  AND NEW.piano_repertoire_item_id=OLD.piano_repertoire_item_id
  AND NEW.valid_from=OLD.valid_from AND NEW.valid_until_exclusive IS OLD.valid_until_exclusive
  AND NEW.granted_by_user_id=OLD.granted_by_user_id AND NEW.grant_reason=OLD.grant_reason
  AND NEW.granted_at=OLD.granted_at AND NEW.created_at=OLD.created_at
)
BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_REPERTOIRE_GRANT_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER piano_repertoire_access_delete_guard
BEFORE DELETE ON piano_repertoire_access_grants
BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_REPERTOIRE_GRANT_HISTORY_IMMUTABLE'); END;
