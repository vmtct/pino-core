-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE registrations (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  birth_year INTEGER NOT NULL CHECK (birth_year BETWEEN 1900 AND 2100),
  birth_month INTEGER NOT NULL CHECK (birth_month BETWEEN 1 AND 12),
  birth_day INTEGER,
  birth_precision TEXT NOT NULL CHECK (birth_precision IN ('YEAR_MONTH','FULL_DATE')),
  guardian_display_name TEXT CHECK (guardian_display_name IS NULL OR length(trim(guardian_display_name)) BETWEEN 1 AND 160),
  contact_type TEXT NOT NULL CHECK (contact_type IN ('PHONE','EMAIL')),
  normalized_contact_value TEXT NOT NULL CHECK (length(normalized_contact_value) BETWEEN 3 AND 320),
  source_type TEXT NOT NULL CHECK (source_type IN ('PUBLIC_ACQUISITION','BRING_A_FRIEND','SIBLING','STAFF_INTAKE','CAMPAIGN')),
  sponsor_house_membership_id TEXT REFERENCES house_memberships(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','CONFIRMED','REJECTED','CANCELLED','EXPIRED')),
  participation_starts_at_utc TEXT NOT NULL,
  participation_ends_at_utc TEXT NOT NULL CHECK (participation_ends_at_utc>participation_starts_at_utc),
  expires_at TEXT,
  arrived_at TEXT,
  resolved_student_profile_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
  resolved_at TEXT,
  capacity_status_at_admission TEXT CHECK (capacity_status_at_admission IS NULL OR capacity_status_at_admission IN ('AVAILABLE','ABOVE_OPTIMAL')),
  capacity_decision_json TEXT CHECK (capacity_decision_json IS NULL OR json_valid(capacity_decision_json) AND length(capacity_decision_json)<=8000),
  admission_policy_version_id TEXT REFERENCES policy_versions(id) ON DELETE RESTRICT,
  confirmed_at TEXT,
  confirmed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  rejected_at TEXT,
  rejected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR length(trim(rejection_reason)) BETWEEN 1 AND 500),
  cancelled_at TEXT,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 500),
  expired_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  CHECK ((birth_precision='YEAR_MONTH' AND birth_day IS NULL) OR (birth_precision='FULL_DATE' AND birth_day BETWEEN 1 AND CASE WHEN birth_month IN (1,3,5,7,8,10,12) THEN 31 WHEN birth_month IN (4,6,9,11) THEN 30 WHEN birth_month=2 AND (birth_year%400=0 OR (birth_year%4=0 AND birth_year%100<>0)) THEN 29 ELSE 28 END)),
  CHECK ((contact_type='EMAIL' AND normalized_contact_value=lower(normalized_contact_value) AND instr(normalized_contact_value,'@')>1) OR (contact_type='PHONE' AND substr(normalized_contact_value,1,1)='+' AND length(normalized_contact_value) BETWEEN 9 AND 16 AND ltrim(substr(normalized_contact_value,2),'0123456789')='')),
  CHECK ((source_type='BRING_A_FRIEND' AND sponsor_house_membership_id IS NOT NULL) OR (source_type<>'BRING_A_FRIEND' AND sponsor_house_membership_id IS NULL)),
  CHECK ((resolved_student_profile_id IS NULL AND resolved_at IS NULL) OR (resolved_student_profile_id IS NOT NULL AND resolved_at IS NOT NULL)),
  CHECK ((capacity_status_at_admission IS NULL AND capacity_decision_json IS NULL) OR (capacity_status_at_admission IS NOT NULL AND capacity_decision_json IS NOT NULL)),
  CHECK (
    (status='SUBMITTED' AND confirmed_at IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND expired_at IS NULL AND capacity_status_at_admission IS NULL)
    OR (status='CONFIRMED' AND confirmed_at IS NOT NULL AND rejected_at IS NULL AND rejection_reason IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND expired_at IS NULL AND capacity_status_at_admission IS NOT NULL)
    OR (status='REJECTED' AND confirmed_at IS NULL AND rejected_at IS NOT NULL AND rejected_by_user_id IS NOT NULL AND rejection_reason IS NOT NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND expired_at IS NULL AND capacity_status_at_admission IS NULL)
    OR (status='CANCELLED' AND rejected_at IS NULL AND rejection_reason IS NULL AND cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL AND expired_at IS NULL)
    OR (status='EXPIRED' AND confirmed_at IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND expired_at IS NOT NULL AND capacity_status_at_admission IS NULL)
  )
);
CREATE INDEX idx_registrations_session_status ON registrations(session_id,status,participation_starts_at_utc);
CREATE INDEX idx_registrations_contact_session ON registrations(contact_type,normalized_contact_value,session_id,status);
CREATE INDEX idx_registrations_resolved_student ON registrations(resolved_student_profile_id) WHERE resolved_student_profile_id IS NOT NULL;

