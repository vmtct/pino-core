-- PAP-2157 / PAP-2146 MT-GUEST: SQL-ready rehearsal candidate, NOT a numbered migration.
-- Move to the legally allocated migration only after PAP-1387 JIT admission.
CREATE TABLE mytime_guest_profiles (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 person_id TEXT NOT NULL UNIQUE REFERENCES persons(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 name TEXT CHECK(name IS NULL OR length(trim(name)) BETWEEN 1 AND 160),
 gender TEXT CHECK(gender IS NULL OR gender IN ('MALE','FEMALE')),
 phone TEXT CHECK(phone IS NULL OR length(phone) BETWEEN 3 AND 32),
 birth_date TEXT CHECK(birth_date IS NULL OR (length(birth_date)=10 AND birth_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')),
 email TEXT CHECK(email IS NULL OR length(email) BETWEEN 1 AND 254),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 2000),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at TEXT NOT NULL,
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_at TEXT NOT NULL,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 last_audit_event_id TEXT NOT NULL UNIQUE
);
CREATE INDEX idx_mytime_guest_profiles_center_id ON mytime_guest_profiles(center_id,id DESC);
CREATE TABLE mytime_guest_receipts (
 actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('CREATE','EDIT')),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 guest_id TEXT NOT NULL REFERENCES mytime_guest_profiles(id) ON DELETE RESTRICT,
 committed_version INTEGER NOT NULL CHECK(committed_version>=1),
 PRIMARY KEY(actor_id,center_id,action,key_hash)
);
CREATE TRIGGER mytime_guest_immutable_scope
BEFORE UPDATE ON mytime_guest_profiles
WHEN NEW.id<>OLD.id OR NEW.person_id<>OLD.person_id OR NEW.center_id<>OLD.center_id
 OR NEW.created_at<>OLD.created_at OR NEW.created_by_user_id<>OLD.created_by_user_id
 OR NEW.version<>OLD.version+1 OR NEW.last_audit_event_id=OLD.last_audit_event_id
BEGIN SELECT RAISE(ABORT,'MYTIME_GUEST_IMMUTABLE_SCOPE'); END;
CREATE TRIGGER mytime_guest_delete_guard BEFORE DELETE ON mytime_guest_profiles
BEGIN SELECT RAISE(ABORT,'MYTIME_GUEST_DELETE_FORBIDDEN'); END;
CREATE TRIGGER mytime_guest_receipt_scope_guard BEFORE INSERT ON mytime_guest_receipts
WHEN NOT EXISTS(SELECT 1 FROM mytime_guest_profiles WHERE id=NEW.guest_id AND center_id=NEW.center_id AND version=NEW.committed_version AND updated_by_user_id=NEW.actor_id)
BEGIN SELECT RAISE(ABORT,'MYTIME_GUEST_RECEIPT_SCOPE'); END;
CREATE TRIGGER mytime_guest_receipt_update_guard BEFORE UPDATE ON mytime_guest_receipts
BEGIN SELECT RAISE(ABORT,'MYTIME_GUEST_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER mytime_guest_receipt_delete_guard BEFORE DELETE ON mytime_guest_receipts
BEGIN SELECT RAISE(ABORT,'MYTIME_GUEST_RECEIPT_IMMUTABLE'); END;
