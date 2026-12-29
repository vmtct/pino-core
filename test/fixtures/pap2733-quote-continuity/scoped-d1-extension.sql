-- Synthetic target schema extension only; do not run against live D1.
-- Base is exact legacy.sql plus the existing scoped operator rehearsal.
-- Existing unscoped rows remain invisible. Real restore must assign UUIDs at import,
-- without updating legacy rows under active history triggers.
ALTER TABLE quotes ADD COLUMN core_id TEXT;
ALTER TABLE quotes ADD COLUMN created_at INTEGER;
ALTER TABLE quotes ADD COLUMN policy_version TEXT;
CREATE UNIQUE INDEX candidate_core_quote_id ON quotes(core_id) WHERE core_id IS NOT NULL;
CREATE INDEX candidate_core_quote_center_drafts ON quotes(center_id,status,updated_at,core_id);
CREATE TRIGGER candidate_core_scope_insert BEFORE INSERT ON quotes WHEN NEW.center_id IS NOT NULL AND
 (NEW.core_id IS NULL OR NEW.created_at IS NULL OR NEW.policy_version IS NULL OR length(NEW.policy_version)=0)
 BEGIN SELECT RAISE(ABORT,'missing scoped identity or policy'); END;
CREATE TRIGGER candidate_core_identity_immutable BEFORE UPDATE ON quotes WHEN OLD.center_id IS NOT NULL AND
 (OLD.core_id IS NOT NEW.core_id OR OLD.created_at IS NOT NEW.created_at)
 BEGIN SELECT RAISE(ABORT,'immutable canonical identity'); END;
