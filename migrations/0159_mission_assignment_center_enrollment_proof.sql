-- PAP-1278 / Epic PAP-1188: Assignment Center eligibility follows durable
-- administrative affiliation OR currently-effective legitimate Center Enrollment.
-- Do not infer by Student name, Visit, Mission code, or draft Billing status.
-- No Staging data backfill or production side effects.
-- 0159 is AFTER independently admitted Workforce 0158 (PAP-1235).
DROP TRIGGER IF EXISTS student_mission_authorized_source_insert;
CREATE TRIGGER student_mission_authorized_source_insert
BEFORE INSERT ON student_mission_assignments
BEGIN
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH')
 WHERE NOT EXISTS (
  SELECT 1 FROM student_center_affiliations a
  WHERE a.student_profile_id=NEW.student_profile_id AND a.center_id=NEW.center_id
 ) AND NOT EXISTS (
  SELECT 1 FROM subscriptions sb
  JOIN enrollments en ON en.subscription_id=sb.id
  JOIN running_classes rc ON rc.id=en.running_class_id
  WHERE sb.student_profile_id=NEW.student_profile_id
    AND rc.center_id=NEW.center_id AND rc.status='ACTIVE'
    AND en.ended_at IS NULL
    AND en.effective_from_local_date<=date('now','+7 hours')
    AND (en.effective_until_exclusive_local_date IS NULL
      OR en.effective_until_exclusive_local_date>date('now','+7 hours'))
 );
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_MISSION_INACTIVE')
 WHERE NOT EXISTS(SELECT 1 FROM learning_missions m
  WHERE m.id=NEW.mission_id AND m.status='ACTIVE');
 SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_SNAPSHOT_MISMATCH')
 WHERE NOT EXISTS(SELECT 1 FROM learning_missions m
  WHERE m.id=NEW.mission_id AND m.code=NEW.mission_code_snapshot);
END;
