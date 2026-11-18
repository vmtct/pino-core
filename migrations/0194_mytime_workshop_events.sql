-- PAP-2169 / PAP-2163 MT-WORKSHOP; unnumbered candidate, NOT migration admission.
CREATE TABLE mytime_workshop_events (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 start_at TEXT NOT NULL CHECK(length(start_at)=24 AND substr(start_at,24,1)='Z'),
 end_at TEXT NOT NULL CHECK(length(end_at)=24 AND substr(end_at,24,1)='Z' AND end_at>start_at),
 specialty_id TEXT REFERENCES learning_specialties_v2(id) ON DELETE RESTRICT,
 capacity INTEGER CHECK(capacity IS NULL OR (typeof(capacity)='integer' AND capacity BETWEEN 1 AND 9007199254740991)),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 2000),
 event_lead_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 academic_lead_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 facebook_url TEXT CHECK(facebook_url IS NULL OR (length(facebook_url) BETWEEN 1 AND 2048 AND (facebook_url LIKE 'http://%' OR facebook_url LIKE 'https://%'))),
 status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK(status IN ('SCHEDULED','CANCELLED')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 9007199254740991),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 last_audit_event_id TEXT NOT NULL UNIQUE
);
CREATE INDEX idx_mytime_workshop_center_start ON mytime_workshop_events(center_id,start_at,id);
CREATE INDEX idx_mytime_workshop_center_id ON mytime_workshop_events(center_id,id DESC);
CREATE TABLE mytime_workshop_missions (
 event_id TEXT NOT NULL REFERENCES mytime_workshop_events(id) ON DELETE RESTRICT,
 mission_id TEXT NOT NULL REFERENCES learning_missions(id) ON DELETE RESTRICT,
 PRIMARY KEY(event_id,mission_id)
);
CREATE TABLE mytime_workshop_other_staff (
 event_id TEXT NOT NULL REFERENCES mytime_workshop_events(id) ON DELETE RESTRICT,
 staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 PRIMARY KEY(event_id,staff_id)
);
CREATE INDEX idx_mytime_workshop_mission_reverse ON mytime_workshop_missions(mission_id,event_id);
CREATE INDEX idx_mytime_workshop_staff_reverse ON mytime_workshop_other_staff(staff_id,event_id);
CREATE TABLE mytime_workshop_receipts (
 actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('create','patch','cancel')),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 event_id TEXT NOT NULL REFERENCES mytime_workshop_events(id) ON DELETE RESTRICT,
 committed_version INTEGER NOT NULL CHECK(committed_version>=1),
 audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT,
 PRIMARY KEY(actor_id,action,key_hash)
);
CREATE TRIGGER mytime_workshop_no_delete BEFORE DELETE ON mytime_workshop_events
BEGIN SELECT RAISE(ABORT,'WORKSHOP_DELETE_NOT_ALLOWED'); END;
CREATE TRIGGER mytime_workshop_initial_state BEFORE INSERT ON mytime_workshop_events
WHEN NEW.version<>1 OR NEW.status<>'SCHEDULED'
BEGIN SELECT RAISE(ABORT,'WORKSHOP_INITIAL_STATE'); END;
CREATE TRIGGER mytime_workshop_update_guard BEFORE UPDATE ON mytime_workshop_events
WHEN OLD.status='CANCELLED' OR NEW.id<>OLD.id OR NEW.created_at<>OLD.created_at
 OR NEW.created_by_user_id<>OLD.created_by_user_id OR NEW.version<>OLD.version+1
 OR NEW.last_audit_event_id=OLD.last_audit_event_id
BEGIN SELECT RAISE(ABORT,'WORKSHOP_IMMUTABLE_OR_VERSION'); END;
CREATE TRIGGER mytime_workshop_mission_insert_guard BEFORE INSERT ON mytime_workshop_missions
WHEN EXISTS(SELECT 1 FROM mytime_workshop_events WHERE id=NEW.event_id AND status='CANCELLED')
BEGIN SELECT RAISE(ABORT,'WORKSHOP_CANCELLED'); END;
CREATE TRIGGER mytime_workshop_mission_delete_guard BEFORE DELETE ON mytime_workshop_missions
WHEN EXISTS(SELECT 1 FROM mytime_workshop_events WHERE id=OLD.event_id AND status='CANCELLED')
BEGIN SELECT RAISE(ABORT,'WORKSHOP_CANCELLED'); END;
CREATE TRIGGER mytime_workshop_mission_update_guard BEFORE UPDATE ON mytime_workshop_missions
BEGIN SELECT RAISE(ABORT,'WORKSHOP_RELATION_REPLACE_ONLY'); END;
CREATE TRIGGER mytime_workshop_staff_insert_guard BEFORE INSERT ON mytime_workshop_other_staff
WHEN EXISTS(SELECT 1 FROM mytime_workshop_events WHERE id=NEW.event_id AND status='CANCELLED')
BEGIN SELECT RAISE(ABORT,'WORKSHOP_CANCELLED'); END;
CREATE TRIGGER mytime_workshop_staff_delete_guard BEFORE DELETE ON mytime_workshop_other_staff
WHEN EXISTS(SELECT 1 FROM mytime_workshop_events WHERE id=OLD.event_id AND status='CANCELLED')
BEGIN SELECT RAISE(ABORT,'WORKSHOP_CANCELLED'); END;
CREATE TRIGGER mytime_workshop_staff_update_guard BEFORE UPDATE ON mytime_workshop_other_staff
BEGIN SELECT RAISE(ABORT,'WORKSHOP_RELATION_REPLACE_ONLY'); END;
CREATE TRIGGER mytime_workshop_receipt_guard BEFORE INSERT ON mytime_workshop_receipts
WHEN NOT EXISTS(
 SELECT 1 FROM mytime_workshop_events e
 WHERE e.id=NEW.event_id AND e.version=NEW.committed_version
 AND e.updated_by_user_id=NEW.actor_id AND e.last_audit_event_id=NEW.audit_event_id
 AND ((NEW.action='create' AND e.version=1 AND e.status='SCHEDULED')
 OR (NEW.action='patch' AND e.version>1 AND e.status='SCHEDULED')
 OR (NEW.action='cancel' AND e.version>1 AND e.status='CANCELLED'))
 AND EXISTS(SELECT 1 FROM mytime_workshop_missions m WHERE m.event_id=e.id)
)
BEGIN SELECT RAISE(ABORT,'WORKSHOP_RECEIPT_INVARIANT'); END;
CREATE TRIGGER mytime_workshop_receipt_update_guard BEFORE UPDATE ON mytime_workshop_receipts
BEGIN SELECT RAISE(ABORT,'WORKSHOP_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER mytime_workshop_receipt_delete_guard BEFORE DELETE ON mytime_workshop_receipts
BEGIN SELECT RAISE(ABORT,'WORKSHOP_RECEIPT_IMMUTABLE'); END;
