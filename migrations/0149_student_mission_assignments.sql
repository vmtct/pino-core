-- PAP-1208 / PAP-1192: standalone Student Mission Assignment source (C1).
-- Additive schema only. No Diary/Result/Progression writer and no remote D1 changes.
CREATE TABLE IF NOT EXISTS student_mission_assignments (
 id TEXT PRIMARY KEY NOT NULL,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
 mission_id TEXT NOT NULL REFERENCES learning_missions(id) ON DELETE RESTRICT,
 mission_code_snapshot TEXT NOT NULL,
 mission_name_snapshot TEXT NOT NULL,
 context_key TEXT NOT NULL DEFAULT '' CHECK(length(context_key)<=120),
 context_label TEXT CHECK(context_label IS NULL OR length(context_label)<=200),
 status TEXT NOT NULL DEFAULT 'ASSIGNED' CHECK(status IN ('ASSIGNED','CANCELLED')),
 assigned_at TEXT NOT NULL,
 assigned_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_at TEXT NOT NULL,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 cancelled_at TEXT,
 cancelled_reason TEXT,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 CHECK((status='ASSIGNED' AND cancelled_at IS NULL AND cancelled_reason IS NULL) OR
       (status='CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_reason IS NOT NULL AND length(trim(cancelled_reason)) BETWEEN 1 AND 500))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_mission_one_active
 ON student_mission_assignments(center_id,student_profile_id,mission_id,context_key)
 WHERE status='ASSIGNED';
CREATE INDEX IF NOT EXISTS idx_student_mission_center_status
 ON student_mission_assignments(center_id,status,assigned_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_student_mission_student_history
 ON student_mission_assignments(center_id,student_profile_id,assigned_at DESC);

CREATE TRIGGER IF NOT EXISTS student_mission_authorized_source_insert
BEFORE INSERT ON student_mission_assignments
BEGIN
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH')
 WHERE NOT EXISTS (
  SELECT 1 FROM student_center_affiliations s
  WHERE s.student_profile_id=NEW.student_profile_id AND s.center_id=NEW.center_id
 );
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_MISSION_INACTIVE')
 WHERE NOT EXISTS(SELECT 1 FROM learning_missions m WHERE m.id=NEW.mission_id AND m.status='ACTIVE');
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_SNAPSHOT_MISMATCH')
 WHERE NOT EXISTS(SELECT 1 FROM learning_missions m WHERE m.id=NEW.mission_id AND m.code=NEW.mission_code_snapshot);
END;
CREATE TRIGGER IF NOT EXISTS student_mission_identity_version_guard
BEFORE UPDATE ON student_mission_assignments
BEGIN
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_IDENTITY_IMMUTABLE')
 WHERE NEW.id<>OLD.id OR NEW.center_id<>OLD.center_id
 OR NEW.student_profile_id<>OLD.student_profile_id OR NEW.mission_id<>OLD.mission_id
 OR NEW.mission_code_snapshot<>OLD.mission_code_snapshot
 OR NEW.context_key<>OLD.context_key OR NEW.assigned_at<>OLD.assigned_at
 OR NEW.assigned_by_user_id<>OLD.assigned_by_user_id;
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_VERSION_CONFLICT') WHERE NEW.version<>OLD.version+1;
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_TERMINAL')
 WHERE OLD.status='CANCELLED' OR (OLD.status='ASSIGNED' AND NEW.status NOT IN ('ASSIGNED','CANCELLED'));
END;
CREATE TRIGGER IF NOT EXISTS student_mission_no_delete
BEFORE DELETE ON student_mission_assignments
BEGIN SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_DELETE_NOT_ALLOWED'); END;
