-- PAP-2425 / MISSION-ASSIGNMENT — unnumbered local persistence rehearsal.
-- NOT a migration, deployed route, authorization implementation or PLS writer.
-- Existing Student storage stays intact. The union is one read projection, not a second catalog.
CREATE TABLE staff_mission_assignment_candidates (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
 mission_id TEXT NOT NULL REFERENCES learning_missions(id) ON DELETE RESTRICT,
 mission_version INTEGER NOT NULL CHECK(typeof(mission_version)='integer' AND mission_version>=1),
 mission_code_snapshot TEXT NOT NULL,
 mission_name_snapshot TEXT NOT NULL,
 pls_value_snapshot INTEGER NOT NULL CHECK(typeof(pls_value_snapshot)='integer' AND pls_value_snapshot>=0),
 assigned_at TEXT NOT NULL CHECK(julianday(assigned_at) IS NOT NULL),
 assigned_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT
);
CREATE TABLE staff_mission_assignment_candidate_events (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
 assignment_id TEXT NOT NULL REFERENCES staff_mission_assignment_candidates(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>=2),
 action TEXT NOT NULL CHECK(action IN ('CANCEL','COMPLETE','REOPEN')),
 source TEXT NOT NULL CHECK(source IN ('TOS','BO')),
 status_before TEXT NOT NULL CHECK(status_before IN ('ASSIGNED','COMPLETED')),
 status_after TEXT NOT NULL CHECK(status_after IN ('ASSIGNED','COMPLETED','CANCELLED')),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 occurred_at TEXT NOT NULL CHECK(julianday(occurred_at) IS NOT NULL),
 reason TEXT,
 UNIQUE(assignment_id,version),
 CHECK((action='CANCEL' AND source='TOS' AND status_before='ASSIGNED' AND status_after='CANCELLED' AND reason IS NULL)
    OR (action='COMPLETE' AND source='BO' AND status_before='ASSIGNED' AND status_after='COMPLETED' AND reason IS NULL)
    OR (action='REOPEN' AND source='BO' AND status_before='COMPLETED' AND status_after='ASSIGNED'
        AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 10 AND 500))
);
CREATE VIEW staff_mission_assignment_candidate_state AS
 SELECT a.*,COALESCE(e.status_after,'ASSIGNED') AS status,COALESCE(e.version,1) AS version,
  COALESCE(e.occurred_at,a.assigned_at) AS updated_at,
  COALESCE(e.actor_user_id,a.assigned_by_user_id) AS updated_by_user_id
 FROM staff_mission_assignment_candidates a
 LEFT JOIN staff_mission_assignment_candidate_events e ON e.assignment_id=a.id
  AND e.version=(SELECT MAX(x.version) FROM staff_mission_assignment_candidate_events x WHERE x.assignment_id=a.id);