CREATE TABLE bookings (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  booking_basis TEXT NOT NULL CHECK (booking_basis IN ('EXPLORE','MAKE_UP','PAID_EXTRA','CAMPAIGN_EVENT','AUTHORIZED_EXCEPTION','OCCURRENCE_SWAP','ADVANCE_UNIT')),
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','CONFIRMED','REJECTED','CANCELLED','EXPIRED')),
  participation_starts_at_utc TEXT NOT NULL,
  participation_ends_at_utc TEXT NOT NULL CHECK (participation_ends_at_utc>participation_starts_at_utc),
  expires_at TEXT,
  source_reference TEXT CHECK (source_reference IS NULL OR length(trim(source_reference)) BETWEEN 1 AND 500),
  authorized_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  authorization_reason TEXT CHECK (authorization_reason IS NULL OR length(trim(authorization_reason)) BETWEEN 1 AND 500),
  capacity_status_at_admission TEXT CHECK (capacity_status_at_admission IS NULL OR capacity_status_at_admission IN ('AVAILABLE','ABOVE_OPTIMAL')),
  capacity_decision_json TEXT CHECK (capacity_decision_json IS NULL OR json_valid(capacity_decision_json) AND length(capacity_decision_json)<=8000),
  admission_policy_version_id TEXT REFERENCES policy_versions(id) ON DELETE RESTRICT,
  confirmed_at TEXT,
  confirmed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  rejected_at TEXT,
  rejected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR length(trim(rejection_reason)) BETWEEN 1 AND 500),
  cancelled_at TEXT,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 500),
  expired_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  CHECK ((booking_basis='AUTHORIZED_EXCEPTION' AND authorized_by_user_id IS NOT NULL AND authorization_reason IS NOT NULL) OR (booking_basis<>'AUTHORIZED_EXCEPTION' AND (authorized_by_user_id IS NULL)=(authorization_reason IS NULL))),
  CHECK ((capacity_status_at_admission IS NULL AND capacity_decision_json IS NULL) OR (capacity_status_at_admission IS NOT NULL AND capacity_decision_json IS NOT NULL)),
  CHECK (
    (status='REQUESTED' AND confirmed_at IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND expired_at IS NULL AND capacity_status_at_admission IS NULL)
    OR (status='CONFIRMED' AND confirmed_at IS NOT NULL AND rejected_at IS NULL AND rejection_reason IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND expired_at IS NULL AND capacity_status_at_admission IS NOT NULL)
    OR (status='REJECTED' AND confirmed_at IS NULL AND rejected_at IS NOT NULL AND rejected_by_user_id IS NOT NULL AND rejection_reason IS NOT NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND expired_at IS NULL AND capacity_status_at_admission IS NULL)
    OR (status='CANCELLED' AND rejected_at IS NULL AND rejection_reason IS NULL AND cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL AND expired_at IS NULL)
    OR (status='EXPIRED' AND confirmed_at IS NULL AND rejected_at IS NULL AND rejection_reason IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND expired_at IS NOT NULL AND capacity_status_at_admission IS NULL)
  )
);
CREATE INDEX idx_bookings_session_status ON bookings(session_id,status,participation_starts_at_utc);
CREATE INDEX idx_bookings_student_history ON bookings(student_profile_id,session_id,created_at);
CREATE UNIQUE INDEX idx_bookings_active_student_session ON bookings(student_profile_id,session_id) WHERE status IN ('REQUESTED','CONFIRMED');

