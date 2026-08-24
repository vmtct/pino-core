-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

ALTER TABLE classroom_diaries ADD COLUMN record_state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(record_state IN ('ACTIVE','VOIDED'));
ALTER TABLE classroom_diaries ADD COLUMN state_changed_at TEXT;
ALTER TABLE classroom_diaries ADD COLUMN state_changed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
ALTER TABLE classroom_diaries ADD COLUMN state_change_reason TEXT CHECK(state_change_reason IS NULL OR length(trim(state_change_reason)) BETWEEN 1 AND 500);

CREATE INDEX idx_classroom_diaries_state ON classroom_diaries(record_state,session_participation_id);

CREATE TRIGGER classroom_diary_state_shape_insert BEFORE INSERT ON classroom_diaries WHEN
  NEW.record_state<>'ACTIVE'
  OR NEW.state_changed_at IS NOT NULL
  OR NEW.state_changed_by_user_id IS NOT NULL
  OR NEW.state_change_reason IS NOT NULL
BEGIN SELECT RAISE(ABORT,'DIARY_INVALID_STATE'); END;

CREATE TRIGGER classroom_diary_state_shape_update BEFORE UPDATE ON classroom_diaries WHEN
  (OLD.record_state='ACTIVE' AND NEW.record_state='ACTIVE' AND NOT(
    NEW.state_changed_at IS OLD.state_changed_at
    AND NEW.state_changed_by_user_id IS OLD.state_changed_by_user_id
    AND NEW.state_change_reason IS OLD.state_change_reason
  ))
  OR (OLD.record_state='ACTIVE' AND NEW.record_state='VOIDED' AND NOT(
    NEW.state_changed_at IS NOT NULL
    AND NEW.state_changed_by_user_id IS NOT NULL
    AND NEW.state_change_reason IS NOT NULL
    AND NEW.syllabus_id=OLD.syllabus_id
    AND NEW.learning_owner_staff_id=OLD.learning_owner_staff_id
    AND NEW.learning_note IS OLD.learning_note
    AND NEW.observation IS OLD.observation
  ))
  OR (OLD.record_state='VOIDED' AND NEW.record_state='ACTIVE' AND NOT(
    NEW.state_changed_at IS NOT NULL
    AND NEW.state_changed_by_user_id IS NOT NULL
    AND NEW.state_change_reason IS NOT NULL
  ))
  OR (OLD.record_state='VOIDED' AND NEW.record_state='VOIDED')
BEGIN SELECT RAISE(ABORT,'DIARY_INVALID_STATE'); END;

CREATE TRIGGER classroom_diary_active_attendance_update BEFORE UPDATE ON classroom_diaries WHEN
  NEW.record_state='ACTIVE'
  AND NOT EXISTS(
    SELECT 1 FROM attendance_records a
    WHERE a.session_participation_id=NEW.session_participation_id AND a.status='PRESENT'
  )
BEGIN SELECT RAISE(ABORT,'DIARY_INVALID_ATTENDANCE'); END;

CREATE TRIGGER classroom_diary_syllabus_path_update BEFORE UPDATE OF syllabus_id ON classroom_diaries WHEN NOT EXISTS(
  SELECT 1 FROM session_participations p JOIN sessions s ON s.id=p.session_id JOIN syllabi y ON y.id=NEW.syllabus_id
  WHERE p.id=NEW.session_participation_id AND y.path_program_id=s.path_program_id
)
BEGIN SELECT RAISE(ABORT,'DIARY_SYLLABUS_PATH_MISMATCH'); END;

CREATE TRIGGER attendance_active_diary_guard BEFORE UPDATE OF status ON attendance_records WHEN
  OLD.status='PRESENT'
  AND NEW.status='ABSENT'
  AND EXISTS(
    SELECT 1 FROM classroom_diaries d
    WHERE d.session_participation_id=OLD.session_participation_id AND d.record_state='ACTIVE'
  )
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_DIARY_RECONCILIATION_REQUIRED'); END;

CREATE TRIGGER attendance_diary_correction_receipt_guard BEFORE INSERT ON command_receipts WHEN
  NEW.command_scope='participation.attendance.correct_outcome'
  AND NOT EXISTS(
    SELECT 1
    FROM attendance_records a
    JOIN classroom_diaries d ON d.id=json_extract(NEW.result_json,'$.diaryId') AND d.session_participation_id=a.session_participation_id
    WHERE a.id=json_extract(NEW.result_json,'$.attendanceId')
      AND a.status=json_extract(NEW.result_json,'$.status')
      AND ((a.status='PRESENT' AND d.record_state='ACTIVE') OR (a.status='ABSENT' AND d.record_state='VOIDED'))
  )
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_DIARY_RECONCILIATION_REQUIRED'); END;

CREATE TRIGGER piano_milestone_active_diary_guard BEFORE INSERT ON piano_milestone_achievements WHEN
  NEW.source_classroom_diary_id IS NOT NULL
  AND NOT EXISTS(
    SELECT 1 FROM classroom_diaries d
    WHERE d.id=NEW.source_classroom_diary_id AND d.record_state='ACTIVE'
  )
BEGIN SELECT RAISE(ABORT,'PIANO_MILESTONE_SOURCE_INVALID'); END;
