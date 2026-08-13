PRAGMA defer_foreign_keys = ON;

CREATE TABLE path_programs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  code TEXT NOT NULL UNIQUE CHECK (length(trim(code)) BETWEEN 1 AND 64 AND lower(code)=code),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE running_classes ADD COLUMN path_program_id TEXT REFERENCES path_programs(id) ON DELETE RESTRICT;
CREATE INDEX idx_running_classes_path ON running_classes(path_program_id,status);

DROP TRIGGER session_capacity_floor;
DROP TRIGGER capacity_hold_validate_insert;
DROP TRIGGER capacity_hold_reacquire;
DROP TRIGGER attendance_session_match;
DROP TRIGGER attendance_timing_guard;
DROP TRIGGER attendance_immutable_update;
DROP TRIGGER attendance_immutable_delete;
CREATE TABLE sessions_v4 (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  running_class_id TEXT REFERENCES running_classes(id) ON DELETE RESTRICT,
  path_program_id TEXT REFERENCES path_programs(id) ON DELETE RESTRICT,
  delivery_kind TEXT NOT NULL CHECK (delivery_kind IN ('open_studio','scheduled_learning')),
  flexible_home INTEGER NOT NULL DEFAULT 0 CHECK (flexible_home IN (0,1)),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  booking_opens_at TEXT NOT NULL,
  booking_closes_at TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed','cancelled','completed')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (unixepoch(ends_at) > unixepoch(starts_at)),
  CHECK (unixepoch(booking_opens_at) < unixepoch(booking_closes_at)),
  CHECK (unixepoch(booking_closes_at) <= unixepoch(starts_at)),
  CHECK (flexible_home=0 OR path_program_id IS NOT NULL)
);
INSERT INTO sessions_v4(id,running_class_id,path_program_id,delivery_kind,flexible_home,starts_at,ends_at,booking_opens_at,booking_closes_at,capacity,status,version,created_at,updated_at)
SELECT id,running_class_id,NULL,'open_studio',0,starts_at,ends_at,booking_opens_at,booking_closes_at,capacity,status,version,created_at,updated_at FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_v4 RENAME TO sessions;
CREATE INDEX idx_sessions_public ON sessions(status,delivery_kind,starts_at);
CREATE INDEX idx_sessions_running_class ON sessions(running_class_id,starts_at);
CREATE INDEX idx_sessions_path ON sessions(path_program_id,starts_at);

CREATE TABLE session_access_offers (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  offer_type TEXT NOT NULL CHECK (offer_type IN ('explore','trial_premium','premium_home')),
  created_at TEXT NOT NULL,
  PRIMARY KEY(session_id,offer_type)
);
INSERT INTO session_access_offers(session_id,offer_type,created_at)
SELECT id,'explore',created_at FROM sessions WHERE delivery_kind='open_studio';

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  weekly_session_commitment INTEGER NOT NULL CHECK (weekly_session_commitment > 0),
  service_starts_on TEXT NOT NULL CHECK (service_starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  service_ends_on_exclusive TEXT CHECK (service_ends_on_exclusive IS NULL OR (service_ends_on_exclusive GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND service_ends_on_exclusive>service_starts_on)),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','ended','superseded','cancelled')),
  supersedes_subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  activated_at TEXT,
  ended_at TEXT,
  superseded_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  CHECK ((status='draft' AND activated_at IS NULL) OR (status!='draft' AND activated_at IS NOT NULL)),
  CHECK (supersedes_subscription_id IS NULL OR supersedes_subscription_id<>id)
);
CREATE INDEX idx_subscriptions_student_path ON subscriptions(student_id,path_program_id,status,service_starts_on,service_ends_on_exclusive);
CREATE UNIQUE INDEX idx_subscriptions_successor ON subscriptions(supersedes_subscription_id) WHERE supersedes_subscription_id IS NOT NULL;
CREATE TRIGGER subscription_overlap_insert BEFORE INSERT ON subscriptions
WHEN NEW.status='active' AND EXISTS (
  SELECT 1 FROM subscriptions s WHERE s.student_id=NEW.student_id AND s.path_program_id=NEW.path_program_id AND s.status='active'
    AND COALESCE(s.service_ends_on_exclusive,'9999-12-31')>NEW.service_starts_on
    AND COALESCE(NEW.service_ends_on_exclusive,'9999-12-31')>s.service_starts_on
    AND NOT (COALESCE(NEW.supersedes_subscription_id=s.id,0) OR COALESCE(s.supersedes_subscription_id=NEW.id,0))
) BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_PATH_OVERLAP'); END;
CREATE TRIGGER subscription_overlap_update BEFORE UPDATE ON subscriptions
WHEN NEW.status='active' AND EXISTS (
  SELECT 1 FROM subscriptions s WHERE s.id<>NEW.id AND s.student_id=NEW.student_id AND s.path_program_id=NEW.path_program_id AND s.status='active'
    AND COALESCE(s.service_ends_on_exclusive,'9999-12-31')>NEW.service_starts_on
    AND COALESCE(NEW.service_ends_on_exclusive,'9999-12-31')>s.service_starts_on
    AND NOT (COALESCE(NEW.supersedes_subscription_id=s.id,0) OR COALESCE(s.supersedes_subscription_id=NEW.id,0))
) BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_PATH_OVERLAP'); END;
CREATE TRIGGER subscription_commercial_immutable BEFORE UPDATE OF student_id,path_program_id,weekly_session_commitment,service_starts_on,service_ends_on_exclusive,supersedes_subscription_id ON subscriptions
WHEN OLD.status<>'draft' BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_TERMS_IMMUTABLE'); END;

