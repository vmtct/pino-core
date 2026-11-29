-- PAP-2029 Core Wish Economy / PAP-2431 Reception: local rehearsal only.
-- Not a numbered migration, runtime wallet, authorization, or historical backfill.
-- All producers must cut over atomically before a replacement balance can serve.
CREATE TABLE candidate_person_pls_events (
 id TEXT PRIMARY KEY NOT NULL,
 person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
 center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
 actor_ref TEXT NOT NULL CHECK(length(trim(actor_ref))>0),
 source_kind TEXT NOT NULL CHECK(source_kind IN ('TOPPI_PRACTICE','STAFF_TRAINING','STAFF_TRAINING_REVERSAL','QUICK_CHOICE','WISH_DRAW','WISH_REFUND')),
 source_id TEXT NOT NULL CHECK(length(trim(source_id))>0),
 delta INTEGER NOT NULL CHECK(typeof(delta)='integer' AND delta BETWEEN -9007199254740991 AND 9007199254740991 AND delta<>0),
 reversal_of TEXT UNIQUE REFERENCES candidate_person_pls_events(id) ON DELETE RESTRICT,
 occurred_at TEXT NOT NULL,
 UNIQUE(source_kind,source_id),
 CHECK((source_kind IN ('TOPPI_PRACTICE','STAFF_TRAINING','WISH_REFUND') AND delta>0)
    OR (source_kind IN ('QUICK_CHOICE','WISH_DRAW','STAFF_TRAINING_REVERSAL') AND delta<0)),
 CHECK((source_kind IN ('WISH_REFUND','STAFF_TRAINING_REVERSAL') AND reversal_of IS NOT NULL)
    OR (source_kind NOT IN ('WISH_REFUND','STAFF_TRAINING_REVERSAL') AND reversal_of IS NULL)),
 CHECK(source_kind NOT IN ('STAFF_TRAINING','STAFF_TRAINING_REVERSAL','WISH_DRAW','WISH_REFUND') OR center_id IS NOT NULL)
);
CREATE INDEX candidate_person_pls_events_person ON candidate_person_pls_events(person_id);
CREATE VIEW candidate_person_pls_balances AS
 SELECT p.id AS person_id, COALESCE(SUM(e.delta),0) AS balance
 FROM persons p LEFT JOIN candidate_person_pls_events e ON e.person_id=p.id GROUP BY p.id;
CREATE TRIGGER candidate_person_pls_balance_guard BEFORE INSERT ON candidate_person_pls_events
 WHEN COALESCE((SELECT balance FROM candidate_person_pls_balances WHERE person_id=NEW.person_id),0)+NEW.delta
  NOT BETWEEN CASE WHEN NEW.delta>0 OR NEW.source_kind='STAFF_TRAINING_REVERSAL' THEN -9007199254740991 ELSE 0 END AND 9007199254740991
 BEGIN SELECT RAISE(ABORT,'PERSON_PLS_BALANCE_OUT_OF_RANGE'); END;
CREATE TRIGGER candidate_person_pls_refund_guard BEFORE INSERT ON candidate_person_pls_events
 WHEN NEW.source_kind='WISH_REFUND' AND NOT EXISTS(
  SELECT 1 FROM candidate_person_pls_events e WHERE e.id=NEW.reversal_of AND e.source_kind='WISH_DRAW'
    AND e.person_id=NEW.person_id AND e.center_id=NEW.center_id AND e.delta=-NEW.delta
 )
 BEGIN SELECT RAISE(ABORT,'PERSON_PLS_REFUND_MISMATCH'); END;
CREATE TRIGGER candidate_person_pls_staff_training_reversal_guard BEFORE INSERT ON candidate_person_pls_events
 WHEN NEW.source_kind='STAFF_TRAINING_REVERSAL' AND NOT EXISTS(
  SELECT 1 FROM candidate_person_pls_events e WHERE e.id=NEW.reversal_of AND e.source_kind='STAFF_TRAINING'
    AND e.person_id=NEW.person_id AND e.center_id=NEW.center_id AND e.delta=-NEW.delta AND e.reversal_of IS NULL
 )
 BEGIN SELECT RAISE(ABORT,'PERSON_PLS_STAFF_TRAINING_REVERSAL_MISMATCH'); END;
CREATE TRIGGER candidate_person_pls_no_update BEFORE UPDATE ON candidate_person_pls_events
 BEGIN SELECT RAISE(ABORT,'PERSON_PLS_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_pls_no_delete BEFORE DELETE ON candidate_person_pls_events
 BEGIN SELECT RAISE(ABORT,'PERSON_PLS_IMMUTABLE'); END;
CREATE TRIGGER candidate_person_pls_collision_guard BEFORE INSERT ON candidate_person_pls_events
 WHEN EXISTS(SELECT 1 FROM candidate_person_pls_events e WHERE e.id=NEW.id OR (e.source_kind=NEW.source_kind AND e.source_id=NEW.source_id) OR (NEW.reversal_of IS NOT NULL AND e.reversal_of=NEW.reversal_of))
 BEGIN SELECT RAISE(ABORT,'PERSON_PLS_UNIQUE_SOURCE'); END;