CREATE VIEW dated_physical_demands AS
SELECT 'REGISTRATION' demand_type,r.id demand_id,r.session_id,s.running_class_id,s.learning_space_id,
  unixepoch(r.participation_starts_at_utc) starts_at_epoch,unixepoch(r.participation_ends_at_utc) ends_at_epoch
FROM registrations r JOIN sessions s ON s.id=r.session_id
WHERE r.status='CONFIRMED' AND s.status='SCHEDULED'
UNION ALL
SELECT 'BOOKING',b.id,b.session_id,s.running_class_id,s.learning_space_id,
  unixepoch(b.participation_starts_at_utc),unixepoch(b.participation_ends_at_utc)
FROM bookings b JOIN sessions s ON s.id=b.session_id
WHERE b.status='CONFIRMED' AND s.status='SCHEDULED'
UNION ALL
SELECT 'ENROLLMENT',min(e.id),s.id,s.running_class_id,s.learning_space_id,
  CASE WHEN s.delivery_topology='FLEXIBLE_STUDIO' THEN unixepoch(s.scheduled_starts_at)+((cast(substr(e.planned_entry_local_time,1,2) AS INTEGER)*60+cast(substr(e.planned_entry_local_time,4,2) AS INTEGER))-(cast(substr(s.scheduled_starts_local,12,2) AS INTEGER)*60+cast(substr(s.scheduled_starts_local,15,2) AS INTEGER)))*60 ELSE unixepoch(s.scheduled_starts_at) END,
  CASE WHEN s.delivery_topology='FLEXIBLE_STUDIO' THEN unixepoch(s.scheduled_starts_at)+((cast(substr(e.planned_entry_local_time,1,2) AS INTEGER)*60+cast(substr(e.planned_entry_local_time,4,2) AS INTEGER))-(cast(substr(s.scheduled_starts_local,12,2) AS INTEGER)*60+cast(substr(s.scheduled_starts_local,15,2) AS INTEGER))+e.planned_duration_minutes)*60 ELSE unixepoch(s.scheduled_ends_at) END
FROM sessions s JOIN enrollments e ON e.running_class_id=s.running_class_id
WHERE s.status='SCHEDULED' AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
  AND NOT EXISTS (SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=e.subscription_id AND p.cancelled_at IS NULL AND p.starts_on_local_date<=s.local_date AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date))
GROUP BY s.id,e.seat_continuity_key;

CREATE VIEW dated_capacity_breaches AS
SELECT candidate.demand_type,candidate.demand_id,'RUNNING_CLASS' dimension
FROM dated_physical_demands candidate JOIN sessions target ON target.id=candidate.session_id
WHERE target.hard_concurrent_capacity IS NOT NULL AND target.running_class_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM (
    SELECT candidate.starts_at_epoch event_at
    UNION
    SELECT d.starts_at_epoch FROM dated_physical_demands d WHERE d.session_id=candidate.session_id AND d.starts_at_epoch<candidate.ends_at_epoch AND candidate.starts_at_epoch<d.ends_at_epoch
  ) events
  WHERE (SELECT count(*) FROM dated_physical_demands d WHERE d.session_id=candidate.session_id AND d.starts_at_epoch<=events.event_at AND events.event_at<d.ends_at_epoch)>target.hard_concurrent_capacity
)
UNION ALL
SELECT candidate.demand_type,candidate.demand_id,'LEARNING_SPACE'
FROM dated_physical_demands candidate JOIN sessions target ON target.id=candidate.session_id
WHERE target.learning_space_hard_concurrent_capacity IS NOT NULL AND target.learning_space_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM (
    SELECT candidate.starts_at_epoch event_at
    UNION
    SELECT d.starts_at_epoch FROM dated_physical_demands d WHERE d.learning_space_id=target.learning_space_id AND d.starts_at_epoch<candidate.ends_at_epoch AND candidate.starts_at_epoch<d.ends_at_epoch
  ) events
  WHERE (SELECT count(*) FROM dated_physical_demands d WHERE d.learning_space_id=target.learning_space_id AND d.starts_at_epoch<=events.event_at AND events.event_at<d.ends_at_epoch)>target.learning_space_hard_concurrent_capacity
);

