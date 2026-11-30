-- PAP-2029: empty-Staging cutover rehearsal only. Not a numbered migration.
-- Install only with the candidate ledger and producer fence. Never import or delete data.
CREATE TRIGGER candidate_pls_empty_activation BEFORE UPDATE ON candidate_person_pls_cutover_control
 WHEN NEW.mode='PERSON' AND (
 EXISTS(SELECT 1 FROM command_receipts WHERE command_scope IN ('pinoria.pls.toppi_practice.v1','pinoria.pls.toppi_person.v1'))
 OR EXISTS(SELECT 1 FROM pinoria_shop_purchases)
 OR EXISTS(SELECT 1 FROM pinoria_wish_pls_debits)
 OR EXISTS(SELECT 1 FROM pinoria_wish_pls_refunds)
 OR EXISTS(SELECT 1 FROM pinoria_pls_wish_settlements)
 OR EXISTS(SELECT 1 FROM pinoria_pls_wish_settlement_commits)
 OR EXISTS(SELECT 1 FROM pinoria_pls_wish_reversals)
 OR EXISTS(SELECT 1 FROM pinoria_pls_wish_reversal_commits)
 OR EXISTS(SELECT 1 FROM candidate_person_pls_events)
 OR EXISTS(SELECT 1 FROM audit_events WHERE action IN ('PINORIA_PERSON_PLS_EARNED','PINORIA_PLS_WISH_DRAW','PINORIA_PLS_WISH_REVERSE') AND subject_type='person_pls_event')
 )
 BEGIN SELECT RAISE(ABORT,'PLS_EMPTY_ACTIVATION_REQUIRED'); END;
-- Founder withdrew Quick Choice commerce. Do not create an alternate native writer.
CREATE TRIGGER candidate_pls_quick_choice_retired BEFORE INSERT ON candidate_person_pls_events
 WHEN NEW.source_kind='QUICK_CHOICE'
 BEGIN SELECT RAISE(ABORT,'PLS_QUICK_CHOICE_RETIRED'); END;
