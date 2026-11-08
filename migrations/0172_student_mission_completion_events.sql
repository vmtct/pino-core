-- PAP-1682 / PAP-1676 MISSION-ASSIGNMENT, MIG-0172 candidate.
-- Predecessor: 0171_pinoria_self_nickname.sql
-- Predecessor SHA256: 8b99f55e41b4244ca77f061be633368da52dd2c0f3829d37a2e905d70861d07a
-- Additive standalone completion/reopen events; NOT Diary or C2 Result.
-- Never apply to Staging until independent D1 clone rehearsal and exact-byte
-- guarded migration admission under the protected Core PR.

-- PAP-1682 / PAP-1676 MISSION-ASSIGNMENT.
-- SQL-ready local candidate only. Do not deploy or reserve ordinal until fresh ledger/collision proof.
-- Standalone execution state, NOT StudentMissionResult nor Diary.
CREATE TABLE student_mission_execution_states (
 assignment_id TEXT PRIMARY KEY NOT NULL REFERENCES student_mission_assignments(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id),
 status TEXT NOT NULL CHECK(status IN ('IN_PROGRESS','COMPLETED')),
 version INTEGER NOT NULL CHECK(version >= 1),
 updated_at TEXT NOT NULL,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id),
 CHECK(length(assignment_id)=36)
);
CREATE INDEX idx_student_mission_execution_center_status
 ON student_mission_execution_states(center_id,status,updated_at DESC,assignment_id);

CREATE TABLE student_mission_completion_events (
 id TEXT PRIMARY KEY NOT NULL,
 assignment_id TEXT NOT NULL REFERENCES student_mission_assignments(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id),
 version INTEGER NOT NULL CHECK(version >= 1),
 action TEXT NOT NULL CHECK(action IN ('COMPLETE','REOPEN')),
 source TEXT NOT NULL CHECK(source IN ('TOS','BO')),
 status_before TEXT NOT NULL CHECK(status_before IN ('IN_PROGRESS','COMPLETED')),
 status_after TEXT NOT NULL CHECK(status_after IN ('IN_PROGRESS','COMPLETED')),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id),
 reason TEXT,
 occurred_at TEXT NOT NULL,
 UNIQUE(assignment_id,version),
 CHECK(
  (action='COMPLETE' AND source='TOS' AND status_before='IN_PROGRESS'
   AND status_after='COMPLETED' AND reason IS NULL)
  OR
  (action='REOPEN' AND source='BO' AND status_before='COMPLETED'
   AND status_after='IN_PROGRESS' AND reason IS NOT NULL
   AND length(trim(reason)) BETWEEN 10 AND 500)
 )
);
CREATE INDEX idx_student_mission_completion_events_center
 ON student_mission_completion_events(center_id,assignment_id,version DESC);

CREATE TRIGGER student_mission_execution_insert_guard
 BEFORE INSERT ON student_mission_execution_states
 BEGIN
  SELECT RAISE(ABORT,'MISSION_EXECUTION_INITIAL_STATE_INVALID') WHERE NEW.version <> 1 OR NEW.status <> 'COMPLETED'
    OR NOT EXISTS(SELECT 1 FROM student_mission_assignments a
      WHERE a.id=NEW.assignment_id AND a.center_id=NEW.center_id AND a.status='ASSIGNED');
 END;

CREATE TRIGGER student_mission_execution_update_guard
 BEFORE UPDATE ON student_mission_execution_states
 BEGIN
  SELECT RAISE(ABORT,'MISSION_EXECUTION_STATE_TRANSITION_INVALID') WHERE NEW.assignment_id<>OLD.assignment_id OR NEW.center_id<>OLD.center_id
    OR NEW.version<>OLD.version+1
    OR NOT ((OLD.status='COMPLETED' AND NEW.status='IN_PROGRESS')
       OR (OLD.status='IN_PROGRESS' AND NEW.status='COMPLETED'))
    OR NOT EXISTS(SELECT 1 FROM student_mission_assignments a
      WHERE a.id=NEW.assignment_id AND a.center_id=NEW.center_id AND a.status='ASSIGNED');
 END;

CREATE TRIGGER student_mission_execution_no_delete
 BEFORE DELETE ON student_mission_execution_states
 BEGIN SELECT RAISE(ABORT,'MISSION_EXECUTION_STATE_NO_DELETE'); END;

CREATE TRIGGER student_mission_event_insert_guard
 BEFORE INSERT ON student_mission_completion_events
 BEGIN
  SELECT RAISE(ABORT,'MISSION_COMPLETION_EVENT_STATE_MISMATCH') WHERE NOT EXISTS(SELECT 1 FROM student_mission_assignments a
   WHERE a.id=NEW.assignment_id AND a.center_id=NEW.center_id AND a.status='ASSIGNED')
   OR NOT EXISTS(SELECT 1 FROM student_mission_execution_states s
   WHERE s.assignment_id=NEW.assignment_id AND s.center_id=NEW.center_id
     AND s.version=NEW.version AND s.status=NEW.status_after);
 END;

CREATE TRIGGER student_mission_event_no_update
 BEFORE UPDATE ON student_mission_completion_events
 BEGIN SELECT RAISE(ABORT,'MISSION_COMPLETION_EVENT_IMMUTABLE'); END;
CREATE TRIGGER student_mission_event_no_delete
 BEFORE DELETE ON student_mission_completion_events
 BEGIN SELECT RAISE(ABORT,'MISSION_COMPLETION_EVENT_IMMUTABLE'); END;
