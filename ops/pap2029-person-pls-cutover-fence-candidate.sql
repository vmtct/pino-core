-- PAP-2029: UNNUMBERED offline rehearsal only; not a migration or activation authority.
-- Default legacy mode; drain fences all financial writes at the database boundary.
-- Toppi/Quick Choice remain unavailable in PERSON until replacement producers are admitted.
CREATE TABLE candidate_person_pls_cutover_control (
 id INTEGER PRIMARY KEY CHECK(id=1),
 mode TEXT NOT NULL CHECK(mode IN ('LEGACY','DRAIN','PERSON')),
 epoch INTEGER NOT NULL CHECK(typeof(epoch)='integer' AND epoch>=1)
);
INSERT INTO candidate_person_pls_cutover_control VALUES(1,'LEGACY',1);
CREATE TRIGGER candidate_pls_cutover_no_insert BEFORE INSERT ON candidate_person_pls_cutover_control
 BEGIN SELECT RAISE(ABORT,'PLS_CUTOVER_CONTROL_IMMUTABLE'); END;
CREATE TRIGGER candidate_pls_cutover_no_delete BEFORE DELETE ON candidate_person_pls_cutover_control
 BEGIN SELECT RAISE(ABORT,'PLS_CUTOVER_CONTROL_IMMUTABLE'); END;
CREATE TRIGGER candidate_pls_cutover_transition BEFORE UPDATE ON candidate_person_pls_cutover_control
 WHEN NEW.id<>OLD.id OR NEW.epoch<>OLD.epoch+1 OR NOT ((OLD.mode='LEGACY' AND NEW.mode='DRAIN') OR (OLD.mode='DRAIN' AND NEW.mode='PERSON'))
 BEGIN SELECT RAISE(ABORT,'PLS_CUTOVER_TRANSITION_INVALID'); END;
CREATE TRIGGER candidate_pls_toppi_fence BEFORE INSERT ON command_receipts
 WHEN NEW.command_scope='pinoria.pls.toppi_practice.v1' AND NOT EXISTS(SELECT 1 FROM candidate_person_pls_cutover_control WHERE id=1 AND mode='LEGACY')
 BEGIN SELECT RAISE(ABORT,'PLS_LEGACY_WRITE_FENCED'); END;
CREATE TRIGGER candidate_pls_native_toppi_receipt_fence BEFORE INSERT ON command_receipts
 WHEN NEW.command_scope='pinoria.pls.toppi_person.v1' AND NOT EXISTS(SELECT 1 FROM candidate_person_pls_cutover_control WHERE id=1 AND mode='PERSON')
 BEGIN SELECT RAISE(ABORT,'PLS_PERSON_WRITE_FENCED'); END;
CREATE TRIGGER candidate_pls_shop_fence BEFORE INSERT ON pinoria_shop_purchases
 WHEN NOT EXISTS(SELECT 1 FROM candidate_person_pls_cutover_control WHERE id=1 AND mode='LEGACY')
 BEGIN SELECT RAISE(ABORT,'PLS_LEGACY_WRITE_FENCED'); END;
CREATE TRIGGER candidate_pls_draw_fence BEFORE INSERT ON pinoria_wish_pls_debits
 WHEN NOT EXISTS(SELECT 1 FROM candidate_person_pls_cutover_control WHERE id=1 AND mode='LEGACY')
 BEGIN SELECT RAISE(ABORT,'PLS_LEGACY_WRITE_FENCED'); END;
CREATE TRIGGER candidate_pls_refund_fence BEFORE INSERT ON pinoria_wish_pls_refunds
 WHEN NOT EXISTS(SELECT 1 FROM candidate_person_pls_cutover_control WHERE id=1 AND mode='LEGACY')
 BEGIN SELECT RAISE(ABORT,'PLS_LEGACY_WRITE_FENCED'); END;
CREATE TRIGGER candidate_pls_person_fence BEFORE INSERT ON candidate_person_pls_events
 WHEN NOT EXISTS(SELECT 1 FROM candidate_person_pls_cutover_control WHERE id=1 AND mode='PERSON')
 BEGIN SELECT RAISE(ABORT,'PLS_PERSON_WRITE_FENCED'); END;