CREATE TABLE subscription_pauses (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  pause_starts_on TEXT NOT NULL CHECK (pause_starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  pause_ends_on_exclusive TEXT CHECK (pause_ends_on_exclusive IS NULL OR (pause_ends_on_exclusive GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND pause_ends_on_exclusive>pause_starts_on)),
  approved_by_actor_type TEXT NOT NULL CHECK (approved_by_actor_type='founder'),
  approved_by_actor_id TEXT NOT NULL CHECK (length(approved_by_actor_id)=36),
  approval_reference TEXT NOT NULL CHECK (length(trim(approval_reference)) BETWEEN 1 AND 255),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  resumed_at TEXT,
  created_request_id TEXT NOT NULL CHECK (length(created_request_id)=36)
);
CREATE UNIQUE INDEX idx_subscription_pauses_open ON subscription_pauses(subscription_id) WHERE pause_ends_on_exclusive IS NULL;
CREATE INDEX idx_subscription_pauses_effective ON subscription_pauses(subscription_id,pause_starts_on,pause_ends_on_exclusive);

CREATE TABLE enrollments (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  starts_on TEXT NOT NULL CHECK (starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  ends_on_exclusive TEXT CHECK (ends_on_exclusive IS NULL OR ends_on_exclusive>starts_on),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','cancelled')),
  created_at TEXT NOT NULL,
  ended_at TEXT,
  cancelled_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0)
);
CREATE UNIQUE INDEX idx_enrollments_active_assignment ON enrollments(subscription_id,running_class_id) WHERE status='active';
CREATE INDEX idx_enrollments_student ON enrollments(student_id,status,starts_on,ends_on_exclusive);
CREATE TRIGGER enrollment_match BEFORE INSERT ON enrollments
WHEN NOT EXISTS (
  SELECT 1 FROM subscriptions s JOIN running_classes rc ON rc.id=NEW.running_class_id
  WHERE s.id=NEW.subscription_id AND s.student_id=NEW.student_id AND s.path_program_id=rc.path_program_id
) BEGIN SELECT RAISE(ABORT,'ENROLLMENT_MISMATCH'); END;

CREATE TABLE bookings (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  requesting_parent_id TEXT REFERENCES parents(id) ON DELETE RESTRICT,
  requested_actor_type TEXT NOT NULL CHECK (requested_actor_type IN ('parent','staff','system')),
  requested_actor_id TEXT NOT NULL CHECK (length(requested_actor_id)=36),
  status TEXT NOT NULL CHECK (status IN ('holding','confirmed','cancelled','expired','attended','no_show')),
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  cancelled_at TEXT,
  expired_at TEXT,
  attended_at TEXT,
  no_show_at TEXT,
  created_request_id TEXT NOT NULL CHECK (length(created_request_id)=36),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  CHECK ((requested_actor_type='parent' AND requesting_parent_id=requested_actor_id) OR (requested_actor_type<>'parent' AND requesting_parent_id IS NULL)),
  CHECK ((status='confirmed' AND confirmed_at IS NOT NULL) OR status<>'confirmed')
);
CREATE UNIQUE INDEX idx_bookings_effective_student_session ON bookings(student_id,session_id) WHERE status IN ('holding','confirmed','attended','no_show');
CREATE INDEX idx_bookings_student_history ON bookings(student_id,created_at);
CREATE INDEX idx_bookings_session_status ON bookings(session_id,status);
CREATE TRIGGER booking_lifecycle_guard BEFORE UPDATE OF status ON bookings
WHEN NOT (
  (OLD.status='holding' AND NEW.status IN ('confirmed','cancelled','expired')) OR
  (OLD.status='confirmed' AND NEW.status IN ('cancelled','attended','no_show'))
) BEGIN SELECT RAISE(ABORT,'INVALID_BOOKING_TRANSITION'); END;

CREATE TABLE booking_access_decisions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE RESTRICT,
  policy_version TEXT NOT NULL CHECK (length(trim(policy_version)) BETWEEN 1 AND 64),
  access_reason TEXT NOT NULL CHECK (access_reason IN ('trial_premium','premium_home_path','premium_explore','free_explore')),
  evaluated_at TEXT NOT NULL,
  entitlement_effective_at TEXT NOT NULL,
  trial_id TEXT REFERENCES student_trials(id) ON DELETE RESTRICT,
  subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  enrollment_id TEXT REFERENCES enrollments(id) ON DELETE RESTRICT,
  explore_week_starts_on TEXT CHECK (explore_week_starts_on IS NULL OR explore_week_starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  consumes_explore_quota INTEGER NOT NULL CHECK (consumes_explore_quota IN (0,1)),
  evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)),
  CHECK (
    (access_reason='trial_premium' AND trial_id IS NOT NULL AND subscription_id IS NULL AND consumes_explore_quota=0) OR
    (access_reason='premium_home_path' AND subscription_id IS NOT NULL AND trial_id IS NULL AND consumes_explore_quota=0) OR
    (access_reason='premium_explore' AND trial_id IS NULL AND subscription_id IS NOT NULL AND explore_week_starts_on IS NOT NULL AND consumes_explore_quota=1) OR
    (access_reason='free_explore' AND trial_id IS NULL AND subscription_id IS NULL AND explore_week_starts_on IS NOT NULL AND consumes_explore_quota=1)
  )
);
CREATE TRIGGER booking_access_decisions_immutable_update BEFORE UPDATE ON booking_access_decisions BEGIN SELECT RAISE(ABORT,'booking_access_decisions rows are immutable'); END;
CREATE TRIGGER booking_access_decisions_immutable_delete BEFORE DELETE ON booking_access_decisions BEGIN SELECT RAISE(ABORT,'booking_access_decisions rows are immutable'); END;
CREATE TRIGGER booking_access_decision_validate BEFORE INSERT ON booking_access_decisions BEGIN
  SELECT RAISE(ABORT,'BOOKING_ACCESS_EVIDENCE_INVALID') WHERE NOT EXISTS (
    SELECT 1 FROM bookings b JOIN sessions s ON s.id=b.session_id WHERE b.id=NEW.booking_id
      AND NEW.entitlement_effective_at=s.starts_at
      AND (
        (NEW.access_reason='trial_premium' AND EXISTS(SELECT 1 FROM session_access_offers o WHERE o.session_id=s.id AND o.offer_type='trial_premium')
          AND EXISTS(SELECT 1 FROM student_trials t WHERE t.id=NEW.trial_id AND t.student_id=b.student_id
            AND t.starts_on<=date(datetime(s.starts_at,'+7 hours')) AND t.ends_on>date(datetime(s.starts_at,'+7 hours'))))
        OR
        (NEW.access_reason='premium_home_path' AND EXISTS(SELECT 1 FROM session_access_offers o WHERE o.session_id=s.id AND o.offer_type='premium_home')
          AND EXISTS(SELECT 1 FROM subscriptions sub WHERE sub.id=NEW.subscription_id AND sub.student_id=b.student_id AND sub.path_program_id=s.path_program_id
            AND sub.status='active' AND sub.service_starts_on<=date(datetime(s.starts_at,'+7 hours')) AND COALESCE(sub.service_ends_on_exclusive,'9999-12-31')>date(datetime(s.starts_at,'+7 hours'))
            AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=sub.id AND p.pause_starts_on<=date(datetime(s.starts_at,'+7 hours')) AND COALESCE(p.pause_ends_on_exclusive,'9999-12-31')>date(datetime(s.starts_at,'+7 hours')))
            AND (s.flexible_home=1 OR EXISTS(SELECT 1 FROM enrollments e WHERE e.id=NEW.enrollment_id AND e.subscription_id=sub.id AND e.student_id=b.student_id AND e.running_class_id=s.running_class_id AND e.status='active'
              AND e.starts_on<=date(datetime(s.starts_at,'+7 hours')) AND COALESCE(e.ends_on_exclusive,'9999-12-31')>date(datetime(s.starts_at,'+7 hours'))))))
        OR
        (NEW.access_reason='premium_explore' AND EXISTS(SELECT 1 FROM session_access_offers o WHERE o.session_id=s.id AND o.offer_type='explore')
          AND EXISTS(SELECT 1 FROM subscriptions sub WHERE sub.id=NEW.subscription_id AND sub.student_id=b.student_id AND sub.status='active'
            AND sub.service_starts_on<=date(datetime(s.starts_at,'+7 hours')) AND COALESCE(sub.service_ends_on_exclusive,'9999-12-31')>date(datetime(s.starts_at,'+7 hours'))
            AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=sub.id AND p.pause_starts_on<=date(datetime(s.starts_at,'+7 hours')) AND COALESCE(p.pause_ends_on_exclusive,'9999-12-31')>date(datetime(s.starts_at,'+7 hours')))))
        OR
        (NEW.access_reason='free_explore' AND EXISTS(SELECT 1 FROM session_access_offers o WHERE o.session_id=s.id AND o.offer_type='explore')
          AND NOT EXISTS(SELECT 1 FROM subscriptions sub WHERE sub.student_id=b.student_id AND sub.status='active'
            AND sub.service_starts_on<=date(datetime(s.starts_at,'+7 hours')) AND COALESCE(sub.service_ends_on_exclusive,'9999-12-31')>date(datetime(s.starts_at,'+7 hours'))
            AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=sub.id AND p.pause_starts_on<=date(datetime(s.starts_at,'+7 hours')) AND COALESCE(p.pause_ends_on_exclusive,'9999-12-31')>date(datetime(s.starts_at,'+7 hours')))))
      )
  );
  SELECT RAISE(ABORT,'PREMIUM_HOME_WEEKLY_LIMIT') WHERE NEW.access_reason='premium_home_path' AND
    (SELECT count(*) FROM booking_access_decisions d JOIN bookings b2 ON b2.id=d.booking_id JOIN sessions s2 ON s2.id=b2.session_id
      WHERE d.subscription_id=NEW.subscription_id AND d.access_reason='premium_home_path' AND b2.status IN ('holding','confirmed','attended','no_show')
        AND s2.starts_at>=(SELECT strftime('%Y-%m-%dT%H:%M:%fZ',NEW.explore_week_starts_on||'T00:00:00+07:00'))
        AND s2.starts_at<(SELECT strftime('%Y-%m-%dT%H:%M:%fZ',NEW.explore_week_starts_on||'T00:00:00+07:00','+7 days')))
    >= (SELECT weekly_session_commitment FROM subscriptions WHERE id=NEW.subscription_id);