CREATE TRIGGER registration_session_interval_insert BEFORE INSERT ON registrations
WHEN NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id=NEW.session_id AND s.status='SCHEDULED' AND unixepoch(NEW.participation_starts_at_utc)>=unixepoch(s.scheduled_starts_at) AND unixepoch(NEW.participation_ends_at_utc)<=unixepoch(s.scheduled_ends_at) AND unixepoch(NEW.participation_starts_at_utc)<unixepoch(NEW.participation_ends_at_utc))
BEGIN SELECT RAISE(ABORT,'DATED_RESERVATION_CONFLICT'); END;
CREATE TRIGGER booking_session_interval_insert BEFORE INSERT ON bookings
WHEN NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id=NEW.session_id AND s.status='SCHEDULED' AND unixepoch(NEW.participation_starts_at_utc)>=unixepoch(s.scheduled_starts_at) AND unixepoch(NEW.participation_ends_at_utc)<=unixepoch(s.scheduled_ends_at) AND unixepoch(NEW.participation_starts_at_utc)<unixepoch(NEW.participation_ends_at_utc))
BEGIN SELECT RAISE(ABORT,'DATED_RESERVATION_CONFLICT'); END;

CREATE TRIGGER registration_lifecycle_update BEFORE UPDATE ON registrations
WHEN NEW.version<>OLD.version+1 OR NOT (NEW.status=OLD.status OR (OLD.status='SUBMITTED' AND NEW.status IN ('CONFIRMED','REJECTED','CANCELLED','EXPIRED')) OR (OLD.status='CONFIRMED' AND NEW.status='CANCELLED'))
BEGIN SELECT RAISE(ABORT,'REGISTRATION_INVALID_STATE'); END;
CREATE TRIGGER booking_lifecycle_update BEFORE UPDATE ON bookings
WHEN NEW.version<>OLD.version+1 OR NOT (NEW.status=OLD.status OR (OLD.status='REQUESTED' AND NEW.status IN ('CONFIRMED','REJECTED','CANCELLED','EXPIRED')) OR (OLD.status='CONFIRMED' AND NEW.status='CANCELLED'))
BEGIN SELECT RAISE(ABORT,'BOOKING_INVALID_STATE'); END;

