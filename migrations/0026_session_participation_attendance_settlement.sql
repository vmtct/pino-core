-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

ALTER TABLE bookings ADD COLUMN source_session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX idx_bookings_confirmed_swap_source
  ON bookings(student_profile_id,source_session_id)
  WHERE booking_basis='OCCURRENCE_SWAP' AND status='CONFIRMED';

CREATE TRIGGER booking_swap_source_shape_insert BEFORE INSERT ON bookings
WHEN (NEW.booking_basis='OCCURRENCE_SWAP')<>(NEW.source_session_id IS NOT NULL)
  OR (NEW.source_session_id IS NOT NULL AND NEW.source_session_id=NEW.session_id)
BEGIN SELECT RAISE(ABORT,'OCCURRENCE_SWAP_CONFLICT'); END;
CREATE TRIGGER booking_swap_source_shape_update BEFORE UPDATE OF booking_basis,source_session_id,session_id ON bookings
WHEN (NEW.booking_basis='OCCURRENCE_SWAP')<>(NEW.source_session_id IS NOT NULL)
  OR (NEW.source_session_id IS NOT NULL AND NEW.source_session_id=NEW.session_id)
BEGIN SELECT RAISE(ABORT,'OCCURRENCE_SWAP_CONFLICT'); END;
CREATE TRIGGER booking_swap_source_immutable BEFORE UPDATE OF source_session_id ON bookings
BEGIN SELECT RAISE(ABORT,'BOOKING_INVALID_STATE'); END;

DROP VIEW dated_capacity_breaches;
DROP VIEW dated_physical_demands;
CREATE VIEW dated_physical_demands AS
SELECT 'REGISTRATION' demand_type,r.id demand_id,r.session_id,s.running_class_id,s.learning_space_id,unixepoch(r.participation_starts_at_utc) starts_at_epoch,unixepoch(r.participation_ends_at_utc) ends_at_epoch
FROM registrations r JOIN sessions s ON s.id=r.session_id WHERE r.status='CONFIRMED' AND s.status='SCHEDULED'
UNION ALL
SELECT 'BOOKING',b.id,b.session_id,s.running_class_id,s.learning_space_id,unixepoch(b.participation_starts_at_utc),unixepoch(b.participation_ends_at_utc)
FROM bookings b JOIN sessions s ON s.id=b.session_id WHERE b.status='CONFIRMED' AND s.status='SCHEDULED'
UNION ALL
SELECT 'ENROLLMENT',min(e.id),s.id,s.running_class_id,s.learning_space_id,
  CASE WHEN s.delivery_topology='FLEXIBLE_STUDIO' THEN unixepoch(s.scheduled_starts_at)+((cast(substr(e.planned_entry_local_time,1,2) AS INTEGER)*60+cast(substr(e.planned_entry_local_time,4,2) AS INTEGER))-(cast(substr(s.scheduled_starts_local,12,2) AS INTEGER)*60+cast(substr(s.scheduled_starts_local,15,2) AS INTEGER)))*60 ELSE unixepoch(s.scheduled_starts_at) END,
  CASE WHEN s.delivery_topology='FLEXIBLE_STUDIO' THEN unixepoch(s.scheduled_starts_at)+((cast(substr(e.planned_entry_local_time,1,2) AS INTEGER)*60+cast(substr(e.planned_entry_local_time,4,2) AS INTEGER))-(cast(substr(s.scheduled_starts_local,12,2) AS INTEGER)*60+cast(substr(s.scheduled_starts_local,15,2) AS INTEGER))+e.planned_duration_minutes)*60 ELSE unixepoch(s.scheduled_ends_at) END
FROM sessions s JOIN enrollments e ON e.running_class_id=s.running_class_id JOIN subscriptions sub ON sub.id=e.subscription_id
WHERE s.status='SCHEDULED' AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
  AND NOT EXISTS (SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=e.subscription_id AND p.cancelled_at IS NULL AND p.starts_on_local_date<=s.local_date AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date))
  AND NOT EXISTS (SELECT 1 FROM bookings swap WHERE swap.student_profile_id=sub.student_profile_id AND swap.booking_basis='OCCURRENCE_SWAP' AND swap.status='CONFIRMED' AND swap.source_session_id=s.id)
GROUP BY s.id,e.seat_continuity_key;

CREATE VIEW dated_capacity_breaches AS
SELECT candidate.demand_type,candidate.demand_id,'RUNNING_CLASS' dimension FROM dated_physical_demands candidate JOIN sessions target ON target.id=candidate.session_id
WHERE target.hard_concurrent_capacity IS NOT NULL AND target.running_class_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM (SELECT candidate.starts_at_epoch event_at UNION SELECT d.starts_at_epoch FROM dated_physical_demands d WHERE d.session_id=candidate.session_id AND d.starts_at_epoch<candidate.ends_at_epoch AND candidate.starts_at_epoch<d.ends_at_epoch) events
  WHERE (SELECT count(*) FROM dated_physical_demands d WHERE d.session_id=candidate.session_id AND d.starts_at_epoch<=events.event_at AND events.event_at<d.ends_at_epoch)>target.hard_concurrent_capacity)
