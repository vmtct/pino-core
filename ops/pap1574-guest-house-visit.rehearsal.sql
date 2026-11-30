-- PAP-1574 / PAP-2474: unnumbered storage rehearsal. Never apply to live D1.
PRAGMA foreign_keys=ON;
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
 JOIN centers c ON c.id=g.center_id AND c.status='active'
 WHERE g.id=NEW.guest_id AND g.person_id=NEW.person_id AND g.center_id=NEW.center_id
 AND g.category='ADULT' AND g.guardian_parent_user_id IS NULL AND g.guardian_relationship IS NULL
 AND g.version=NEW.guest_version_at_entry AND p.version=NEW.person_version_at_entry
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
