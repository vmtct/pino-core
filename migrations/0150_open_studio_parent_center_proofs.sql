-- PAP-1230: explicit audited Parent-to-Center onboarding for Open Studio walk-ins.
-- A verified Parent contact is necessary, but does not alone establish Center affinity.
-- The BO operator must confirm the holder at that Center; no Student rows are fabricated.
PRAGMA foreign_keys = ON;

CREATE TABLE open_studio_parent_center_proofs (
 id TEXT PRIMARY KEY NOT NULL,
 parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 verified_contact_id TEXT NOT NULL REFERENCES parent_contact_identifiers(id) ON DELETE RESTRICT,
 method TEXT NOT NULL CHECK(method='VERIFIED_CONTACT_ONSITE'),
 verified_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 verified_at TEXT NOT NULL,
 request_id TEXT NOT NULL UNIQUE,
 revoked_at TEXT,
 revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 CHECK((revoked_at IS NULL AND revoked_by_user_id IS NULL) OR
       (revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL))
);
CREATE UNIQUE INDEX idx_os_parent_center_one_live_proof
 ON open_studio_parent_center_proofs(parent_user_id,center_id)
 WHERE revoked_at IS NULL;
CREATE INDEX idx_os_parent_center_proof_center
 ON open_studio_parent_center_proofs(center_id,parent_user_id,verified_at);

CREATE TRIGGER os_parent_center_proof_source_guard BEFORE INSERT ON open_studio_parent_center_proofs
BEGIN
 SELECT RAISE(ABORT,'OS_PARENT_NOT_ACTIVE') WHERE NOT EXISTS
  (SELECT 1 FROM parent_users p WHERE p.id=NEW.parent_user_id AND p.status='ACTIVE');
 SELECT RAISE(ABORT,'OS_CONTACT_NOT_VERIFIED') WHERE NOT EXISTS
  (SELECT 1 FROM parent_contact_identifiers c
   WHERE c.id=NEW.verified_contact_id AND c.parent_user_id=NEW.parent_user_id
   AND c.verified_at IS NOT NULL AND c.verified_at<=NEW.verified_at
   AND c.retired_at IS NULL);
END;
CREATE TRIGGER os_parent_center_proof_mutation_guard BEFORE UPDATE ON open_studio_parent_center_proofs
BEGIN
 SELECT RAISE(ABORT,'OS_PARENT_PROOF_IDENTITY_IMMUTABLE') WHERE
  NEW.id<>OLD.id OR NEW.parent_user_id<>OLD.parent_user_id OR
  NEW.center_id<>OLD.center_id OR NEW.verified_contact_id<>OLD.verified_contact_id OR
  NEW.method<>OLD.method OR NEW.verified_by_user_id<>OLD.verified_by_user_id OR
  NEW.verified_at<>OLD.verified_at OR NEW.request_id<>OLD.request_id;
 SELECT RAISE(ABORT,'OS_PARENT_PROOF_VERSION') WHERE NEW.version<>OLD.version+1;
 SELECT RAISE(ABORT,'OS_PARENT_PROOF_REVOKED') WHERE OLD.revoked_at IS NOT NULL OR
  (NEW.revoked_at IS NULL OR NEW.revoked_by_user_id IS NULL);
END;
CREATE TRIGGER os_parent_center_proof_no_delete BEFORE DELETE ON open_studio_parent_center_proofs
BEGIN SELECT RAISE(ABORT,'OS_PARENT_PROOF_IMMUTABLE'); END;

CREATE TABLE open_studio_parent_center_proof_events (
 id TEXT PRIMARY KEY NOT NULL,
 proof_id TEXT NOT NULL REFERENCES open_studio_parent_center_proofs(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('VERIFIED','REVOKED')),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 at TEXT NOT NULL
);
CREATE INDEX idx_os_parent_center_proof_events ON open_studio_parent_center_proof_events(proof_id,at);
-- No duplicate VERIFY/REVOKE audit row even under concurrent retries.
CREATE UNIQUE INDEX idx_os_parent_center_one_event_per_action
 ON open_studio_parent_center_proof_events(proof_id,action);
CREATE TRIGGER os_parent_center_proof_event_no_update BEFORE UPDATE ON open_studio_parent_center_proof_events
BEGIN SELECT RAISE(ABORT,'OS_PARENT_PROOF_EVENT_IMMUTABLE'); END;
CREATE TRIGGER os_parent_center_proof_event_no_delete BEFORE DELETE ON open_studio_parent_center_proof_events
BEGIN SELECT RAISE(ABORT,'OS_PARENT_PROOF_EVENT_IMMUTABLE'); END;
