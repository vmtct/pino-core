-- PAP-901: additive global time; retain CENTER Terms and the legacy center_id anchor.
PRAGMA foreign_keys = ON;
ALTER TABLE terms ADD COLUMN scope_type TEXT NOT NULL DEFAULT 'CENTER' CHECK(scope_type IN ('CENTER','GLOBAL'));
CREATE UNIQUE INDEX idx_terms_global_code ON terms(code) WHERE scope_type='GLOBAL';
CREATE TRIGGER terms_scope_identity_immutable BEFORE UPDATE OF id,center_id,scope_type ON terms
WHEN NEW.id<>OLD.id OR NEW.center_id<>OLD.center_id OR NEW.scope_type<>OLD.scope_type
BEGIN SELECT RAISE(ABORT,'TERM_SCOPE_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER term_week_parent_identity_immutable BEFORE UPDATE OF id,term_id ON term_weeks
WHEN NEW.id<>OLD.id OR NEW.term_id<>OLD.term_id
BEGIN SELECT RAISE(ABORT,'TERM_WEEK_IDENTITY_IMMUTABLE'); END;
ALTER TABLE workforce_week_controls ADD COLUMN plan_created_at TEXT;
ALTER TABLE workforce_week_controls ADD COLUMN plan_created_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
-- Existing explicit registration is an admitted legacy plan; override-only rows stay uncreated.
UPDATE workforce_week_controls SET plan_created_at=updated_at,plan_created_by_user_id=updated_by_user_id WHERE availability_registration_open=1 OR EXISTS(SELECT 1 FROM audit_events a WHERE a.subject_type='term_week' AND a.subject_id=workforce_week_controls.term_week_id AND a.action IN ('WORKFORCE_AVAILABILITY_REGISTRATION_OPENED','WORKFORCE_AVAILABILITY_REGISTRATION_CLOSED') AND json_extract(a.payload_json,'$.centerId')=workforce_week_controls.center_id);
CREATE TRIGGER workforce_plan_identity_immutable BEFORE UPDATE ON workforce_week_controls
WHEN NEW.center_id<>OLD.center_id OR NEW.term_week_id<>OLD.term_week_id
 OR (OLD.plan_created_at IS NOT NULL AND (NEW.plan_created_at IS NOT OLD.plan_created_at OR NEW.plan_created_by_user_id IS NOT OLD.plan_created_by_user_id))
BEGIN SELECT RAISE(ABORT,'WORKFORCE_PLAN_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER workforce_plan_context_insert BEFORE INSERT ON workforce_week_controls
WHEN (NEW.plan_created_at IS NULL)<>(NEW.plan_created_by_user_id IS NULL) OR (NEW.availability_registration_open=1 AND NEW.plan_created_at IS NULL)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_PLAN_REQUIRED'); END;
CREATE TRIGGER workforce_plan_context_update BEFORE UPDATE ON workforce_week_controls
WHEN (NEW.plan_created_at IS NULL)<>(NEW.plan_created_by_user_id IS NULL) OR (NEW.availability_registration_open=1 AND NEW.plan_created_at IS NULL)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_PLAN_REQUIRED'); END;

DROP TRIGGER workforce_week_control_context_insert;
CREATE TRIGGER workforce_week_control_context_insert
BEFORE INSERT ON workforce_week_controls
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_WEEK_CONTROL_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1 FROM term_weeks w
    JOIN terms t ON t.id=w.term_id
    WHERE w.id=NEW.term_week_id AND (t.scope_type='GLOBAL' OR t.center_id=NEW.center_id) AND EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
  );
END;

DROP TRIGGER workforce_week_control_context_update;
CREATE TRIGGER workforce_week_control_context_update
BEFORE UPDATE OF center_id,term_week_id ON workforce_week_controls
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_WEEK_CONTROL_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1 FROM term_weeks w
    JOIN terms t ON t.id=w.term_id
    WHERE w.id=NEW.term_week_id AND (t.scope_type='GLOBAL' OR t.center_id=NEW.center_id) AND EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
  );
END;