CREATE TRIGGER registration_structural_immutable BEFORE UPDATE OF session_id,display_name,birth_year,birth_month,birth_day,birth_precision,guardian_display_name,contact_type,normalized_contact_value,source_type,sponsor_house_membership_id,participation_starts_at_utc,participation_ends_at_utc,expires_at ON registrations
BEGIN SELECT RAISE(ABORT,'REGISTRATION_INVALID_STATE'); END;
CREATE TRIGGER booking_structural_immutable BEFORE UPDATE OF student_profile_id,session_id,booking_basis,participation_starts_at_utc,participation_ends_at_utc,expires_at,source_reference,authorized_by_user_id,authorization_reason ON bookings
BEGIN SELECT RAISE(ABORT,'BOOKING_INVALID_STATE'); END;
CREATE TRIGGER registration_resolution_immutable BEFORE UPDATE OF resolved_student_profile_id,resolved_at ON registrations WHEN OLD.resolved_student_profile_id IS NOT NULL OR NEW.resolved_student_profile_id IS NULL OR NEW.resolved_at IS NULL
BEGIN SELECT RAISE(ABORT,'REGISTRATION_INVALID_STATE'); END;
CREATE TRIGGER registration_arrival_immutable BEFORE UPDATE OF arrived_at ON registrations WHEN OLD.arrived_at IS NOT NULL OR NEW.arrived_at IS NULL
BEGIN SELECT RAISE(ABORT,'REGISTRATION_INVALID_STATE'); END;
CREATE TRIGGER registration_admission_provenance_immutable BEFORE UPDATE OF capacity_status_at_admission,capacity_decision_json,admission_policy_version_id,confirmed_at,confirmed_by_user_id ON registrations WHEN OLD.confirmed_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'REGISTRATION_INVALID_STATE'); END;
CREATE TRIGGER booking_admission_provenance_immutable BEFORE UPDATE OF capacity_status_at_admission,capacity_decision_json,admission_policy_version_id,confirmed_at,confirmed_by_user_id ON bookings WHEN OLD.confirmed_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'BOOKING_INVALID_STATE'); END;

CREATE TRIGGER registration_confirm_session AFTER INSERT ON registrations WHEN NEW.status='CONFIRMED' AND NOT EXISTS (SELECT 1 FROM sessions WHERE id=NEW.session_id AND status='SCHEDULED')
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;
CREATE TRIGGER registration_confirm_session_update AFTER UPDATE OF status ON registrations WHEN NEW.status='CONFIRMED' AND OLD.status<>'CONFIRMED' AND NOT EXISTS (SELECT 1 FROM sessions WHERE id=NEW.session_id AND status='SCHEDULED')
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;
CREATE TRIGGER booking_confirm_session AFTER INSERT ON bookings WHEN NEW.status='CONFIRMED' AND NOT EXISTS (SELECT 1 FROM sessions WHERE id=NEW.session_id AND status='SCHEDULED')
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;
CREATE TRIGGER booking_confirm_session_update AFTER UPDATE OF status ON bookings WHEN NEW.status='CONFIRMED' AND OLD.status<>'CONFIRMED' AND NOT EXISTS (SELECT 1 FROM sessions WHERE id=NEW.session_id AND status='SCHEDULED')
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;

CREATE TRIGGER registration_capacity_insert AFTER INSERT ON registrations WHEN NEW.status='CONFIRMED' AND EXISTS (SELECT 1 FROM dated_capacity_breaches WHERE demand_type='REGISTRATION' AND demand_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'DELIVERY_HARD_CAPACITY_BLOCKED'); END;
CREATE TRIGGER registration_capacity_confirm AFTER UPDATE OF status ON registrations WHEN NEW.status='CONFIRMED' AND OLD.status<>'CONFIRMED' AND EXISTS (SELECT 1 FROM dated_capacity_breaches WHERE demand_type='REGISTRATION' AND demand_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'DELIVERY_HARD_CAPACITY_BLOCKED'); END;
CREATE TRIGGER booking_capacity_insert AFTER INSERT ON bookings WHEN NEW.status='CONFIRMED' AND EXISTS (SELECT 1 FROM dated_capacity_breaches WHERE demand_type='BOOKING' AND demand_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'DELIVERY_HARD_CAPACITY_BLOCKED'); END;
CREATE TRIGGER booking_capacity_confirm AFTER UPDATE OF status ON bookings WHEN NEW.status='CONFIRMED' AND OLD.status<>'CONFIRMED' AND EXISTS (SELECT 1 FROM dated_capacity_breaches WHERE demand_type='BOOKING' AND demand_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'DELIVERY_HARD_CAPACITY_BLOCKED'); END;

CREATE TRIGGER registration_delete_guard BEFORE DELETE ON registrations BEGIN SELECT RAISE(ABORT,'REGISTRATION_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER booking_delete_guard BEFORE DELETE ON bookings BEGIN SELECT RAISE(ABORT,'BOOKING_HISTORY_IMMUTABLE'); END;