UNION ALL
SELECT candidate.demand_type,candidate.demand_id,'LEARNING_SPACE' FROM dated_physical_demands candidate JOIN sessions target ON target.id=candidate.session_id
WHERE target.learning_space_hard_concurrent_capacity IS NOT NULL AND target.learning_space_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM (SELECT candidate.starts_at_epoch event_at UNION SELECT d.starts_at_epoch FROM dated_physical_demands d WHERE d.learning_space_id=target.learning_space_id AND d.starts_at_epoch<candidate.ends_at_epoch AND candidate.starts_at_epoch<d.ends_at_epoch) events
  WHERE (SELECT count(*) FROM dated_physical_demands d WHERE d.learning_space_id=target.learning_space_id AND d.starts_at_epoch<=events.event_at AND events.event_at<d.ends_at_epoch)>target.learning_space_hard_concurrent_capacity);

CREATE TABLE session_participations (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  participation_basis TEXT NOT NULL CHECK(participation_basis IN ('RECURRING','EXPLORE','MAKE_UP','PAID_EXTRA','CAMPAIGN_EVENT','AUTHORIZED_EXCEPTION','OCCURRENCE_SWAP','ADVANCE_UNIT','RENEWAL_GRACE')),
  commercial_consequence TEXT NOT NULL CHECK(commercial_consequence IN ('CONSUME_SERVICE_UNIT','NO_SERVICE_UNIT','DEFERRED_RENEWAL_GRACE')),
  subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  enrollment_id TEXT REFERENCES enrollments(id) ON DELETE RESTRICT,
  booking_id TEXT REFERENCES bookings(id) ON DELETE RESTRICT,
  registration_id TEXT REFERENCES registrations(id) ON DELETE RESTRICT,
  renewal_grace_authorization_id TEXT REFERENCES renewal_grace_authorizations(id) ON DELETE RESTRICT,
  source_attendance_id TEXT REFERENCES attendance_records(id) ON DELETE RESTRICT,
  source_session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT,
  authorized_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  authorization_reason TEXT CHECK(authorization_reason IS NULL OR length(trim(authorization_reason)) BETWEEN 1 AND 500),
  settled_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(student_profile_id,session_id),
  CHECK(source_session_id IS NULL OR source_session_id<>session_id),
  CHECK(
    (participation_basis='RECURRING' AND commercial_consequence='CONSUME_SERVICE_UNIT' AND subscription_id IS NOT NULL AND enrollment_id IS NOT NULL AND booking_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis IN ('EXPLORE','PAID_EXTRA','CAMPAIGN_EVENT') AND commercial_consequence='NO_SERVICE_UNIT' AND ((booking_id IS NOT NULL)<>(registration_id IS NOT NULL)) AND subscription_id IS NULL AND enrollment_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='MAKE_UP' AND commercial_consequence='NO_SERVICE_UNIT' AND booking_id IS NOT NULL AND source_attendance_id IS NOT NULL AND subscription_id IS NULL AND enrollment_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='OCCURRENCE_SWAP' AND commercial_consequence='CONSUME_SERVICE_UNIT' AND booking_id IS NOT NULL AND subscription_id IS NOT NULL AND source_session_id IS NOT NULL AND enrollment_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='ADVANCE_UNIT' AND commercial_consequence='CONSUME_SERVICE_UNIT' AND booking_id IS NOT NULL AND subscription_id IS NOT NULL AND enrollment_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='RENEWAL_GRACE' AND commercial_consequence='DEFERRED_RENEWAL_GRACE' AND renewal_grace_authorization_id IS NOT NULL AND subscription_id IS NULL AND enrollment_id IS NULL AND booking_id IS NULL AND registration_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL AND authorized_by_user_id IS NULL AND authorization_reason IS NULL)
    OR (participation_basis='AUTHORIZED_EXCEPTION' AND commercial_consequence IN ('CONSUME_SERVICE_UNIT','NO_SERVICE_UNIT') AND authorized_by_user_id IS NOT NULL AND authorization_reason IS NOT NULL AND ((commercial_consequence='CONSUME_SERVICE_UNIT' AND subscription_id IS NOT NULL) OR (commercial_consequence='NO_SERVICE_UNIT' AND subscription_id IS NULL)) AND enrollment_id IS NULL AND registration_id IS NULL AND renewal_grace_authorization_id IS NULL AND source_attendance_id IS NULL AND source_session_id IS NULL)
  )
);
CREATE UNIQUE INDEX idx_participation_make_up_source ON session_participations(source_attendance_id) WHERE participation_basis='MAKE_UP';
CREATE UNIQUE INDEX idx_participation_swap_source ON session_participations(student_profile_id,source_session_id) WHERE participation_basis='OCCURRENCE_SWAP';
CREATE INDEX idx_participation_session ON session_participations(session_id,participation_basis);
CREATE INDEX idx_participation_grace ON session_participations(renewal_grace_authorization_id,settled_at) WHERE participation_basis='RENEWAL_GRACE';

