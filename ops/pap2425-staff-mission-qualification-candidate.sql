-- PAP-2425 / PAP-850 local qualification provenance rehearsal only.
-- Unnumbered, not a migration or runtime qualification authority.
-- Legacy workforce_staff_qualifications remains untouched.
CREATE TABLE staff_mission_qualification_candidates (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
 completion_event_id TEXT NOT NULL UNIQUE REFERENCES staff_mission_assignment_candidate_events(id) ON DELETE RESTRICT,
 assignment_id TEXT NOT NULL REFERENCES staff_mission_assignment_candidates(id) ON DELETE RESTRICT,
 staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
 mission_version INTEGER NOT NULL CHECK(typeof(mission_version)='integer' AND mission_version>=1),
 qualification_code TEXT NOT NULL CHECK(length(trim(qualification_code)) BETWEEN 1 AND 120),
 granted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 granted_at TEXT NOT NULL CHECK(julianday(granted_at) IS NOT NULL)
);
CREATE TRIGGER staff_mission_qualification_candidate_guard
 BEFORE INSERT ON staff_mission_qualification_candidates
 BEGIN
  SELECT RAISE(ABORT,'STAFF_MISSION_QUALIFICATION_DUPLICATE') WHERE EXISTS(
   SELECT 1 FROM staff_mission_qualification_candidates q WHERE q.id=NEW.id OR q.completion_event_id=NEW.completion_event_id);
  SELECT RAISE(ABORT,'STAFF_MISSION_QUALIFICATION_PROVENANCE_INVALID') WHERE NOT EXISTS(
   SELECT 1 FROM staff_mission_assignment_candidate_state a
   JOIN staff_mission_assignment_candidate_events e ON e.assignment_id=a.id
   WHERE a.id=NEW.assignment_id AND a.staff_member_id=NEW.staff_member_id AND a.person_id=NEW.person_id
     AND a.mission_version=NEW.mission_version AND a.status='COMPLETED' AND a.version=e.version
     AND e.id=NEW.completion_event_id AND e.action='COMPLETE'
     AND e.actor_user_id=NEW.granted_by_user_id AND e.occurred_at=NEW.granted_at);
 END;
CREATE TRIGGER staff_mission_qualification_candidate_no_update BEFORE UPDATE ON staff_mission_qualification_candidates
 BEGIN SELECT RAISE(ABORT,'STAFF_MISSION_QUALIFICATION_IMMUTABLE'); END;
CREATE TRIGGER staff_mission_qualification_candidate_no_delete BEFORE DELETE ON staff_mission_qualification_candidates
 BEGIN SELECT RAISE(ABORT,'STAFF_MISSION_QUALIFICATION_IMMUTABLE'); END;
-- Revocation is derived from precisely the next REOPEN event, not a mutable flag
-- or a blanket Staff/code revocation. Recompletion never reactivates old evidence.
CREATE VIEW staff_mission_qualification_candidate_read AS
 SELECT q.*,a.center_id,a.mission_id,
 CASE WHEN r.id IS NULL THEN 'ACTIVE' ELSE 'REVOKED' END status,
 r.id AS revocation_event_id,r.actor_user_id AS revoked_by_user_id,r.occurred_at AS revoked_at,r.reason AS revocation_reason
 FROM staff_mission_qualification_candidates q
 JOIN staff_mission_assignment_candidates a ON a.id=q.assignment_id
 JOIN staff_mission_assignment_candidate_events e ON e.id=q.completion_event_id
 LEFT JOIN staff_mission_assignment_candidate_events r
 ON r.assignment_id=e.assignment_id AND r.version=e.version+1 AND r.action='REOPEN';
