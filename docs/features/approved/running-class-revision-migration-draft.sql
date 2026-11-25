-- PLT-DELIVERY / PAP-1037 / PAP-2225. Unnumbered draft; not a deployable migration.
-- Existing rows become known only at migration cutover; do not synthesize earlier versions.
CREATE TABLE running_class_revisions (
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version>0),
  effective_at TEXT NOT NULL CHECK(length(effective_at)=24 AND substr(effective_at,24,1)='Z'),
  origin TEXT NOT NULL CHECK(origin IN ('BASELINE','CREATE','UPDATE')),
  center_id TEXT NOT NULL,
  path_program_id TEXT NOT NULL,
  learning_space_id TEXT NOT NULL,
  operational_name TEXT NOT NULL,
  weekday_iso INTEGER NOT NULL CHECK(weekday_iso BETWEEN 1 AND 7),
  window_starts_local TEXT NOT NULL,
  window_ends_local TEXT NOT NULL,
  delivery_topology TEXT NOT NULL,
  default_participation_minutes INTEGER,
  optimal_concurrent_capacity INTEGER NOT NULL,
  hard_concurrent_capacity INTEGER,
  status TEXT NOT NULL,
  PRIMARY KEY(running_class_id,version)
);
CREATE INDEX idx_running_class_revision_effective
 ON running_class_revisions(running_class_id,effective_at DESC,version DESC);
INSERT INTO running_class_revisions
 SELECT id,version,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'BASELINE',
 center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status
 FROM running_classes;
CREATE TRIGGER running_class_revision_after_create AFTER INSERT ON running_classes
BEGIN
 INSERT INTO running_class_revisions VALUES(NEW.id,NEW.version,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'CREATE',
 NEW.center_id,NEW.path_program_id,NEW.learning_space_id,NEW.operational_name,NEW.weekday_iso,NEW.window_starts_local,NEW.window_ends_local,NEW.delivery_topology,NEW.default_participation_minutes,NEW.optimal_concurrent_capacity,NEW.hard_concurrent_capacity,NEW.status);
END;
CREATE TRIGGER running_class_revision_version_guard BEFORE UPDATE ON running_classes
WHEN NEW.version<>OLD.version+1 AND (
 NEW.version<>OLD.version OR NEW.center_id IS NOT OLD.center_id OR NEW.path_program_id IS NOT OLD.path_program_id OR
 NEW.learning_space_id IS NOT OLD.learning_space_id OR NEW.operational_name IS NOT OLD.operational_name OR
 NEW.weekday_iso IS NOT OLD.weekday_iso OR NEW.window_starts_local IS NOT OLD.window_starts_local OR
 NEW.window_ends_local IS NOT OLD.window_ends_local OR NEW.delivery_topology IS NOT OLD.delivery_topology OR
 NEW.default_participation_minutes IS NOT OLD.default_participation_minutes OR NEW.optimal_concurrent_capacity IS NOT OLD.optimal_concurrent_capacity OR
 NEW.hard_concurrent_capacity IS NOT OLD.hard_concurrent_capacity OR NEW.status IS NOT OLD.status)
BEGIN SELECT RAISE(ABORT,'RUNNING_CLASS_REVISION_VERSION_REQUIRED'); END;
CREATE TRIGGER running_class_revision_after_update AFTER UPDATE OF version ON running_classes
WHEN NEW.version=OLD.version+1
BEGIN
 INSERT INTO running_class_revisions VALUES(NEW.id,NEW.version,
 max(strftime('%Y-%m-%dT%H:%M:%fZ','now'),(SELECT effective_at FROM running_class_revisions WHERE running_class_id=OLD.id AND version=OLD.version)),
 'UPDATE',NEW.center_id,NEW.path_program_id,NEW.learning_space_id,NEW.operational_name,NEW.weekday_iso,NEW.window_starts_local,NEW.window_ends_local,NEW.delivery_topology,NEW.default_participation_minutes,NEW.optimal_concurrent_capacity,NEW.hard_concurrent_capacity,NEW.status);
END;
CREATE TRIGGER running_class_revision_immutable_update BEFORE UPDATE ON running_class_revisions
BEGIN SELECT RAISE(ABORT,'RUNNING_CLASS_REVISION_IMMUTABLE'); END;
CREATE TRIGGER running_class_revision_immutable_delete BEFORE DELETE ON running_class_revisions
BEGIN SELECT RAISE(ABORT,'RUNNING_CLASS_REVISION_IMMUTABLE'); END;