CREATE TABLE attendance_records (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_participation_id TEXT NOT NULL UNIQUE REFERENCES session_participations(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('PRESENT','ABSENT')),
  late INTEGER NOT NULL DEFAULT 0 CHECK(late IN (0,1)),
  late_detail TEXT CHECK(late_detail IS NULL OR length(trim(late_detail)) BETWEEN 1 AND 500),
  left_early INTEGER NOT NULL DEFAULT 0 CHECK(left_early IN (0,1)),
  left_early_detail TEXT CHECK(left_early_detail IS NULL OR length(trim(left_early_detail)) BETWEEN 1 AND 500),
  note TEXT CHECK(note IS NULL OR length(trim(note)) BETWEEN 1 AND 2000),
  recorded_at TEXT NOT NULL,
  recorded_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  corrected_at TEXT,
  corrected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  correction_reason TEXT CHECK(correction_reason IS NULL OR length(trim(correction_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((corrected_at IS NULL AND corrected_by_user_id IS NULL AND correction_reason IS NULL) OR (corrected_at IS NOT NULL AND corrected_by_user_id IS NOT NULL AND correction_reason IS NOT NULL))
);

CREATE TRIGGER participation_source_guard BEFORE INSERT ON session_participations WHEN
  NOT EXISTS(SELECT 1 FROM sessions s WHERE s.id=NEW.session_id AND s.status<>'CANCELLED')
  OR (NEW.participation_basis='RECURRING' AND NOT EXISTS(SELECT 1 FROM sessions s JOIN enrollments e ON e.id=NEW.enrollment_id JOIN subscriptions sub ON sub.id=NEW.subscription_id WHERE s.id=NEW.session_id AND s.running_class_id=e.running_class_id AND e.subscription_id=sub.id AND sub.student_profile_id=NEW.student_profile_id AND sub.path_program_id=s.path_program_id AND sub.lifecycle='ACTIVE' AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date) AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=sub.id AND p.cancelled_at IS NULL AND p.starts_on_local_date<=s.local_date AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date)) AND NOT EXISTS(SELECT 1 FROM bookings swap WHERE swap.student_profile_id=NEW.student_profile_id AND swap.booking_basis='OCCURRENCE_SWAP' AND swap.status='CONFIRMED' AND swap.source_session_id=NEW.session_id)))
  OR (NEW.participation_basis IN ('EXPLORE','PAID_EXTRA','CAMPAIGN_EVENT') AND NOT ((NEW.booking_id IS NOT NULL AND EXISTS(SELECT 1 FROM bookings b WHERE b.id=NEW.booking_id AND b.student_profile_id=NEW.student_profile_id AND b.session_id=NEW.session_id AND b.status='CONFIRMED' AND b.booking_basis=NEW.participation_basis)) OR (NEW.registration_id IS NOT NULL AND EXISTS(SELECT 1 FROM registrations r WHERE r.id=NEW.registration_id AND r.resolved_student_profile_id=NEW.student_profile_id AND r.session_id=NEW.session_id AND r.status='CONFIRMED'))))
  OR (NEW.participation_basis='MAKE_UP' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN attendance_records a ON a.id=NEW.source_attendance_id JOIN session_participations source ON source.id=a.session_participation_id JOIN sessions source_session ON source_session.id=source.session_id JOIN sessions target ON target.id=NEW.session_id WHERE b.id=NEW.booking_id AND b.student_profile_id=NEW.student_profile_id AND b.session_id=NEW.session_id AND b.status='CONFIRMED' AND b.booking_basis='MAKE_UP' AND a.status='ABSENT' AND source.student_profile_id=NEW.student_profile_id AND source.commercial_consequence='CONSUME_SERVICE_UNIT' AND source_session.path_program_id=target.path_program_id))
  OR (NEW.participation_basis='OCCURRENCE_SWAP' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN sessions source ON source.id=NEW.source_session_id JOIN sessions target ON target.id=NEW.session_id JOIN subscriptions sub ON sub.id=NEW.subscription_id JOIN enrollments e ON e.subscription_id=sub.id AND e.running_class_id=source.running_class_id WHERE b.id=NEW.booking_id AND b.student_profile_id=NEW.student_profile_id AND b.session_id=NEW.session_id AND b.source_session_id=NEW.source_session_id AND b.status='CONFIRMED' AND b.booking_basis='OCCURRENCE_SWAP' AND sub.student_profile_id=NEW.student_profile_id AND sub.path_program_id=target.path_program_id AND source.path_program_id=target.path_program_id AND sub.lifecycle='ACTIVE' AND e.effective_from_local_date<=source.local_date AND (e.effective_until_exclusive_local_date IS NULL OR source.local_date<e.effective_until_exclusive_local_date) AND NOT EXISTS(SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id WHERE p.student_profile_id=NEW.student_profile_id AND p.session_id=source.id)))
  OR (NEW.participation_basis='ADVANCE_UNIT' AND NOT EXISTS(SELECT 1 FROM bookings b JOIN subscriptions sub ON sub.id=NEW.subscription_id JOIN sessions s ON s.id=NEW.session_id WHERE b.id=NEW.booking_id AND b.student_profile_id=NEW.student_profile_id AND b.session_id=NEW.session_id AND b.status='CONFIRMED' AND b.booking_basis='ADVANCE_UNIT' AND sub.student_profile_id=NEW.student_profile_id AND sub.path_program_id=s.path_program_id AND sub.lifecycle='ACTIVE'))
  OR (NEW.participation_basis='AUTHORIZED_EXCEPTION' AND NEW.commercial_consequence='CONSUME_SERVICE_UNIT' AND NOT EXISTS(SELECT 1 FROM subscriptions sub JOIN sessions s ON s.id=NEW.session_id WHERE sub.id=NEW.subscription_id AND sub.student_profile_id=NEW.student_profile_id AND sub.path_program_id=s.path_program_id AND sub.lifecycle='ACTIVE'))
  OR (NEW.participation_basis='RENEWAL_GRACE' AND NOT EXISTS(SELECT 1 FROM renewal_grace_authorizations g JOIN sessions s ON s.id=NEW.session_id JOIN subscriptions sub ON sub.id=g.predecessor_subscription_id JOIN enrollments e ON e.subscription_id=sub.id AND e.running_class_id=s.running_class_id WHERE g.id=NEW.renewal_grace_authorization_id AND g.student_profile_id=NEW.student_profile_id AND g.path_program_id=s.path_program_id AND g.revoked_at IS NULL AND g.valid_from_local_date<=s.local_date AND s.local_date<g.valid_until_exclusive_local_date AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)))
