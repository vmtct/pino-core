-- PAP-1574 / PAP-2474: canonical Person-bound adult Guest House Visit and atomic transition receipts.
CREATE TABLE pinoria_guest_house_visits (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
 guest_id TEXT NOT NULL REFERENCES mytime_guest_profiles(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 guest_version_at_entry INTEGER NOT NULL CHECK(typeof(guest_version_at_entry)='integer' AND guest_version_at_entry>0),
 person_version_at_entry INTEGER NOT NULL CHECK(typeof(person_version_at_entry)='integer' AND person_version_at_entry>0),
 checked_in_at TEXT NOT NULL CHECK(strftime('%Y-%m-%dT%H:%M:%fZ',checked_in_at) IS checked_in_at),
 checked_in_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 checked_out_at TEXT CHECK(checked_out_at IS NULL OR (strftime('%Y-%m-%dT%H:%M:%fZ',checked_out_at) IS checked_out_at AND checked_out_at>checked_in_at)),
 checked_out_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
 checkout_reason TEXT CHECK(checkout_reason IS NULL OR length(trim(checkout_reason)) BETWEEN 1 AND 500),
 version INTEGER NOT NULL CHECK(typeof(version)='integer'),
 CHECK((version=1 AND checked_out_at IS NULL AND checked_out_by_user_id IS NULL AND checkout_reason IS NULL)
 OR (version=2 AND checked_out_at IS NOT NULL AND checked_out_by_user_id IS NOT NULL AND checkout_reason IS NOT NULL))
);
CREATE UNIQUE INDEX idx_guest_house_one_open ON pinoria_guest_house_visits(person_id,center_id) WHERE checked_out_at IS NULL;
CREATE INDEX idx_guest_house_history ON pinoria_guest_house_visits(person_id,center_id,checked_in_at,id);
CREATE TRIGGER guest_house_admission_guard BEFORE INSERT ON pinoria_guest_house_visits
WHEN NEW.version<>1 OR NOT EXISTS(
 SELECT 1 FROM mytime_guest_profiles g JOIN persons p ON p.id=g.person_id
 JOIN centers c ON c.id=g.center_id AND c.status='active' AND c.time_zone='Asia/Ho_Chi_Minh'
 WHERE g.id=NEW.guest_id AND g.person_id=NEW.person_id AND g.center_id=NEW.center_id
 AND g.category='ADULT' AND g.guardian_parent_user_id IS NULL AND g.guardian_relationship IS NULL
 AND g.version=NEW.guest_version_at_entry AND p.version=NEW.person_version_at_entry
 -- Explicit ADULT is the source of classification; known contradictory age denies.
 -- Partial dates use earliest possible day only to detect definite minority.
 AND (p.birth_precision='UNKNOWN' OR
  printf('%04d-%02d-%02d',p.birth_year,COALESCE(p.birth_month,1),COALESCE(p.birth_day,1)) <=
  printf('%04d-%s',CAST(strftime('%Y',NEW.checked_in_at,'+7 hours') AS INTEGER)-18,strftime('%m-%d',NEW.checked_in_at,'+7 hours')))

) OR EXISTS(
 SELECT 1 FROM student_profile_identity_view s
 WHERE s.person_id=NEW.person_id AND (s.status='ACTIVE' OR EXISTS(
 SELECT 1 FROM student_visits v WHERE v.student_profile_id=s.id AND v.center_id=NEW.center_id AND v.checked_out_at IS NULL))
)
BEGIN SELECT RAISE(ABORT,'GUEST_HOUSE_ADMISSION_CONFLICT'); END;
CREATE TRIGGER guest_house_checkout_guard BEFORE UPDATE ON pinoria_guest_house_visits
WHEN NOT(OLD.version=1 AND NEW.version=2 AND OLD.checked_out_at IS NULL AND NEW.checked_out_at IS NOT NULL
 AND NEW.id=OLD.id AND NEW.person_id=OLD.person_id AND NEW.guest_id=OLD.guest_id AND NEW.center_id=OLD.center_id
 AND NEW.guest_version_at_entry=OLD.guest_version_at_entry AND NEW.person_version_at_entry=OLD.person_version_at_entry
 AND NEW.checked_in_at=OLD.checked_in_at AND NEW.checked_in_by_user_id=OLD.checked_in_by_user_id)
BEGIN SELECT RAISE(ABORT,'GUEST_HOUSE_IMMUTABLE_TRANSITION'); END;
CREATE TRIGGER guest_house_delete_guard BEFORE DELETE ON pinoria_guest_house_visits
BEGIN SELECT RAISE(ABORT,'GUEST_HOUSE_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER guest_house_student_visit_conflict BEFORE INSERT ON student_visits
WHEN NEW.checked_out_at IS NULL AND EXISTS(
 SELECT 1 FROM student_profile_identity_view s JOIN pinoria_guest_house_visits g ON g.person_id=s.person_id
 WHERE s.id=NEW.student_profile_id AND g.center_id=NEW.center_id AND g.checked_out_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'HOUSE_VISIT_ALREADY_OPEN'); END;
CREATE TRIGGER guest_house_late_student_link_conflict BEFORE INSERT ON person_student_profile_links
WHEN EXISTS(
 SELECT 1 FROM student_visits v JOIN pinoria_guest_house_visits g ON g.center_id=v.center_id
 WHERE v.student_profile_id=NEW.student_profile_id AND v.checked_out_at IS NULL
 AND g.person_id=NEW.person_id AND g.checked_out_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'HOUSE_VISIT_ALREADY_OPEN'); END;
CREATE TRIGGER guest_house_late_explicit_student_link_conflict BEFORE INSERT ON person_student_profile_explicit_links
WHEN EXISTS(
 SELECT 1 FROM student_visits v JOIN pinoria_guest_house_visits g ON g.center_id=v.center_id
 WHERE v.student_profile_id=NEW.student_profile_id AND v.checked_out_at IS NULL
 AND g.person_id=NEW.person_id AND g.checked_out_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'HOUSE_VISIT_ALREADY_OPEN'); END;

-- R2: exact receipt is appended in the same atomic batch as Visit transition and audit.
CREATE TABLE pinoria_guest_house_visit_receipts (
 actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('CHECK_IN','CHECK_OUT')),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64 AND key_hash NOT GLOB '*[^0-9a-f]*'),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
 visit_id TEXT NOT NULL REFERENCES pinoria_guest_house_visits(id) ON DELETE RESTRICT,
 person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
 guest_id TEXT NOT NULL REFERENCES mytime_guest_profiles(id) ON DELETE RESTRICT,
 committed_version INTEGER NOT NULL CHECK(typeof(committed_version)='integer'),
 occurred_at TEXT NOT NULL,
 audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT,
 PRIMARY KEY(actor_id,center_id,action,key_hash),
 UNIQUE(visit_id,action),
 CHECK((action='CHECK_IN' AND committed_version=1) OR (action='CHECK_OUT' AND committed_version=2))
);
CREATE TRIGGER guest_house_receipt_scope_guard BEFORE INSERT ON pinoria_guest_house_visit_receipts
WHEN NOT EXISTS(
 SELECT 1 FROM pinoria_guest_house_visits v JOIN audit_events a ON a.id=NEW.audit_event_id
 WHERE v.id=NEW.visit_id AND v.person_id=NEW.person_id AND v.guest_id=NEW.guest_id AND v.center_id=NEW.center_id
 AND v.version=NEW.committed_version
 AND ((NEW.action='CHECK_IN' AND v.checked_in_by_user_id=NEW.actor_id AND v.checked_in_at=NEW.occurred_at AND a.action='PINORIA_GUEST_HOUSE_CHECKED_IN')
 OR (NEW.action='CHECK_OUT' AND v.checked_out_by_user_id=NEW.actor_id AND v.checked_out_at=NEW.occurred_at AND a.action='PINORIA_GUEST_HOUSE_CHECKED_OUT'))
 AND a.actor_type='user' AND a.actor_id=NEW.actor_id AND a.subject_type='pinoria_guest_house_visit'
 AND a.subject_id=NEW.visit_id AND a.outcome='succeeded'
 AND json_extract(a.payload_json,'$.personId')=NEW.person_id
 AND json_extract(a.payload_json,'$.guestId')=NEW.guest_id
 AND json_extract(a.payload_json,'$.centerId')=NEW.center_id
 AND json_extract(a.payload_json,'$.visitVersion')=NEW.committed_version
 AND json_extract(a.payload_json,'$.visitOccurredAt')=NEW.occurred_at
)
BEGIN SELECT RAISE(ABORT,'GUEST_HOUSE_RECEIPT_MISMATCH'); END;
CREATE TRIGGER guest_house_receipt_update_guard BEFORE UPDATE ON pinoria_guest_house_visit_receipts
BEGIN SELECT RAISE(ABORT,'GUEST_HOUSE_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER guest_house_receipt_delete_guard BEFORE DELETE ON pinoria_guest_house_visit_receipts
BEGIN SELECT RAISE(ABORT,'GUEST_HOUSE_RECEIPT_IMMUTABLE'); END;
