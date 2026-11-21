-- PAP-2240 / Event Participation and Usage; additive to existing Workshop Event rows.
PRAGMA foreign_keys = ON;

ALTER TABLE mytime_workshop_events
  ADD COLUMN event_type TEXT NOT NULL DEFAULT 'WORKSHOP'
  CHECK(event_type IN ('WORKSHOP','OPEN_STUDIO','RECITAL','SHOWCASE','COMMUNITY'));

CREATE TABLE mytime_workshop_participations (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  event_id TEXT NOT NULL REFERENCES mytime_workshop_events(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'INVITED' CHECK(status IN ('INVITED','USED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 9007199254740991),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  last_audit_event_id TEXT NOT NULL UNIQUE,
  UNIQUE(event_id,person_id)
);
CREATE INDEX idx_mytime_workshop_participations_center_id
  ON mytime_workshop_participations(center_id,id DESC);
CREATE INDEX idx_mytime_workshop_participations_event_id
  ON mytime_workshop_participations(event_id,id DESC);
CREATE INDEX idx_mytime_workshop_participations_person_id
  ON mytime_workshop_participations(person_id,id DESC);

CREATE TABLE mytime_workshop_participation_guardian_consents (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  participation_id TEXT NOT NULL UNIQUE REFERENCES mytime_workshop_participations(id) ON DELETE RESTRICT,
  guardian_parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  policy_version TEXT NOT NULL CHECK(length(trim(policy_version)) BETWEEN 1 AND 64),
  consented_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  recorded_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  consent_source TEXT NOT NULL CHECK(consent_source='STAFF_RECORDED'),
  audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT
);
CREATE INDEX idx_mytime_workshop_participation_guardian_consents_guardian
  ON mytime_workshop_participation_guardian_consents(guardian_parent_user_id,recorded_at DESC);

CREATE TABLE mytime_workshop_usage_instances (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  participation_id TEXT NOT NULL REFERENCES mytime_workshop_participations(id) ON DELETE RESTRICT,
  event_id TEXT NOT NULL REFERENCES mytime_workshop_events(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
  occurred_at TEXT NOT NULL CHECK(length(occurred_at)=24 AND substr(occurred_at,24,1)='Z'),
  group_key TEXT CHECK(group_key IS NULL OR group_key IN ('ART','PIANO')),
  note TEXT CHECK(note IS NULL OR length(trim(note)) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT
);
CREATE INDEX idx_mytime_workshop_usage_participation_time
  ON mytime_workshop_usage_instances(participation_id,occurred_at DESC,id DESC);
CREATE INDEX idx_mytime_workshop_usage_center_time
  ON mytime_workshop_usage_instances(center_id,occurred_at DESC,id DESC);

CREATE TABLE mytime_workshop_participation_receipts (
  actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('CREATE_PARTICIPATION','RECORD_USAGE')),
  key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  participation_id TEXT NOT NULL REFERENCES mytime_workshop_participations(id) ON DELETE RESTRICT,
  usage_id TEXT REFERENCES mytime_workshop_usage_instances(id) ON DELETE RESTRICT,
  committed_version INTEGER NOT NULL CHECK(typeof(committed_version)='integer' AND committed_version>=1),
  audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT,
  PRIMARY KEY(actor_id,action,key_hash),
  CHECK((action='CREATE_PARTICIPATION' AND usage_id IS NULL) OR (action='RECORD_USAGE' AND usage_id IS NOT NULL))
);

CREATE TRIGGER mytime_workshop_participation_initial_guard
BEFORE INSERT ON mytime_workshop_participations
WHEN NEW.version<>1 OR NEW.status<>'INVITED'
 OR NOT EXISTS(SELECT 1 FROM mytime_workshop_events e WHERE e.id=NEW.event_id AND e.center_id=NEW.center_id AND e.status='SCHEDULED')
BEGIN SELECT RAISE(ABORT,'WORKSHOP_PARTICIPATION_INITIAL_STATE'); END;

CREATE TRIGGER mytime_workshop_participation_event_type_guard
BEFORE UPDATE OF event_type ON mytime_workshop_events
WHEN NEW.event_type<>OLD.event_type AND EXISTS(
  SELECT 1 FROM mytime_workshop_participations p WHERE p.event_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'WORKSHOP_EVENT_TYPE_HAS_PARTICIPATIONS'); END;

CREATE TRIGGER mytime_workshop_participation_update_guard
BEFORE UPDATE ON mytime_workshop_participations
WHEN NEW.id<>OLD.id OR NEW.event_id<>OLD.event_id OR NEW.center_id<>OLD.center_id OR NEW.person_id<>OLD.person_id
 OR NEW.created_at<>OLD.created_at OR NEW.created_by_user_id<>OLD.created_by_user_id
 OR NEW.version<>OLD.version+1 OR NEW.last_audit_event_id=OLD.last_audit_event_id
 OR NEW.status NOT IN ('INVITED','USED') OR (OLD.status='USED' AND NEW.status<>'USED')
BEGIN SELECT RAISE(ABORT,'WORKSHOP_PARTICIPATION_IMMUTABLE_SCOPE'); END;

CREATE TRIGGER mytime_workshop_participation_delete_guard
BEFORE DELETE ON mytime_workshop_participations
BEGIN SELECT RAISE(ABORT,'WORKSHOP_PARTICIPATION_DELETE_FORBIDDEN'); END;

CREATE TRIGGER mytime_workshop_participation_center_guard
BEFORE UPDATE OF center_id ON mytime_workshop_events
WHEN NEW.center_id<>OLD.center_id AND EXISTS(
  SELECT 1 FROM mytime_workshop_participations p WHERE p.event_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'WORKSHOP_CENTER_HAS_PARTICIPATIONS'); END;

CREATE TRIGGER mytime_workshop_guardian_consent_insert_guard
BEFORE INSERT ON mytime_workshop_participation_guardian_consents
WHEN NOT EXISTS(
  SELECT 1
  FROM mytime_workshop_participations p
  JOIN mytime_workshop_events e ON e.id=p.event_id
  WHERE p.id=NEW.participation_id
    AND (
      EXISTS(
        SELECT 1 FROM mytime_guest_profiles guest
        JOIN parent_users parent ON parent.id=guest.guardian_parent_user_id AND parent.status='ACTIVE'
        WHERE guest.person_id=p.person_id AND guest.center_id=p.center_id
          AND guest.category IN ('MINOR','UNKNOWN') AND guest.guardian_parent_user_id=NEW.guardian_parent_user_id
      )
      OR EXISTS(
        SELECT 1
        FROM (
          SELECT student_profile_id FROM person_student_profile_links WHERE person_id=p.person_id
          UNION ALL
          SELECT student_profile_id FROM person_student_profile_explicit_links WHERE person_id=p.person_id
        ) link
        JOIN guardian_relationships guardian ON guardian.student_id=link.student_profile_id
        JOIN parent_users parent ON parent.id=guardian.parent_user_id AND parent.status='ACTIVE'
        WHERE guardian.parent_user_id=NEW.guardian_parent_user_id AND guardian.status='ACTIVE'
          AND guardian.effective_from<=e.start_at
          AND (guardian.effective_until_exclusive IS NULL OR e.start_at<guardian.effective_until_exclusive)
      )
    )
)
BEGIN SELECT RAISE(ABORT,'WORKSHOP_GUARDIAN_CONSENT_NOT_CURRENT'); END;

CREATE TRIGGER mytime_workshop_guardian_consent_update_guard
BEFORE UPDATE ON mytime_workshop_participation_guardian_consents
BEGIN SELECT RAISE(ABORT,'WORKSHOP_GUARDIAN_CONSENT_IMMUTABLE'); END;
CREATE TRIGGER mytime_workshop_guardian_consent_delete_guard
BEFORE DELETE ON mytime_workshop_participation_guardian_consents
BEGIN SELECT RAISE(ABORT,'WORKSHOP_GUARDIAN_CONSENT_IMMUTABLE'); END;

CREATE TRIGGER mytime_workshop_usage_insert_guard
BEFORE INSERT ON mytime_workshop_usage_instances
WHEN NOT EXISTS(
  SELECT 1
  FROM mytime_workshop_participations p
  JOIN mytime_workshop_events e ON e.id=p.event_id
  WHERE p.id=NEW.participation_id AND p.event_id=NEW.event_id
    AND p.center_id=NEW.center_id AND p.person_id=NEW.person_id
    AND p.status IN ('INVITED','USED') AND e.status='SCHEDULED' AND e.center_id=p.center_id
)
BEGIN SELECT RAISE(ABORT,'WORKSHOP_USAGE_PARTICIPATION_MISMATCH'); END;

CREATE TRIGGER mytime_workshop_usage_update_guard
BEFORE UPDATE ON mytime_workshop_usage_instances
BEGIN SELECT RAISE(ABORT,'WORKSHOP_USAGE_IMMUTABLE'); END;
CREATE TRIGGER mytime_workshop_usage_delete_guard
BEFORE DELETE ON mytime_workshop_usage_instances
BEGIN SELECT RAISE(ABORT,'WORKSHOP_USAGE_IMMUTABLE'); END;

CREATE TRIGGER mytime_workshop_participation_receipt_insert_guard
BEFORE INSERT ON mytime_workshop_participation_receipts
WHEN NOT EXISTS(
  SELECT 1 FROM mytime_workshop_participations p
  WHERE p.id=NEW.participation_id AND p.version=NEW.committed_version
    AND p.updated_by_user_id=NEW.actor_id AND p.last_audit_event_id=NEW.audit_event_id
    AND (
      (NEW.action='CREATE_PARTICIPATION' AND NEW.usage_id IS NULL AND p.version=1 AND p.status='INVITED')
      OR
      (NEW.action='RECORD_USAGE' AND NEW.usage_id IS NOT NULL AND p.version>1 AND p.status='USED'
        AND EXISTS(SELECT 1 FROM mytime_workshop_usage_instances u WHERE u.id=NEW.usage_id AND u.participation_id=p.id))
    )
)
BEGIN SELECT RAISE(ABORT,'WORKSHOP_PARTICIPATION_RECEIPT_INVARIANT'); END;
CREATE TRIGGER mytime_workshop_participation_receipt_update_guard
BEFORE UPDATE ON mytime_workshop_participation_receipts
BEGIN SELECT RAISE(ABORT,'WORKSHOP_PARTICIPATION_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER mytime_workshop_participation_receipt_delete_guard
BEFORE DELETE ON mytime_workshop_participation_receipts
BEGIN SELECT RAISE(ABORT,'WORKSHOP_PARTICIPATION_RECEIPT_IMMUTABLE'); END;