BEGIN SELECT RAISE(ABORT,'PARTICIPATION_SOURCE_CONFLICT'); END;

CREATE TRIGGER participation_grace_limit BEFORE INSERT ON session_participations WHEN NEW.participation_basis='RENEWAL_GRACE' AND (SELECT count(*) FROM session_participations WHERE renewal_grace_authorization_id=NEW.renewal_grace_authorization_id)>=(SELECT max_occurrences FROM renewal_grace_authorizations WHERE id=NEW.renewal_grace_authorization_id)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_RENEWAL_GRACE_EXHAUSTED'); END;
CREATE TRIGGER participation_update_guard BEFORE UPDATE ON session_participations BEGIN SELECT RAISE(ABORT,'PARTICIPATION_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER participation_delete_guard BEFORE DELETE ON session_participations BEGIN SELECT RAISE(ABORT,'PARTICIPATION_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER attendance_session_guard BEFORE INSERT ON attendance_records WHEN NOT EXISTS(SELECT 1 FROM session_participations p JOIN sessions s ON s.id=p.session_id WHERE p.id=NEW.session_participation_id AND s.status IN ('DELIVERED','INTERRUPTED') OR p.id=NEW.session_participation_id AND s.status='SCHEDULED' AND NEW.recorded_at>=s.scheduled_starts_at)
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;
CREATE TRIGGER attendance_update_guard BEFORE UPDATE ON attendance_records WHEN NOT(NEW.session_participation_id=OLD.session_participation_id AND NEW.recorded_at=OLD.recorded_at AND NEW.recorded_by_user_id IS OLD.recorded_by_user_id AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1 AND NEW.corrected_at IS NOT NULL AND NEW.corrected_by_user_id IS NOT NULL AND NEW.correction_reason IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_CORRECTION_INVALID'); END;
CREATE TRIGGER attendance_delete_guard BEFORE DELETE ON attendance_records BEGIN SELECT RAISE(ABORT,'ATTENDANCE_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER session_attendance_cancellation_guard BEFORE UPDATE OF status ON sessions WHEN OLD.status='SCHEDULED' AND NEW.status='CANCELLED' AND EXISTS(SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id WHERE p.session_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;
