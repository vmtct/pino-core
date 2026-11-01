-- PAP-1254 / Epic PAP-727: OPTIONAL, explicit, source-owned Diary -> Mission link.
-- No existing Diary is rewritten, linked or required to have a Mission.
-- Links are not results/progression; they do not backfill legacy diary-owned mission children.
-- This is SCHEMA ONLY; no application writer/consumer is authorized by applying it.
CREATE TABLE learning_path_diary_mission_links (
 id TEXT PRIMARY KEY NOT NULL,
 diary_id TEXT NOT NULL REFERENCES learning_path_diaries(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
 mission_id TEXT NOT NULL REFERENCES learning_missions(id) ON DELETE RESTRICT,
 assignment_id TEXT REFERENCES student_mission_assignments(id) ON DELETE RESTRICT,
 linked_at TEXT NOT NULL CHECK(length(trim(linked_at))>0),
 linked_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 idempotency_key TEXT NOT NULL CHECK(length(trim(idempotency_key)) BETWEEN 8 AND 120),
 UNIQUE(diary_id, mission_id),
 UNIQUE(linked_by_user_id, idempotency_key)
);
CREATE INDEX idx_path_diary_link_mission
 ON learning_path_diary_mission_links(mission_id, diary_id);
CREATE INDEX idx_path_diary_link_assignment
 ON learning_path_diary_mission_links(assignment_id, linked_at)
 WHERE assignment_id IS NOT NULL;
CREATE INDEX idx_path_diary_link_center_student
 ON learning_path_diary_mission_links(center_id, student_profile_id, linked_at DESC);

-- Center and Student are provenance, never arbitrary client-supplied authorization.
-- ACTIVE/READY checked only at the moment of link admission; historical links
-- survive later catalog archival and assignment cancellation.
CREATE TRIGGER path_diary_link_admission BEFORE INSERT ON learning_path_diary_mission_links
BEGIN
 SELECT RAISE(ABORT,'DIARY_LINK_CENTER_STUDENT_MISMATCH')
 WHERE NOT EXISTS (
   SELECT 1 FROM learning_path_diaries d
   WHERE d.id=NEW.diary_id AND d.center_id=NEW.center_id
     AND d.student_id=NEW.student_profile_id
 );
 SELECT RAISE(ABORT,'DIARY_LINK_MISSION_NOT_ELIGIBLE')
 WHERE NOT EXISTS (
   SELECT 1 FROM learning_path_diaries d
   JOIN learning_missions m ON m.id=NEW.mission_id
   WHERE d.id=NEW.diary_id AND m.status='ACTIVE'
     AND m.reconciliation_status='READY'
     AND (m.path_program_id=d.path_key OR m.path_key_snapshot=d.path_key)
 );
 SELECT RAISE(ABORT,'DIARY_LINK_ASSIGNMENT_SCOPE_MISMATCH')
 WHERE NEW.assignment_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM learning_path_diaries d
   JOIN student_mission_assignments a ON a.id=NEW.assignment_id
   WHERE d.id=NEW.diary_id AND a.status='ASSIGNED'
     AND a.center_id=d.center_id AND a.student_profile_id=d.student_id
     AND a.mission_id=NEW.mission_id
     AND (a.context_key='' OR a.context_key=d.teaching_context_key)
 );
END;
CREATE TRIGGER path_diary_link_identity_immutable
 BEFORE UPDATE ON learning_path_diary_mission_links
BEGIN SELECT RAISE(ABORT,'DIARY_LINK_IMMUTABLE'); END;
CREATE TRIGGER path_diary_link_no_delete
 BEFORE DELETE ON learning_path_diary_mission_links
BEGIN SELECT RAISE(ABORT,'DIARY_LINK_DELETE_DENIED'); END;