DROP TRIGGER workforce_shift_assignment_context_insert;
CREATE TRIGGER workforce_shift_assignment_context_insert
BEFORE INSERT ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_CREATE_ACTIVE_ONLY')
  WHERE NEW.status <> 'ACTIVE';
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_CENTER_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_shift_templates
    WHERE id = NEW.shift_template_id AND center_id = NEW.center_id AND status = 'ACTIVE'
  );
  SELECT RAISE(ABORT, 'WORKFORCE_TERM_WEEK_CONTEXT_INVALID')
  WHERE NEW.term_week_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM term_weeks tw JOIN terms t ON t.id = tw.term_id
    WHERE tw.id = NEW.term_week_id
      AND (t.scope_type='GLOBAL' OR t.center_id=NEW.center_id) AND EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
      AND NEW.work_date BETWEEN tw.start_date AND tw.end_date
  );
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_REPLACEMENT_INVALID')
  WHERE NEW.replaces_assignment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workforce_shift_assignments old
    WHERE old.id = NEW.replaces_assignment_id
      AND old.status = 'CANCELLED'
      AND old.staff_member_id = NEW.staff_member_id
      AND old.center_id = NEW.center_id
      AND old.work_date = NEW.work_date
  );
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_OVERLAP')
  WHERE NEW.status = 'ACTIVE' AND EXISTS (
    SELECT 1
    FROM workforce_shift_assignments existing
    JOIN workforce_shift_templates existing_template ON existing_template.id = existing.shift_template_id
    JOIN workforce_shift_templates new_template ON new_template.id = NEW.shift_template_id
    WHERE existing.status = 'ACTIVE'
      AND existing.staff_member_id = NEW.staff_member_id
      AND existing.work_date = NEW.work_date
      AND new_template.start_local_time < existing_template.end_local_time
      AND new_template.end_local_time > existing_template.start_local_time
  );
END;

