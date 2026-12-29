-- PAP-2029: isolated learner rehearsal after native reversal schema. No backfill.
-- Ownership remains the wearable entitlement. Each outcome is a separate copy.
CREATE TABLE candidate_wish_copy_sources (
 event_id TEXT PRIMARY KEY NOT NULL REFERENCES candidate_person_wish_native_commits(event_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TRIGGER candidate_wish_copy_source_guard BEFORE INSERT ON candidate_wish_copy_sources
WHEN EXISTS (SELECT 1 FROM candidate_person_wish_native_commits WHERE event_id=NEW.event_id)
 OR NOT EXISTS (SELECT 1 FROM candidate_person_wish_draw_presence
 WHERE event_id=NEW.event_id AND source_type='STUDENT_VISIT')
BEGIN SELECT RAISE(ABORT,'WISH_COPY_HISTORY'); END;
CREATE TRIGGER candidate_wish_copy_commit BEFORE INSERT ON candidate_person_wish_native_commits
WHEN EXISTS (SELECT 1 FROM candidate_person_wish_draw_presence
 WHERE event_id=NEW.event_id AND source_type='STUDENT_VISIT')
BEGIN
 SELECT RAISE(ABORT,'WISH_COPY_COUNT') WHERE NOT EXISTS (
  SELECT 1 FROM candidate_person_wish_native_settlements s
  JOIN candidate_person_wish_native_outcomes o ON o.event_id=s.event_id
  WHERE s.event_id=NEW.event_id GROUP BY s.event_id,s.draw_count
  HAVING count(*)=s.draw_count AND min(o.ordinal)=1 AND max(o.ordinal)=s.draw_count);
 SELECT RAISE(ABORT,'WISH_COPY_REPLAY') WHERE EXISTS
 (SELECT 1 FROM candidate_wish_copy_sources WHERE event_id=NEW.event_id);
 INSERT INTO candidate_wish_copy_sources VALUES(NEW.event_id);
END;

CREATE TABLE candidate_wish_copy_uses (
 event_id TEXT NOT NULL, ordinal INTEGER NOT NULL, item_revision INTEGER NOT NULL,
 self_id TEXT NOT NULL, use_id TEXT UNIQUE NOT NULL CHECK(length(trim(use_id))>0),
 PRIMARY KEY(event_id,ordinal),
 FOREIGN KEY(event_id,ordinal) REFERENCES candidate_person_wish_native_outcomes(event_id,ordinal)
);
CREATE VIEW candidate_wish_copies AS
 SELECT o.event_id,o.ordinal,o.item_id,o.item_revision,s.self_id,o.duplicate,
 CASE WHEN r.draw_id IS NOT NULL THEN 'REVERSED'
      WHEN u.use_id IS NOT NULL THEN 'CONSUMED' ELSE 'AVAILABLE' END AS status
 FROM candidate_wish_copy_sources c
 JOIN candidate_person_wish_native_outcomes o ON o.event_id=c.event_id
 JOIN candidate_person_wish_native_settlements s ON s.event_id=c.event_id
 LEFT JOIN candidate_person_wish_native_reversal_commits r ON r.draw_id=c.event_id
 LEFT JOIN candidate_wish_copy_uses u ON u.event_id=c.event_id AND u.ordinal=o.ordinal;

CREATE TRIGGER candidate_wish_copy_use BEFORE INSERT ON candidate_wish_copy_uses BEGIN
 SELECT RAISE(ABORT,'WISH_COPY_UNAVAILABLE') WHERE
 EXISTS (SELECT 1 FROM candidate_wish_copy_uses WHERE use_id=NEW.use_id)
 OR NOT EXISTS (SELECT 1 FROM candidate_wish_copies WHERE event_id=NEW.event_id
 AND ordinal=NEW.ordinal AND item_revision=NEW.item_revision AND self_id=NEW.self_id
 AND status='AVAILABLE');
END;
-- Founder-approved rule (2026-12-29, PAP-2029): block reversal/refund if any copy from the draw has been consumed.
CREATE TRIGGER candidate_wish_copy_reverse BEFORE INSERT ON candidate_person_wish_native_reversal_commits
WHEN EXISTS (SELECT 1 FROM candidate_wish_copy_uses WHERE event_id=NEW.draw_id)
BEGIN SELECT RAISE(ABORT,'WISH_COPY_CONSUMED'); END;
CREATE TRIGGER candidate_wish_copy_sources_update BEFORE UPDATE ON candidate_wish_copy_sources
BEGIN SELECT RAISE(ABORT,'WISH_COPY_IMMUTABLE'); END;
CREATE TRIGGER candidate_wish_copy_sources_delete BEFORE DELETE ON candidate_wish_copy_sources
BEGIN SELECT RAISE(ABORT,'WISH_COPY_IMMUTABLE'); END;
CREATE TRIGGER candidate_wish_copy_uses_update BEFORE UPDATE ON candidate_wish_copy_uses
BEGIN SELECT RAISE(ABORT,'WISH_COPY_IMMUTABLE'); END;
CREATE TRIGGER candidate_wish_copy_uses_delete BEFORE DELETE ON candidate_wish_copy_uses
BEGIN SELECT RAISE(ABORT,'WISH_COPY_IMMUTABLE'); END;