END;

CREATE TABLE weekly_explore_claims (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE RESTRICT,
  week_starts_on TEXT NOT NULL CHECK (week_starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('active','released')),
  claimed_at TEXT NOT NULL,
  released_at TEXT,
  release_reason TEXT CHECK (release_reason IS NULL OR release_reason IN ('cancelled','expired','administrative')),
  CHECK ((status='active' AND released_at IS NULL AND release_reason IS NULL) OR (status='released' AND released_at IS NOT NULL AND release_reason IS NOT NULL))
);
CREATE UNIQUE INDEX idx_weekly_explore_claim_active ON weekly_explore_claims(student_id,week_starts_on) WHERE status='active';
CREATE INDEX idx_weekly_explore_claim_booking ON weekly_explore_claims(booking_id,status);
CREATE TRIGGER weekly_explore_claim_validate BEFORE INSERT ON weekly_explore_claims
WHEN NOT EXISTS(SELECT 1 FROM bookings b JOIN booking_access_decisions d ON d.booking_id=b.id WHERE b.id=NEW.booking_id AND b.student_id=NEW.student_id AND d.consumes_explore_quota=1 AND d.explore_week_starts_on=NEW.week_starts_on)
BEGIN SELECT RAISE(ABORT,'EXPLORE_CLAIM_EVIDENCE_INVALID'); END;