-- Admission assertions run in the migration transaction; never use foreign_keys=OFF.
CREATE TABLE pap901_availability_backup AS SELECT * FROM workforce_availability_submissions;
CREATE TABLE pap901_items_backup AS SELECT * FROM workforce_availability_items;
DROP TABLE workforce_availability_items;
DROP TABLE workforce_availability_submissions;
CREATE TABLE workforce_availability_submissions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  term_week_id TEXT NOT NULL REFERENCES term_weeks(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'SUBMITTED')),
  version INTEGER NOT NULL CHECK (version > 0),
  last_mutation_id TEXT NOT NULL CHECK (length(last_mutation_id) = 36 AND lower(last_mutation_id) = last_mutation_id AND substr(last_mutation_id, 15, 1) = '7'),
  submitted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(center_id, staff_member_id, term_week_id),
  CHECK ((status = 'DRAFT' AND submitted_at IS NULL) OR (status = 'SUBMITTED' AND submitted_at IS NOT NULL))
);
INSERT INTO workforce_availability_submissions SELECT * FROM pap901_availability_backup;
CREATE TABLE workforce_availability_items (
  submission_id TEXT NOT NULL REFERENCES workforce_availability_submissions(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  shift_template_id TEXT NOT NULL REFERENCES workforce_shift_templates(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  PRIMARY KEY(submission_id, work_date, shift_template_id)
);
INSERT INTO workforce_availability_items SELECT * FROM pap901_items_backup;
CREATE TABLE pap901_copy_assertion(ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO pap901_copy_assertion SELECT (
 (SELECT count(*) FROM workforce_availability_submissions)=(SELECT count(*) FROM pap901_availability_backup)
 AND (SELECT count(*) FROM workforce_availability_items)=(SELECT count(*) FROM pap901_items_backup)
 AND NOT EXISTS(SELECT * FROM pap901_availability_backup EXCEPT SELECT * FROM workforce_availability_submissions)
 AND NOT EXISTS(SELECT * FROM pap901_items_backup EXCEPT SELECT * FROM workforce_availability_items)
);
DROP TABLE pap901_copy_assertion;
DROP TABLE pap901_items_backup;
DROP TABLE pap901_availability_backup;
CREATE INDEX idx_workforce_availability_submissions_week ON workforce_availability_submissions(center_id,term_week_id,status);
CREATE TRIGGER workforce_availability_submission_center_insert
BEFORE INSERT ON workforce_availability_submissions
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_TERM_WEEK_CENTER_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM term_weeks tw JOIN terms t ON t.id = tw.term_id
    WHERE tw.id = NEW.term_week_id AND (t.scope_type='GLOBAL' OR t.center_id=NEW.center_id) AND EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
  );
END;
CREATE TRIGGER workforce_availability_submission_no_delete
BEFORE DELETE ON workforce_availability_submissions
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_DELETE_FORBIDDEN');
END;
CREATE TRIGGER workforce_availability_submission_update_guard
BEFORE UPDATE ON workforce_availability_submissions
WHEN OLD.status IN ('DRAFT','SUBMITTED')
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_IDENTITY_IMMUTABLE')
  WHERE NEW.id <> OLD.id
     OR NEW.staff_member_id <> OLD.staff_member_id
     OR NEW.center_id <> OLD.center_id
     OR NEW.term_week_id <> OLD.term_week_id
     OR NEW.created_at <> OLD.created_at;
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_VERSION_INVALID')
  WHERE NEW.version <> OLD.version + 1;
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_TRANSITION_INVALID')
  WHERE NEW.status NOT IN ('DRAFT', 'SUBMITTED');
END;
CREATE TRIGGER workforce_availability_item_no_update
BEFORE UPDATE ON workforce_availability_items
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_ITEM_UPDATE_FORBIDDEN');
END;
CREATE TRIGGER workforce_availability_item_context_insert
BEFORE INSERT ON workforce_availability_items
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_ITEM_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1
    FROM workforce_availability_submissions s
    JOIN term_weeks tw ON tw.id = s.term_week_id
    JOIN workforce_shift_templates st ON st.id = NEW.shift_template_id
    WHERE s.id = NEW.submission_id
      AND s.status IN ('DRAFT','SUBMITTED')
      AND NEW.work_date BETWEEN tw.start_date AND tw.end_date
      AND st.center_id = s.center_id
      AND st.status = 'ACTIVE'
  );
END;
CREATE TRIGGER workforce_availability_item_delete_open_lifecycle
BEFORE DELETE ON workforce_availability_items
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_LIFECYCLE_IMMUTABLE')
  WHERE EXISTS (
    SELECT 1 FROM workforce_availability_submissions
    WHERE id = OLD.submission_id AND status NOT IN ('DRAFT','SUBMITTED')
  );
END;
CREATE TRIGGER workforce_availability_registration_insert BEFORE INSERT ON workforce_availability_submissions
BEGIN
 SELECT RAISE(ABORT,'WORKFORCE_STAFF_REGISTRATION_CLOSED') WHERE NOT EXISTS(
  SELECT 1 FROM workforce_week_controls c WHERE c.center_id=NEW.center_id AND c.term_week_id=NEW.term_week_id
    AND c.plan_created_at IS NOT NULL AND c.availability_registration_open=1);
END;
CREATE TRIGGER workforce_availability_registration_update BEFORE UPDATE ON workforce_availability_submissions
BEGIN
 SELECT RAISE(ABORT,'WORKFORCE_STAFF_REGISTRATION_CLOSED') WHERE NOT EXISTS(
  SELECT 1 FROM workforce_week_controls c WHERE c.center_id=NEW.center_id AND c.term_week_id=NEW.term_week_id
    AND c.plan_created_at IS NOT NULL AND c.availability_registration_open=1);
END;

CREATE TRIGGER workforce_assignment_center_affiliation_receipt BEFORE INSERT ON command_receipts
WHEN NEW.command_scope IN ('workforce.assignment.create','workforce.operational_shift.plan')
BEGIN
 SELECT RAISE(ABORT,'WORKFORCE_STAFF_CENTER_ASSIGNMENT_REQUIRED') WHERE EXISTS(
  SELECT 1 FROM workforce_shift_assignments shift WHERE shift.id=json_extract(NEW.result_json,'$.assignmentId')
   AND NOT EXISTS(SELECT 1 FROM access_users u JOIN access_role_assignments a ON a.user_id=u.id
     JOIN access_roles r ON r.id=a.role_id JOIN workforce_staff_members staff ON staff.id=u.staff_member_id
     JOIN centers c ON c.id=a.scope_id
     WHERE u.staff_member_id=shift.staff_member_id AND u.status='active' AND staff.status='active'
       AND a.scope_type='CENTER' AND a.scope_id=shift.center_id AND a.status='active' AND r.status='active' AND c.status='active'
       AND a.effective_from<=NEW.completed_at AND (a.effective_until IS NULL OR a.effective_until>NEW.completed_at)));
END;