-- Provisional per-Center duplicate boundary: final GLOBAL policy remains a service design decision.
CREATE TRIGGER staff_mission_candidate_insert_guard
 BEFORE INSERT ON staff_mission_assignment_candidates
 BEGIN
  SELECT RAISE(ABORT,'STAFF_MISSION_IDENTITY_MISMATCH') WHERE NOT EXISTS(
   SELECT 1 FROM workforce_staff_members s JOIN person_staff_member_links l ON l.staff_member_id=s.id
   JOIN access_users u ON u.staff_member_id=s.id
   WHERE s.id=NEW.staff_member_id AND l.person_id=NEW.person_id AND s.status='active'
     AND u.id=NEW.assigned_by_user_id AND u.status='active');
  SELECT RAISE(ABORT,'STAFF_MISSION_CENTER_UNAVAILABLE') WHERE NOT EXISTS(
   SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active');
  SELECT RAISE(ABORT,'STAFF_MISSION_DEFINITION_MISMATCH') WHERE NOT EXISTS(
   SELECT 1 FROM learning_missions m WHERE m.id=NEW.mission_id AND m.status='ACTIVE'
    AND m.category='Staff Training' AND m.reconciliation_status='READY' AND m.version=NEW.mission_version
    AND m.code=NEW.mission_code_snapshot AND m.name=NEW.mission_name_snapshot
    AND typeof(m.pls_value)='integer' AND m.pls_value=NEW.pls_value_snapshot);
  SELECT RAISE(ABORT,'STAFF_MISSION_DUPLICATE') WHERE EXISTS(
   SELECT 1 FROM staff_mission_assignment_candidate_state a WHERE a.id=NEW.id
   OR (a.staff_member_id=NEW.staff_member_id AND a.center_id=NEW.center_id AND a.mission_id=NEW.mission_id AND a.status<>'CANCELLED'))
   OR EXISTS(SELECT 1 FROM student_mission_assignments s WHERE s.id=NEW.id);
 END;
CREATE TRIGGER staff_mission_candidate_event_guard
 BEFORE INSERT ON staff_mission_assignment_candidate_events
 BEGIN
  SELECT RAISE(ABORT,'STAFF_MISSION_EVENT_CONFLICT') WHERE NOT EXISTS(
   SELECT 1 FROM staff_mission_assignment_candidate_state a WHERE a.id=NEW.assignment_id
    AND a.status=NEW.status_before AND a.version+1=NEW.version
    AND julianday(NEW.occurred_at)>=julianday(a.updated_at))
    OR EXISTS(SELECT 1 FROM staff_mission_assignment_candidate_events e WHERE e.id=NEW.id);
  SELECT RAISE(ABORT,'STAFF_MISSION_ACTOR_MISMATCH') WHERE NOT EXISTS(
   SELECT 1 FROM access_users u WHERE u.id=NEW.actor_user_id AND u.status='active')
    OR (NEW.action='CANCEL' AND NOT EXISTS(
      SELECT 1 FROM staff_mission_assignment_candidates a JOIN access_users u ON u.staff_member_id=a.staff_member_id
       WHERE a.id=NEW.assignment_id AND u.id=NEW.actor_user_id AND u.status='active'));
  SELECT RAISE(ABORT,'STAFF_MISSION_CANCEL_WINDOW_CLOSED') WHERE NEW.action='CANCEL' AND EXISTS(
   SELECT 1 FROM staff_mission_assignment_candidate_events e WHERE e.assignment_id=NEW.assignment_id AND e.action='COMPLETE');
  -- Actual pre-start evidence, eligibility, Center/manager permission, idempotency and audit
  -- must still be rechecked by the atomic service; this rehearsal is not that admission.
 END;
CREATE TRIGGER staff_mission_candidate_no_update BEFORE UPDATE ON staff_mission_assignment_candidates
 BEGIN SELECT RAISE(ABORT,'STAFF_MISSION_IMMUTABLE'); END;
CREATE TRIGGER staff_mission_candidate_no_delete BEFORE DELETE ON staff_mission_assignment_candidates
 BEGIN SELECT RAISE(ABORT,'STAFF_MISSION_IMMUTABLE'); END;
CREATE TRIGGER staff_mission_candidate_event_no_update BEFORE UPDATE ON staff_mission_assignment_candidate_events
 BEGIN SELECT RAISE(ABORT,'STAFF_MISSION_EVENT_IMMUTABLE'); END;
CREATE TRIGGER staff_mission_candidate_event_no_delete BEFORE DELETE ON staff_mission_assignment_candidate_events
 BEGIN SELECT RAISE(ABORT,'STAFF_MISSION_EVENT_IMMUTABLE'); END;
CREATE VIEW mission_assignment_subject_candidate_read AS
 SELECT a.id,a.center_id,'STUDENT' AS subject_kind,a.student_profile_id AS subject_id,
  l.person_id,a.mission_id,a.mission_code_snapshot,a.mission_name_snapshot,'PINO Afterschool' AS category,
  CASE WHEN a.status='CANCELLED' THEN 'CANCELLED' ELSE COALESCE(s.status,'IN_PROGRESS') END AS execution_status,
  a.version AS assignment_version,COALESCE(s.version,0) AS execution_version,a.assigned_at
 FROM student_mission_assignments a
 LEFT JOIN person_student_profile_links l ON l.student_profile_id=a.student_profile_id
 LEFT JOIN student_mission_execution_states s ON s.assignment_id=a.id
 UNION ALL
 SELECT a.id,a.center_id,'STAFF',a.staff_member_id,a.person_id,a.mission_id,a.mission_code_snapshot,
  a.mission_name_snapshot,'Staff Training',
  CASE WHEN a.status='ASSIGNED' THEN 'IN_PROGRESS' ELSE a.status END,
  a.version,NULL,a.assigned_at FROM staff_mission_assignment_candidate_state a;
