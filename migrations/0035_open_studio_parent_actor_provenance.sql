-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

DROP TRIGGER IF EXISTS open_studio_booking_cancel_guard;
DROP TRIGGER IF EXISTS open_studio_registration_cancel_guard;
DROP TRIGGER IF EXISTS open_studio_listing_terminal_claim_guard;
DROP TRIGGER IF EXISTS open_studio_session_cancel_guard;
DROP TRIGGER IF EXISTS open_studio_registration_no_show_guard;
DROP TRIGGER IF EXISTS open_studio_participation_settlement_guard;

CREATE TABLE open_studio_pass_claims_v35 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  open_studio_pass_id TEXT NOT NULL REFERENCES open_studio_passes(id) ON DELETE RESTRICT,
  open_studio_listing_id TEXT NOT NULL REFERENCES open_studio_listings(id) ON DELETE RESTRICT,
  participant_mode TEXT NOT NULL CHECK(participant_mode IN ('OWNER','SIBLING','GUEST')),
  booking_id TEXT REFERENCES bookings(id) ON DELETE RESTRICT,
  registration_id TEXT REFERENCES registrations(id) ON DELETE RESTRICT,
  student_profile_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('RESERVED','CONSUMED','RELEASED')),
  claimed_at TEXT NOT NULL,
  reserved_actor_type TEXT NOT NULL CHECK(reserved_actor_type IN ('ACCESS_USER','PARENT_USER')),
  reserved_actor_id TEXT NOT NULL CHECK(length(reserved_actor_id)=36 AND lower(reserved_actor_id)=reserved_actor_id AND substr(reserved_actor_id,15,1)='7'),
  released_at TEXT,
  released_actor_type TEXT CHECK(released_actor_type IS NULL OR released_actor_type IN ('ACCESS_USER','PARENT_USER')),
  released_actor_id TEXT CHECK(released_actor_id IS NULL OR (length(released_actor_id)=36 AND lower(released_actor_id)=released_actor_id AND substr(released_actor_id,15,1)='7')),
  release_reason TEXT CHECK(release_reason IS NULL OR length(trim(release_reason)) BETWEEN 1 AND 500),
  consumed_at TEXT,
  consumption_reason TEXT CHECK(consumption_reason IS NULL OR length(trim(consumption_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK((participant_mode='OWNER' AND booking_id IS NOT NULL AND registration_id IS NULL AND student_profile_id IS NOT NULL) OR (participant_mode='SIBLING' AND booking_id IS NULL AND registration_id IS NOT NULL) OR (participant_mode='GUEST' AND booking_id IS NULL AND registration_id IS NOT NULL AND student_profile_id IS NULL)),
  CHECK((released_actor_type IS NULL)=(released_actor_id IS NULL)),
  CHECK((status='RESERVED' AND released_at IS NULL AND released_actor_type IS NULL AND release_reason IS NULL AND consumed_at IS NULL AND consumption_reason IS NULL) OR (status='RELEASED' AND released_at IS NOT NULL AND released_actor_type IS NOT NULL AND release_reason IS NOT NULL AND consumed_at IS NULL AND consumption_reason IS NULL) OR (status='CONSUMED' AND consumed_at IS NOT NULL AND consumption_reason IS NOT NULL AND released_at IS NULL AND released_actor_type IS NULL AND release_reason IS NULL))
);

INSERT INTO open_studio_pass_claims_v35(
  id,open_studio_pass_id,open_studio_listing_id,participant_mode,booking_id,registration_id,student_profile_id,status,
  claimed_at,reserved_actor_type,reserved_actor_id,released_at,released_actor_type,released_actor_id,release_reason,
  consumed_at,consumption_reason,created_at
)
SELECT
  id,open_studio_pass_id,open_studio_listing_id,participant_mode,booking_id,registration_id,student_profile_id,status,
  claimed_at,'ACCESS_USER',claimed_by_user_id,released_at,
  CASE WHEN released_by_user_id IS NOT NULL THEN 'ACCESS_USER' END,released_by_user_id,release_reason,
  consumed_at,consumption_reason,created_at
FROM open_studio_pass_claims;

DROP TABLE open_studio_pass_claims;
ALTER TABLE open_studio_pass_claims_v35 RENAME TO open_studio_pass_claims;

CREATE UNIQUE INDEX idx_open_studio_claim_live_pass ON open_studio_pass_claims(open_studio_pass_id) WHERE status IN ('RESERVED','CONSUMED');
CREATE UNIQUE INDEX idx_open_studio_claim_live_booking ON open_studio_pass_claims(booking_id) WHERE booking_id IS NOT NULL AND status IN ('RESERVED','CONSUMED');
CREATE UNIQUE INDEX idx_open_studio_claim_live_registration ON open_studio_pass_claims(registration_id) WHERE registration_id IS NOT NULL AND status IN ('RESERVED','CONSUMED');

CREATE TRIGGER open_studio_claim_insert_guard BEFORE INSERT ON open_studio_pass_claims WHEN NEW.status<>'RESERVED' OR NOT ((NEW.reserved_actor_type='ACCESS_USER' AND EXISTS(SELECT 1 FROM access_users WHERE id=NEW.reserved_actor_id)) OR (NEW.reserved_actor_type='PARENT_USER' AND EXISTS(SELECT 1 FROM parent_users WHERE id=NEW.reserved_actor_id))) OR NOT EXISTS(SELECT 1 FROM open_studio_passes p JOIN open_studio_listings l ON l.id=NEW.open_studio_listing_id JOIN sessions s ON s.id=l.session_id WHERE p.id=NEW.open_studio_pass_id AND ((NEW.participant_mode='OWNER' AND p.pass_class='MONTHLY_PATH' AND EXISTS(SELECT 1 FROM bookings b WHERE b.id=NEW.booking_id AND b.status='CONFIRMED' AND b.session_id=l.session_id AND b.student_profile_id=NEW.student_profile_id AND NEW.student_profile_id=p.owner_student_profile_id)) OR (NEW.participant_mode='SIBLING' AND p.pass_class='MONTHLY_PATH' AND EXISTS(SELECT 1 FROM registrations r WHERE r.id=NEW.registration_id AND r.status='CONFIRMED' AND r.session_id=l.session_id AND r.source_type='SIBLING' AND r.sponsor_house_membership_id=p.house_membership_id)) OR (NEW.participant_mode='GUEST' AND p.pass_class='BRING_A_FRIEND' AND EXISTS(SELECT 1 FROM registrations r WHERE r.id=NEW.registration_id AND r.status='CONFIRMED' AND r.session_id=l.session_id AND r.source_type='BRING_A_FRIEND' AND r.sponsor_house_membership_id=p.house_membership_id)))) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CLAIM_NOT_ALLOWED'); END;
CREATE TRIGGER open_studio_claim_update_guard BEFORE UPDATE ON open_studio_pass_claims WHEN NOT(OLD.status='RESERVED' AND NEW.status IN ('RELEASED','CONSUMED') AND NEW.id=OLD.id AND NEW.open_studio_pass_id=OLD.open_studio_pass_id AND NEW.open_studio_listing_id=OLD.open_studio_listing_id AND NEW.participant_mode=OLD.participant_mode AND NEW.booking_id IS OLD.booking_id AND NEW.registration_id IS OLD.registration_id AND NEW.student_profile_id IS OLD.student_profile_id AND NEW.claimed_at=OLD.claimed_at AND NEW.reserved_actor_type=OLD.reserved_actor_type AND NEW.reserved_actor_id=OLD.reserved_actor_id AND NEW.created_at=OLD.created_at) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CLAIM_IMMUTABLE'); END;
CREATE TRIGGER open_studio_claim_release_actor_guard BEFORE UPDATE ON open_studio_pass_claims WHEN NEW.status='RELEASED' AND NOT ((NEW.released_actor_type='ACCESS_USER' AND EXISTS(SELECT 1 FROM access_users WHERE id=NEW.released_actor_id)) OR (NEW.released_actor_type='PARENT_USER' AND EXISTS(SELECT 1 FROM parent_users WHERE id=NEW.released_actor_id))) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CLAIM_NOT_ALLOWED'); END;
CREATE TRIGGER open_studio_claim_delete_guard BEFORE DELETE ON open_studio_pass_claims BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CLAIM_IMMUTABLE'); END;
CREATE TRIGGER open_studio_booking_cancel_guard BEFORE UPDATE OF status ON bookings WHEN NEW.status='CANCELLED' AND EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE booking_id=OLD.id AND status IN ('RESERVED','CONSUMED')) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_RECONCILIATION_REQUIRED'); END;
CREATE TRIGGER open_studio_registration_cancel_guard BEFORE UPDATE OF status ON registrations WHEN NEW.status='CANCELLED' AND EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE registration_id=OLD.id AND status IN ('RESERVED','CONSUMED')) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_RECONCILIATION_REQUIRED'); END;
CREATE TRIGGER open_studio_listing_terminal_claim_guard BEFORE UPDATE OF status ON open_studio_listings WHEN NEW.status='CANCELLED' AND EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE open_studio_listing_id=OLD.id AND status IN ('RESERVED','CONSUMED')) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_RECONCILIATION_REQUIRED'); END;
CREATE TRIGGER open_studio_session_cancel_guard BEFORE UPDATE OF status ON sessions WHEN NEW.status='CANCELLED' AND EXISTS(SELECT 1 FROM open_studio_listings l JOIN open_studio_pass_claims c ON c.open_studio_listing_id=l.id WHERE l.session_id=OLD.id AND c.status IN ('RESERVED','CONSUMED')) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_RECONCILIATION_REQUIRED'); END;
CREATE TRIGGER open_studio_registration_no_show_guard BEFORE UPDATE OF no_show_recorded_at ON registrations WHEN NEW.no_show_recorded_at IS NOT NULL AND OLD.no_show_recorded_at IS NULL AND EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE registration_id=OLD.id AND status='RESERVED') BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_RECONCILIATION_REQUIRED'); END;
CREATE TRIGGER open_studio_participation_settlement_guard BEFORE INSERT ON session_participations WHEN (NEW.booking_id IS NOT NULL AND EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE booking_id=NEW.booking_id AND status='RESERVED')) OR (NEW.registration_id IS NOT NULL AND EXISTS(SELECT 1 FROM open_studio_pass_claims WHERE registration_id=NEW.registration_id AND status='RESERVED')) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_RECONCILIATION_REQUIRED'); END;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
