-- PAP-1235 / PAP-1064. Founder collision policy B, 2026-11-03.
-- Rebuild the existing canonical template table, preserving UUIDs and every legacy column.
-- Child facts are never deleted, updated, renamed, copied or rebuilt. RESTRICT FKs stay ON.
-- Defer only during the parent replacement; assert exact data and FK validity before reset.
PRAGMA defer_foreign_keys = ON;
CREATE TABLE pap1235_template_backup AS SELECT * FROM workforce_shift_templates;
DROP TABLE workforce_shift_templates;
CREATE TABLE workforce_shift_templates (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  scope_type TEXT NOT NULL DEFAULT 'CENTER' CHECK(scope_type IN ('GLOBAL','CENTER')),
  center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 64),
  display_label TEXT NOT NULL CHECK (length(trim(display_label)) BETWEEN 1 AND 160),
  start_local_time TEXT NOT NULL CHECK (start_local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_local_time <= '23:59'),
  end_local_time TEXT NOT NULL CHECK (end_local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_local_time <= '23:59' AND end_local_time > start_local_time),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(center_id, code),
  CHECK((scope_type='GLOBAL' AND center_id IS NULL) OR (scope_type='CENTER' AND center_id IS NOT NULL))
);
INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at,scope_type) SELECT id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at,'CENTER' FROM pap1235_template_backup;
CREATE INDEX idx_workforce_shift_templates_center_status
  ON workforce_shift_templates(center_id, status, start_local_time);
CREATE UNIQUE INDEX idx_workforce_shift_templates_global_code ON workforce_shift_templates(code) WHERE scope_type='GLOBAL';
CREATE TRIGGER workforce_shift_template_no_delete
BEFORE DELETE ON workforce_shift_templates
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_DELETE_FORBIDDEN');
END;
CREATE TRIGGER workforce_shift_template_status_only
BEFORE UPDATE ON workforce_shift_templates
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_IMMUTABLE')
  WHERE NEW.id <> OLD.id
     OR NEW.center_id IS NOT OLD.center_id
     OR NEW.scope_type <> OLD.scope_type
     OR NEW.created_at <> OLD.created_at;

  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_REFERENCED')
  WHERE (NEW.start_local_time <> OLD.start_local_time
     OR NEW.end_local_time <> OLD.end_local_time)
    AND (
      EXISTS (
        SELECT 1 FROM workforce_shift_assignments a
        WHERE a.shift_template_id = OLD.id
      )
      OR EXISTS (
        SELECT 1 FROM workforce_availability_items ai
        WHERE ai.shift_template_id = OLD.id
      )
    );
END;

-- Serial D1 writes enforce both directions, including INACTIVE records and code edits.
CREATE TRIGGER workforce_shift_template_code_insert BEFORE INSERT ON workforce_shift_templates
BEGIN
 SELECT RAISE(ABORT,'WORKFORCE_SHIFT_TEMPLATE_CODE_CONFLICT') WHERE EXISTS (
  SELECT 1 FROM workforce_shift_templates t WHERE t.id<>NEW.id AND t.code=NEW.code
   AND (NEW.scope_type='GLOBAL' OR t.scope_type='GLOBAL' OR t.center_id=NEW.center_id)
 );
END;

-- Serial D1 writes enforce both directions, including INACTIVE records and code edits.
CREATE TRIGGER workforce_shift_template_code_update BEFORE UPDATE OF code,scope_type,center_id ON workforce_shift_templates
BEGIN
 SELECT RAISE(ABORT,'WORKFORCE_SHIFT_TEMPLATE_CODE_CONFLICT') WHERE EXISTS (
  SELECT 1 FROM workforce_shift_templates t WHERE t.id<>NEW.id AND t.code=NEW.code
   AND (NEW.scope_type='GLOBAL' OR t.scope_type='GLOBAL' OR t.center_id=NEW.center_id)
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
    WHERE id = NEW.shift_template_id AND (scope_type='GLOBAL' OR center_id = NEW.center_id) AND status = 'ACTIVE'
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

DROP TRIGGER workforce_availability_item_context_insert;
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
      AND (st.scope_type='GLOBAL' OR st.center_id = s.center_id)
      AND st.status = 'ACTIVE'
  );
END;

CREATE TABLE pap1235_template_assertion(ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO pap1235_template_assertion SELECT
 NOT EXISTS(SELECT id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at FROM pap1235_template_backup EXCEPT SELECT id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at FROM workforce_shift_templates)
 AND NOT EXISTS(SELECT id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at FROM workforce_shift_templates EXCEPT SELECT id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at FROM pap1235_template_backup)
 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check);
DROP TABLE pap1235_template_assertion;
DROP TABLE pap1235_template_backup;
-- Replacement can leave SQLite's deferred violation counter stale despite valid FKs.
-- Reset ONLY after the enforced full foreign_key_check assertion above succeeds.
PRAGMA defer_foreign_keys = OFF;