CREATE TABLE upgrade_intents (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE RESTRICT,
  session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (reason IN ('weekly_explore_limit','subscription_required','trial_expired','content_not_available')),
  policy_version TEXT NOT NULL CHECK (length(trim(policy_version)) BETWEEN 1 AND 64),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','closed')),
  occurrence_key_hash TEXT NOT NULL UNIQUE CHECK (length(occurrence_key_hash)=64),
  context_json TEXT NOT NULL CHECK (json_valid(context_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_request_id TEXT NOT NULL CHECK (length(created_request_id)=36)
);
CREATE INDEX idx_upgrade_intents_open ON upgrade_intents(status,created_at);

CREATE TABLE capacity_holds_v4 (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL CHECK (source_type IN ('public_registration','booking')),
  source_id TEXT NOT NULL CHECK (length(source_id)=36),
  public_registration_id TEXT REFERENCES lead_public_registrations(id) ON DELETE RESTRICT,
  booking_id TEXT REFERENCES bookings(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity=1),
  status TEXT NOT NULL CHECK (status IN ('active','confirmed','released')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  confirmed_at TEXT,
  released_at TEXT,
  release_reason TEXT CHECK (release_reason IS NULL OR release_reason IN ('expired_cleanup','rejected','cancelled','session_cancelled','administrative')),
  created_request_id TEXT NOT NULL CHECK (length(created_request_id)=36),
  UNIQUE(source_type,source_id),
  CHECK ((source_type='public_registration' AND public_registration_id=source_id AND booking_id IS NULL) OR (source_type='booking' AND booking_id=source_id AND public_registration_id IS NULL)),
  CHECK ((status='active' AND confirmed_at IS NULL AND released_at IS NULL AND release_reason IS NULL) OR
         (status='confirmed' AND confirmed_at IS NOT NULL AND released_at IS NULL AND release_reason IS NULL) OR
         (status='released' AND released_at IS NOT NULL AND release_reason IS NOT NULL))
);
INSERT INTO capacity_holds_v4(id,session_id,source_type,source_id,public_registration_id,booking_id,quantity,status,created_at,expires_at,confirmed_at,released_at,release_reason,created_request_id)
SELECT id,session_id,source_type,source_id,source_id,NULL,quantity,status,created_at,expires_at,confirmed_at,released_at,release_reason,created_request_id FROM capacity_holds;
DROP TABLE capacity_holds;
ALTER TABLE capacity_holds_v4 RENAME TO capacity_holds;
CREATE INDEX idx_capacity_holds_effective ON capacity_holds(session_id,status,expires_at);
CREATE UNIQUE INDEX idx_capacity_holds_registration ON capacity_holds(public_registration_id) WHERE public_registration_id IS NOT NULL;
CREATE UNIQUE INDEX idx_capacity_holds_booking ON capacity_holds(booking_id) WHERE booking_id IS NOT NULL;
CREATE TRIGGER capacity_hold_validate_insert BEFORE INSERT ON capacity_holds BEGIN
  SELECT RAISE(ABORT,'SESSION_NOT_OPEN') WHERE NOT EXISTS (
    SELECT 1 FROM sessions s WHERE s.id=NEW.session_id AND s.status='open'
      AND unixepoch(NEW.created_at) BETWEEN unixepoch(s.booking_opens_at) AND unixepoch(s.booking_closes_at)
      AND (NEW.status='confirmed' OR unixepoch(NEW.expires_at)<=unixepoch(s.booking_closes_at))
      AND ((NEW.source_type='public_registration' AND EXISTS(SELECT 1 FROM lead_public_registrations r WHERE r.id=NEW.public_registration_id AND r.session_id=s.id))
        OR (NEW.source_type='booking' AND EXISTS(SELECT 1 FROM bookings b JOIN booking_access_decisions d ON d.booking_id=b.id WHERE b.id=NEW.booking_id AND b.session_id=s.id)))
  );
  SELECT RAISE(ABORT,'SESSION_FULL') WHERE NEW.quantity + COALESCE((
    SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=NEW.session_id
      AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch(NEW.created_at)))
    ),0) > (SELECT capacity FROM sessions WHERE id=NEW.session_id);
END;
CREATE TRIGGER capacity_hold_reacquire BEFORE UPDATE OF status ON capacity_holds
WHEN NEW.status='confirmed' AND OLD.status='active' AND unixepoch(OLD.expires_at)<=unixepoch(NEW.confirmed_at)
BEGIN
  SELECT RAISE(ABORT,'SESSION_FULL') WHERE 1 + COALESCE((SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=NEW.session_id AND h.id<>NEW.id
    AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch(NEW.confirmed_at)))),0)
    > (SELECT capacity FROM sessions WHERE id=NEW.session_id);
