-- PAP-723. Greenfield Mission Catalog, no FK on soft Path/prerequisite references.
-- This migration is SOURCE-ONLY under PAP-512 MERGE-ONLY; do not apply to remote D1.
CREATE TABLE IF NOT EXISTS learning_missions (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 5),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','INACTIVE')),
  description TEXT,
  guideline TEXT,
  pls_value INTEGER NOT NULL DEFAULT 0 CHECK(typeof(pls_value)='integer' AND pls_value>=0),
  paper_size TEXT CHECK(paper_size IS NULL OR paper_size IN ('B5','A4','A3')),
  path_program_id TEXT,
  path_key_snapshot TEXT,
  prerequisite_mission_id TEXT,
  prerequisite_code_snapshot TEXT,
  reconciliation_status TEXT NOT NULL DEFAULT 'READY' CHECK(reconciliation_status IN ('READY','PENDING','CONFLICT')),
  reconciliation_diagnostics_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(reconciliation_diagnostics_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1)
);
CREATE INDEX IF NOT EXISTS idx_learning_missions_status_level ON learning_missions(status,level,code);
CREATE INDEX IF NOT EXISTS idx_learning_missions_path ON learning_missions(path_program_id,status,code);
CREATE TRIGGER IF NOT EXISTS learning_missions_no_delete BEFORE DELETE ON learning_missions
BEGIN SELECT RAISE(ABORT,'MISSION_DELETE_NOT_ALLOWED'); END;
