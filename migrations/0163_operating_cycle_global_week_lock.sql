-- PAP-1373 / PAP-1372: single canonical lock, atomic migration transaction.
-- No online dual write. Old readers see the canonical field through a read-only
-- view; old writers fail closed. Retain immutable pre-cutover evidence until a
-- separately verified post-rollout cleanup, never use it as live lock truth.
ALTER TABLE term_weeks ADD COLUMN global_week_registration_locked INTEGER NOT NULL DEFAULT 0 CHECK(global_week_registration_locked IN (0,1));
ALTER TABLE term_weeks ADD COLUMN global_week_registration_version INTEGER NOT NULL DEFAULT 0 CHECK(global_week_registration_version >= 0);
ALTER TABLE term_weeks ADD COLUMN global_week_registration_updated_at TEXT;
ALTER TABLE term_weeks ADD COLUMN global_week_registration_actor_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
ALTER TABLE term_weeks ADD COLUMN global_week_registration_mutation_id TEXT;
UPDATE term_weeks SET
  global_week_registration_locked=(SELECT registration_locked FROM workforce_global_week_controls WHERE term_week_id=term_weeks.id),
  global_week_registration_version=(SELECT version FROM workforce_global_week_controls WHERE term_week_id=term_weeks.id),
  global_week_registration_updated_at=(SELECT updated_at FROM workforce_global_week_controls WHERE term_week_id=term_weeks.id),
  global_week_registration_actor_id=(SELECT updated_by_user_id FROM workforce_global_week_controls WHERE term_week_id=term_weeks.id),
  global_week_registration_mutation_id=(SELECT last_mutation_id FROM workforce_global_week_controls WHERE term_week_id=term_weeks.id)
WHERE EXISTS(SELECT 1 FROM workforce_global_week_controls WHERE term_week_id=term_weeks.id);
ALTER TABLE workforce_global_week_controls RENAME TO workforce_global_week_controls_pre_cutover;
CREATE TRIGGER global_week_pre_cutover_no_insert BEFORE INSERT ON workforce_global_week_controls_pre_cutover
BEGIN SELECT RAISE(ABORT,'GLOBAL_WEEK_LEGACY_STORAGE_FROZEN'); END;
CREATE TRIGGER global_week_pre_cutover_no_update BEFORE UPDATE ON workforce_global_week_controls_pre_cutover
BEGIN SELECT RAISE(ABORT,'GLOBAL_WEEK_LEGACY_STORAGE_FROZEN'); END;
CREATE TRIGGER global_week_pre_cutover_no_delete BEFORE DELETE ON workforce_global_week_controls_pre_cutover
BEGIN SELECT RAISE(ABORT,'GLOBAL_WEEK_LEGACY_STORAGE_FROZEN'); END;
CREATE VIEW workforce_global_week_controls AS SELECT
  id AS term_week_id, global_week_registration_locked AS registration_locked,
  global_week_registration_version AS version,
  global_week_registration_updated_at AS updated_at,
  global_week_registration_actor_id AS updated_by_user_id,
  global_week_registration_mutation_id AS last_mutation_id
FROM term_weeks WHERE global_week_registration_version > 0;
CREATE TRIGGER term_week_identity_immutable BEFORE UPDATE OF id,term_id ON term_weeks
WHEN NEW.id<>OLD.id OR NEW.term_id<>OLD.term_id
BEGIN SELECT RAISE(ABORT,'TERM_WEEK_IDENTITY_IMMUTABLE'); END;
