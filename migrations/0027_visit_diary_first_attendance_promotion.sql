-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

ALTER TABLE registrations ADD COLUMN no_show_recorded_at TEXT;
ALTER TABLE registrations ADD COLUMN no_show_recorded_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
ALTER TABLE registrations ADD COLUMN no_show_reason TEXT CHECK(no_show_reason IS NULL OR length(trim(no_show_reason)) BETWEEN 1 AND 500);
ALTER TABLE registrations ADD COLUMN no_show_voided_at TEXT;
ALTER TABLE registrations ADD COLUMN no_show_voided_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
ALTER TABLE registrations ADD COLUMN no_show_void_reason TEXT CHECK(no_show_void_reason IS NULL OR length(trim(no_show_void_reason)) BETWEEN 1 AND 500);

CREATE UNIQUE INDEX idx_student_profiles_source_registration ON student_profiles(source_registration_id) WHERE source_registration_id IS NOT NULL;

CREATE TRIGGER registration_no_show_shape_insert BEFORE INSERT ON registrations WHEN
  NOT ((NEW.no_show_recorded_at IS NULL AND NEW.no_show_recorded_by_user_id IS NULL AND NEW.no_show_reason IS NULL AND NEW.no_show_voided_at IS NULL AND NEW.no_show_voided_by_user_id IS NULL AND NEW.no_show_void_reason IS NULL)
    OR (NEW.no_show_recorded_at IS NOT NULL AND NEW.no_show_recorded_by_user_id IS NOT NULL AND NEW.no_show_reason IS NOT NULL AND NEW.no_show_voided_at IS NULL AND NEW.no_show_voided_by_user_id IS NULL AND NEW.no_show_void_reason IS NULL)
    OR (NEW.no_show_recorded_at IS NOT NULL AND NEW.no_show_recorded_by_user_id IS NOT NULL AND NEW.no_show_reason IS NOT NULL AND NEW.no_show_voided_at IS NOT NULL AND NEW.no_show_voided_by_user_id IS NOT NULL AND NEW.no_show_void_reason IS NOT NULL AND NEW.no_show_voided_at>=NEW.no_show_recorded_at))
BEGIN SELECT RAISE(ABORT,'REGISTRATION_NO_SHOW_INVALID'); END;
CREATE TRIGGER registration_no_show_shape_update BEFORE UPDATE OF no_show_recorded_at,no_show_recorded_by_user_id,no_show_reason,no_show_voided_at,no_show_voided_by_user_id,no_show_void_reason ON registrations WHEN
  (OLD.no_show_recorded_at IS NULL AND NOT (NEW.no_show_recorded_at IS NOT NULL AND NEW.no_show_recorded_by_user_id IS NOT NULL AND NEW.no_show_reason IS NOT NULL AND NEW.no_show_voided_at IS NULL AND NEW.no_show_voided_by_user_id IS NULL AND NEW.no_show_void_reason IS NULL))
  OR (OLD.no_show_recorded_at IS NOT NULL AND OLD.no_show_voided_at IS NULL AND NOT (NEW.no_show_recorded_at=OLD.no_show_recorded_at AND NEW.no_show_recorded_by_user_id=OLD.no_show_recorded_by_user_id AND NEW.no_show_reason=OLD.no_show_reason AND NEW.no_show_voided_at IS NOT NULL AND NEW.no_show_voided_by_user_id IS NOT NULL AND NEW.no_show_void_reason IS NOT NULL AND NEW.no_show_voided_at>=OLD.no_show_recorded_at))
  OR OLD.no_show_voided_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'REGISTRATION_NO_SHOW_INVALID'); END;

