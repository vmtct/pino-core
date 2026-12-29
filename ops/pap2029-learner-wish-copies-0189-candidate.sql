-- PAP-2029 / PNR-WISH (MIG-TBD candidate; NOT a numbered migration, zero D1/runtime mutation).
-- Composes per-copy learner Wish grants onto live migrations/0189_pinoria_pls_wish_atomic_economy.sql tables,
-- cleanly decoupled from conflicting Draft PR #2458 (PAP-2470).
-- Ownership remains one wearable entitlement in pinoria_self_item_ownership; each outcome ordinal is a separate copy.
-- Founder-approved rule (2026-12-29, PAP-2029): block reversal/refund if any copy from the draw has been consumed.

CREATE TABLE pinoria_wish_copy_sources (
 debit_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_pls_wish_settlement_commits(debit_id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TRIGGER pinoria_wish_copy_source_guard BEFORE INSERT ON pinoria_wish_copy_sources
WHEN EXISTS (SELECT 1 FROM pinoria_pls_wish_settlement_commits WHERE debit_id=NEW.debit_id)
BEGIN SELECT RAISE(ABORT,'WISH_COPY_HISTORY'); END;

CREATE TRIGGER pinoria_wish_copy_commit BEFORE INSERT ON pinoria_pls_wish_settlement_commits BEGIN
 SELECT RAISE(ABORT,'WISH_COPY_COUNT') WHERE NOT EXISTS (
  SELECT 1 FROM pinoria_wish_pls_debits d
  JOIN pinoria_pls_wish_settlements s ON s.debit_id=d.id
  JOIN pinoria_pls_wish_outcomes o ON o.debit_id=d.id
  WHERE d.id=NEW.debit_id
  GROUP BY d.id,d.draw_count
  HAVING count(*)=d.draw_count AND min(o.ordinal)=1 AND max(o.ordinal)=d.draw_count
 );
 SELECT RAISE(ABORT,'WISH_COPY_REPLAY') WHERE EXISTS (
  SELECT 1 FROM pinoria_wish_copy_sources WHERE debit_id=NEW.debit_id
 );
 INSERT INTO pinoria_wish_copy_sources VALUES(NEW.debit_id);
END;

CREATE TABLE pinoria_wish_copy_uses (
 debit_id TEXT NOT NULL,
 ordinal INTEGER NOT NULL,
 item_revision INTEGER NOT NULL,
 self_id TEXT NOT NULL,
 use_id TEXT UNIQUE NOT NULL CHECK(length(trim(use_id))>0),
 PRIMARY KEY(debit_id,ordinal),
 FOREIGN KEY(debit_id,ordinal) REFERENCES pinoria_pls_wish_outcomes(debit_id,ordinal)
);

CREATE VIEW pinoria_wish_copies AS
 SELECT o.debit_id,o.ordinal,o.item_id,o.item_revision,s.self_id,o.duplicate,
  CASE WHEN r.debit_id IS NOT NULL THEN 'REVERSED'
       WHEN u.use_id IS NOT NULL THEN 'CONSUMED'
       ELSE 'AVAILABLE' END AS status
 FROM pinoria_wish_copy_sources c
 JOIN pinoria_pls_wish_outcomes o ON o.debit_id=c.debit_id
 JOIN pinoria_pls_wish_settlements s ON s.debit_id=c.debit_id
 LEFT JOIN pinoria_pls_wish_reversal_commits r ON r.debit_id=c.debit_id
 LEFT JOIN pinoria_wish_copy_uses u ON u.debit_id=c.debit_id AND u.ordinal=o.ordinal;

CREATE TRIGGER pinoria_wish_copy_use BEFORE INSERT ON pinoria_wish_copy_uses BEGIN
 SELECT RAISE(ABORT,'WISH_COPY_UNAVAILABLE') WHERE
  EXISTS (SELECT 1 FROM pinoria_wish_copy_uses WHERE use_id=NEW.use_id)
  OR NOT EXISTS (
   SELECT 1 FROM pinoria_wish_copies
   WHERE debit_id=NEW.debit_id
    AND ordinal=NEW.ordinal
    AND item_revision=NEW.item_revision
    AND self_id=NEW.self_id
    AND status='AVAILABLE'
  );
END;

-- Founder-approved rule (2026-12-29, PAP-2029): block reversal/refund if any copy from the draw has been consumed.
CREATE TRIGGER pinoria_wish_copy_reverse BEFORE INSERT ON pinoria_pls_wish_reversal_commits
WHEN EXISTS (SELECT 1 FROM pinoria_wish_copy_uses WHERE debit_id=NEW.debit_id)
BEGIN SELECT RAISE(ABORT,'WISH_COPY_CONSUMED'); END;

CREATE TRIGGER pinoria_wish_copy_sources_no_update BEFORE UPDATE ON pinoria_wish_copy_sources
BEGIN SELECT RAISE(ABORT,'WISH_COPY_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_copy_sources_no_delete BEFORE DELETE ON pinoria_wish_copy_sources
BEGIN SELECT RAISE(ABORT,'WISH_COPY_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_copy_uses_no_update BEFORE UPDATE ON pinoria_wish_copy_uses
BEGIN SELECT RAISE(ABORT,'WISH_COPY_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_copy_uses_no_delete BEFORE DELETE ON pinoria_wish_copy_uses
BEGIN SELECT RAISE(ABORT,'WISH_COPY_IMMUTABLE'); END;
