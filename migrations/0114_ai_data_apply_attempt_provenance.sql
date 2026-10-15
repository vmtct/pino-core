-- AI Data exact-attempt destination provenance for safe reconciliation.
ALTER TABLE terms ADD COLUMN ai_apply_attempt_id TEXT;
ALTER TABLE term_weeks ADD COLUMN ai_apply_attempt_id TEXT;

CREATE TRIGGER terms_clear_ai_apply_attempt_provenance
AFTER UPDATE ON terms
WHEN OLD.ai_apply_attempt_id IS NOT NULL
  AND NEW.ai_apply_attempt_id IS OLD.ai_apply_attempt_id
BEGIN
  UPDATE terms SET ai_apply_attempt_id = NULL WHERE id = NEW.id;
END;

CREATE TRIGGER term_weeks_clear_ai_apply_attempt_provenance
AFTER UPDATE ON term_weeks
WHEN OLD.ai_apply_attempt_id IS NOT NULL
  AND NEW.ai_apply_attempt_id IS OLD.ai_apply_attempt_id
BEGIN
  UPDATE term_weeks SET ai_apply_attempt_id = NULL WHERE id = NEW.id;
END;