END;
CREATE TRIGGER session_capacity_floor BEFORE UPDATE OF capacity ON sessions
WHEN NEW.capacity < OLD.capacity BEGIN
  SELECT RAISE(ABORT,'CAPACITY_BELOW_ALLOCATIONS') WHERE NEW.capacity < COALESCE((SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=OLD.id
    AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch('now')))),0);
END;

CREATE TABLE attendance_records_v4 (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  public_registration_id TEXT REFERENCES lead_public_registrations(id) ON DELETE RESTRICT,
  booking_id TEXT REFERENCES bookings(id) ON DELETE RESTRICT,
  student_id TEXT REFERENCES students(id) ON DELETE RESTRICT,
  attendance_status TEXT NOT NULL CHECK (attendance_status IN ('attended','no_show')),
  occurred_at TEXT NOT NULL,
  on_premise INTEGER NOT NULL CHECK (on_premise IN (0,1)),
  provenance_type TEXT NOT NULL CHECK (length(provenance_type) BETWEEN 1 AND 64),
  provenance_reference TEXT NOT NULL CHECK (length(provenance_reference) BETWEEN 1 AND 255),
  command_key_hash TEXT NOT NULL UNIQUE CHECK (length(command_key_hash)=64),
  command_fingerprint TEXT NOT NULL CHECK (length(command_fingerprint)=64),
  recorded_at TEXT NOT NULL,
  recorded_request_id TEXT NOT NULL CHECK (length(recorded_request_id)=36),
  CHECK ((public_registration_id IS NOT NULL)<>(booking_id IS NOT NULL)),
  CHECK (booking_id IS NULL OR student_id IS NOT NULL),
  CHECK (attendance_status!='attended' OR (on_premise=1 AND student_id IS NOT NULL))
);
INSERT INTO attendance_records_v4(id,session_id,public_registration_id,booking_id,student_id,attendance_status,occurred_at,on_premise,provenance_type,provenance_reference,command_key_hash,command_fingerprint,recorded_at,recorded_request_id)
SELECT id,session_id,public_registration_id,NULL,student_id,attendance_status,occurred_at,on_premise,provenance_type,provenance_reference,command_key_hash,command_fingerprint,recorded_at,recorded_request_id FROM attendance_records;
DROP TABLE attendance_records;
ALTER TABLE attendance_records_v4 RENAME TO attendance_records;
CREATE UNIQUE INDEX idx_attendance_registration ON attendance_records(public_registration_id) WHERE public_registration_id IS NOT NULL;
CREATE UNIQUE INDEX idx_attendance_booking ON attendance_records(booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX idx_attendance_student ON attendance_records(student_id,occurred_at);
CREATE TRIGGER attendance_session_match BEFORE INSERT ON attendance_records
WHEN NOT ((NEW.public_registration_id IS NOT NULL AND EXISTS(SELECT 1 FROM lead_public_registrations r WHERE r.id=NEW.public_registration_id AND r.session_id=NEW.session_id))
  OR (NEW.booking_id IS NOT NULL AND EXISTS(SELECT 1 FROM bookings b WHERE b.id=NEW.booking_id AND b.session_id=NEW.session_id AND b.student_id=NEW.student_id)))
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_SESSION_MISMATCH'); END;
CREATE TRIGGER attendance_timing_guard BEFORE INSERT ON attendance_records
WHEN unixepoch(NEW.occurred_at)<(SELECT unixepoch(starts_at) FROM sessions WHERE id=NEW.session_id)
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_BEFORE_SESSION_START'); END;
CREATE TRIGGER attendance_immutable_update BEFORE UPDATE ON attendance_records BEGIN SELECT RAISE(ABORT,'attendance_records rows are immutable'); END;
CREATE TRIGGER attendance_immutable_delete BEFORE DELETE ON attendance_records BEGIN SELECT RAISE(ABORT,'attendance_records rows are immutable'); END;

DROP INDEX idx_command_receipts_one_subject_command;

PRAGMA defer_foreign_keys = OFF;