CREATE TABLE student_visits (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  checked_in_at TEXT NOT NULL,
  checked_out_at TEXT,
  source_registration_id TEXT REFERENCES registrations(id) ON DELETE RESTRICT,
  recorded_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  check_in_reason TEXT CHECK(check_in_reason IS NULL OR length(trim(check_in_reason)) BETWEEN 1 AND 500),
  checked_out_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  checkout_reason TEXT CHECK(checkout_reason IS NULL OR length(trim(checkout_reason)) BETWEEN 1 AND 500),
  corrected_at TEXT,
  corrected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  correction_reason TEXT CHECK(correction_reason IS NULL OR length(trim(correction_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((checked_out_at IS NULL AND checked_out_by_user_id IS NULL AND checkout_reason IS NULL) OR (checked_out_at>checked_in_at AND checked_out_by_user_id IS NOT NULL AND checkout_reason IS NOT NULL)),
  CHECK((corrected_at IS NULL AND corrected_by_user_id IS NULL AND correction_reason IS NULL) OR (corrected_at IS NOT NULL AND corrected_by_user_id IS NOT NULL AND correction_reason IS NOT NULL))
);
CREATE UNIQUE INDEX idx_student_visits_one_open ON student_visits(student_profile_id,center_id) WHERE checked_out_at IS NULL;
CREATE INDEX idx_student_visits_history ON student_visits(student_profile_id,checked_in_at,id);
CREATE TRIGGER student_visit_registration_guard BEFORE INSERT ON student_visits WHEN NEW.source_registration_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM registrations r JOIN sessions s ON s.id=r.session_id WHERE r.id=NEW.source_registration_id AND r.resolved_student_profile_id=NEW.student_profile_id AND s.center_id=NEW.center_id
)
BEGIN SELECT RAISE(ABORT,'VISIT_REGISTRATION_INVALID'); END;
CREATE TRIGGER student_visit_update_guard BEFORE UPDATE ON student_visits WHEN NOT(
  (OLD.checked_out_at IS NULL AND NEW.checked_out_at IS NOT NULL AND NEW.checked_out_at>OLD.checked_in_at AND NEW.checked_out_by_user_id IS NOT NULL AND NEW.checkout_reason IS NOT NULL
    AND NEW.student_profile_id=OLD.student_profile_id AND NEW.center_id=OLD.center_id AND NEW.checked_in_at=OLD.checked_in_at AND NEW.source_registration_id IS OLD.source_registration_id
    AND NEW.recorded_by_user_id IS OLD.recorded_by_user_id AND NEW.check_in_reason IS OLD.check_in_reason AND NEW.corrected_at IS OLD.corrected_at AND NEW.corrected_by_user_id IS OLD.corrected_by_user_id AND NEW.correction_reason IS OLD.correction_reason AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1)
  OR (NEW.student_profile_id=OLD.student_profile_id AND NEW.center_id=OLD.center_id AND NEW.source_registration_id IS OLD.source_registration_id AND NEW.recorded_by_user_id IS OLD.recorded_by_user_id
    AND NEW.checked_out_by_user_id IS OLD.checked_out_by_user_id AND (NEW.checked_out_at IS NULL)=(OLD.checked_out_at IS NULL) AND (NEW.checked_out_at IS NULL OR NEW.checked_out_at>NEW.checked_in_at)
    AND NEW.corrected_at IS NOT NULL AND NEW.corrected_by_user_id IS NOT NULL AND NEW.correction_reason IS NOT NULL AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1)
)
BEGIN SELECT RAISE(ABORT,'VISIT_INVALID_STATE'); END;
CREATE TRIGGER student_visit_delete_guard BEFORE DELETE ON student_visits BEGIN SELECT RAISE(ABORT,'VISIT_HISTORY_IMMUTABLE'); END;

CREATE TABLE classroom_diaries (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_participation_id TEXT NOT NULL UNIQUE REFERENCES session_participations(id) ON DELETE RESTRICT,
  syllabus_id TEXT NOT NULL REFERENCES syllabi(id) ON DELETE RESTRICT,
  learning_owner_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  learning_note TEXT CHECK(learning_note IS NULL OR length(trim(learning_note)) BETWEEN 1 AND 4000),
  observation TEXT CHECK(observation IS NULL OR length(trim(observation)) BETWEEN 1 AND 4000),
  corrected_at TEXT,
  corrected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  correction_reason TEXT CHECK(correction_reason IS NULL OR length(trim(correction_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((corrected_at IS NULL AND corrected_by_user_id IS NULL AND correction_reason IS NULL) OR (corrected_at IS NOT NULL AND corrected_by_user_id IS NOT NULL AND correction_reason IS NOT NULL))
);
CREATE TRIGGER classroom_diary_attendance_insert BEFORE INSERT ON classroom_diaries WHEN NOT EXISTS(
  SELECT 1 FROM attendance_records a WHERE a.session_participation_id=NEW.session_participation_id AND a.status='PRESENT'
)
BEGIN SELECT RAISE(ABORT,'DIARY_INVALID_ATTENDANCE'); END;
CREATE TRIGGER classroom_diary_syllabus_path_insert BEFORE INSERT ON classroom_diaries WHEN NOT EXISTS(
  SELECT 1 FROM session_participations p JOIN sessions s ON s.id=p.session_id JOIN syllabi y ON y.id=NEW.syllabus_id
  WHERE p.id=NEW.session_participation_id AND y.path_program_id=s.path_program_id
)
BEGIN SELECT RAISE(ABORT,'DIARY_SYLLABUS_PATH_MISMATCH'); END;
CREATE TRIGGER classroom_diary_update_guard BEFORE UPDATE ON classroom_diaries WHEN NOT(
  NEW.session_participation_id=OLD.session_participation_id AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
  AND NEW.corrected_at IS NOT NULL AND NEW.corrected_by_user_id IS NOT NULL AND NEW.correction_reason IS NOT NULL
)
BEGIN SELECT RAISE(ABORT,'DIARY_CORRECTION_INVALID'); END;
CREATE TRIGGER classroom_diary_delete_guard BEFORE DELETE ON classroom_diaries BEGIN SELECT RAISE(ABORT,'DIARY_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER house_membership_attendance_guard BEFORE INSERT ON house_memberships WHEN NOT EXISTS(
  SELECT 1 FROM attendance_records a JOIN session_participations p ON p.id=a.session_participation_id
  WHERE a.id=NEW.source_attendance_id AND a.status='PRESENT' AND p.student_profile_id=NEW.student_id
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ATTENDANCE_INVALID'); END;
CREATE TRIGGER house_membership_registration_guard BEFORE INSERT ON house_memberships WHEN NEW.source_registration_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM registrations r JOIN session_participations p ON p.registration_id=r.id JOIN attendance_records a ON a.session_participation_id=p.id
  WHERE r.id=NEW.source_registration_id AND r.resolved_student_profile_id=NEW.student_id AND a.id=NEW.source_attendance_id AND a.status='PRESENT'
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_REGISTRATION_INVALID'); END;

CREATE TRIGGER registration_no_show_participation_guard BEFORE INSERT ON session_participations WHEN NEW.registration_id IS NOT NULL AND EXISTS(
  SELECT 1 FROM registrations r WHERE r.id=NEW.registration_id AND r.no_show_recorded_at IS NOT NULL AND r.no_show_voided_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'REGISTRATION_NO_SHOW_INVALID'); END;
CREATE TRIGGER registration_settlement_cancellation_guard BEFORE UPDATE OF status ON registrations WHEN NEW.status='CANCELLED' AND EXISTS(
  SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id WHERE p.registration_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'REGISTRATION_SETTLED'); END;
CREATE TRIGGER booking_settlement_cancellation_guard BEFORE UPDATE OF status ON bookings WHEN NEW.status='CANCELLED' AND EXISTS(
  SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id WHERE p.booking_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'BOOKING_SETTLED'); END;
