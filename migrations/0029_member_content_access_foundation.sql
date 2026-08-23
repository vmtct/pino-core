-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE premium_access_grants (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  scope TEXT NOT NULL CHECK(scope IN ('HOUSE','PATH')),
  path_program_id TEXT REFERENCES path_programs(id) ON DELETE RESTRICT,
  valid_from TEXT NOT NULL,
  valid_until_exclusive TEXT NOT NULL CHECK(valid_until_exclusive>valid_from),
  source_type TEXT NOT NULL CHECK(source_type IN ('POLICY','CAMPAIGN','ADMIN')),
  source_reference TEXT CHECK(source_reference IS NULL OR length(trim(source_reference)) BETWEEN 1 AND 200),
  policy_version_id TEXT REFERENCES policy_versions(id) ON DELETE RESTRICT,
  granted_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  revoke_reason TEXT CHECK(revoke_reason IS NULL OR length(trim(revoke_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK((scope='HOUSE' AND path_program_id IS NULL) OR (scope='PATH' AND path_program_id IS NOT NULL)),
  CHECK((source_type='POLICY' AND policy_version_id IS NOT NULL) OR source_type<>'POLICY'),
  CHECK(source_type<>'ADMIN' OR granted_by_user_id IS NOT NULL),
  CHECK((revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL AND revoke_reason IS NOT NULL AND revoked_at>=granted_at))
);
CREATE INDEX idx_premium_access_grants_resolution ON premium_access_grants(student_profile_id,scope,path_program_id,valid_from,valid_until_exclusive);
CREATE TRIGGER premium_access_grant_membership_insert BEFORE INSERT ON premium_access_grants WHEN NOT EXISTS(SELECT 1 FROM house_memberships h WHERE h.student_id=NEW.student_profile_id)
BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_PREMIUM_GRANT_INVALID_SCOPE'); END;
CREATE TRIGGER premium_access_grant_update_guard BEFORE UPDATE ON premium_access_grants WHEN NOT(
  OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.revoked_by_user_id IS NOT NULL AND NEW.revoke_reason IS NOT NULL
  AND NEW.id=OLD.id AND NEW.student_profile_id=OLD.student_profile_id AND NEW.scope=OLD.scope AND NEW.path_program_id IS OLD.path_program_id
  AND NEW.valid_from=OLD.valid_from AND NEW.valid_until_exclusive=OLD.valid_until_exclusive AND NEW.source_type=OLD.source_type
  AND NEW.source_reference IS OLD.source_reference AND NEW.policy_version_id IS OLD.policy_version_id AND NEW.granted_by_user_id IS OLD.granted_by_user_id
  AND NEW.granted_at=OLD.granted_at AND NEW.created_at=OLD.created_at
)
BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_PREMIUM_GRANT_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER premium_access_grant_delete_guard BEFORE DELETE ON premium_access_grants BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_PREMIUM_GRANT_HISTORY_IMMUTABLE'); END;

CREATE TABLE member_content_preview_assignments (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  piano_repertoire_item_id TEXT NOT NULL REFERENCES piano_repertoire_items(id) ON DELETE RESTRICT,
  selection_source TEXT NOT NULL CHECK(selection_source IN ('STAFF','SYSTEM','POLICY')),
  assigned_by_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  assignment_reason TEXT CHECK(assignment_reason IS NULL OR length(trim(assignment_reason)) BETWEEN 1 AND 500),
  valid_from TEXT NOT NULL,
  valid_until_exclusive TEXT CHECK(valid_until_exclusive IS NULL OR valid_until_exclusive>valid_from),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','CONVERTED','REPLACED','EXPIRED')),
  converted_at TEXT,
  replaced_at TEXT,
  expired_at TEXT,
  created_at TEXT NOT NULL,
  CHECK((selection_source='STAFF' AND assigned_by_staff_id IS NOT NULL AND assignment_reason IS NOT NULL) OR (selection_source IN ('SYSTEM','POLICY') AND assigned_by_staff_id IS NULL)),
  CHECK((status='ACTIVE' AND converted_at IS NULL AND replaced_at IS NULL AND expired_at IS NULL)
    OR (status='CONVERTED' AND converted_at IS NOT NULL AND replaced_at IS NULL AND expired_at IS NULL)
    OR (status='REPLACED' AND converted_at IS NULL AND replaced_at IS NOT NULL AND expired_at IS NULL)
    OR (status='EXPIRED' AND converted_at IS NULL AND replaced_at IS NULL AND expired_at IS NOT NULL))
);
CREATE UNIQUE INDEX idx_member_content_one_active_preview ON member_content_preview_assignments(student_profile_id,path_program_id) WHERE status='ACTIVE';
CREATE INDEX idx_member_content_preview_history ON member_content_preview_assignments(student_profile_id,path_program_id,created_at,id);
CREATE TRIGGER member_content_preview_target_insert BEFORE INSERT ON member_content_preview_assignments WHEN
  NOT EXISTS(SELECT 1 FROM house_memberships h WHERE h.student_id=NEW.student_profile_id)
  OR NOT EXISTS(SELECT 1 FROM piano_repertoire_items i WHERE i.id=NEW.piano_repertoire_item_id AND i.path_program_id=NEW.path_program_id AND i.status='PUBLISHED')
BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_PREVIEW_INVALID_TARGET'); END;
CREATE TRIGGER member_content_preview_update_guard BEFORE UPDATE ON member_content_preview_assignments WHEN NOT(
  OLD.status='ACTIVE' AND NEW.status IN ('CONVERTED','REPLACED','EXPIRED')
  AND NEW.id=OLD.id AND NEW.student_profile_id=OLD.student_profile_id AND NEW.path_program_id=OLD.path_program_id
  AND NEW.piano_repertoire_item_id=OLD.piano_repertoire_item_id AND NEW.selection_source=OLD.selection_source
  AND NEW.assigned_by_staff_id IS OLD.assigned_by_staff_id AND NEW.assignment_reason IS OLD.assignment_reason
  AND NEW.valid_from=OLD.valid_from AND NEW.valid_until_exclusive IS OLD.valid_until_exclusive AND NEW.created_at=OLD.created_at
)
BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_PREVIEW_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER member_content_preview_delete_guard BEFORE DELETE ON member_content_preview_assignments BEGIN SELECT RAISE(ABORT,'MEMBER_CONTENT_PREVIEW_HISTORY_IMMUTABLE'); END;
