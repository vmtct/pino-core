-- PAP-1197 / PAP-1198: explicit HO Global TermWeek stop-switch; no Policy Center dependency.
-- Additive only: retain all legacy policy/window records and historical Center controls.
CREATE TABLE workforce_global_week_controls (
  term_week_id TEXT PRIMARY KEY NOT NULL REFERENCES term_weeks(id) ON DELETE RESTRICT,
  registration_locked INTEGER NOT NULL DEFAULT 0 CHECK(registration_locked IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  last_mutation_id TEXT NOT NULL
);
CREATE TRIGGER workforce_global_week_context_insert BEFORE INSERT ON workforce_global_week_controls
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_TERM_WEEK_REQUIRED')
  WHERE NOT EXISTS(
    SELECT 1 FROM term_weeks w JOIN terms t ON t.id=w.term_id
    WHERE w.id=NEW.term_week_id AND t.scope_type='GLOBAL'
  );
END;
CREATE TRIGGER workforce_global_week_identity_immutable BEFORE UPDATE OF term_week_id ON workforce_global_week_controls
WHEN NEW.term_week_id<>OLD.term_week_id
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_IDENTITY_IMMUTABLE'); END;
