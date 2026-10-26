-- PAP-848 / Thang Tien V5: metadata-only Training catalog overlay.
-- workforce_training_modules remains the canonical Training identity; F0 modules/versions remain untouched.
-- Never rewrite/delete historical F0 assignments, certificates or audits.
CREATE TABLE workforce_training_catalog_v5 (
  module_id TEXT PRIMARY KEY NOT NULL REFERENCES workforce_training_modules(id) ON DELETE RESTRICT,
  code TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(code) BETWEEN 1 AND 60),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 500),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 80),
  track TEXT NOT NULL CHECK (length(track) BETWEEN 1 AND 80),
  popular INTEGER NOT NULL DEFAULT 0 CHECK (popular IN (0,1)),
  popularity_rank INTEGER NOT NULL DEFAULT 100 CHECK (popularity_rank BETWEEN 1 AND 9999),
  min_hours INTEGER NOT NULL DEFAULT 0 CHECK (min_hours BETWEEN 0 AND 100000),
  guide_url TEXT CHECK (guide_url IS NULL OR length(guide_url) <= 2000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  last_mutation_id TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id),
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK (deleted_at IS NULL OR active=0)
);

CREATE INDEX idx_workforce_training_catalog_v5_popular
ON workforce_training_catalog_v5(active, popular, popularity_rank, code)
WHERE deleted_at IS NULL;

CREATE INDEX idx_workforce_training_catalog_v5_path
ON workforce_training_catalog_v5(path, track, code)
WHERE deleted_at IS NULL;

CREATE TABLE workforce_training_catalog_v5_prerequisites (
  module_id TEXT NOT NULL REFERENCES workforce_training_catalog_v5(module_id) ON DELETE RESTRICT,
  prerequisite_module_id TEXT NOT NULL REFERENCES workforce_training_catalog_v5(module_id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (module_id, prerequisite_module_id),
  CHECK (module_id <> prerequisite_module_id)
);

CREATE INDEX idx_workforce_training_catalog_v5_reverse_prerequisite
ON workforce_training_catalog_v5_prerequisites(prerequisite_module_id, module_id);

-- A V5 catalog module is not an alternate master record. Its F0 module row is
-- the parent identity; its supplementary metadata and prerequisite edges are one-to-one.
-- Source-specific training completions and safe deletion are PAP-849/PAP-850 follow-on migrations.
CREATE TABLE workforce_training_catalog_v5_replay (
  idempotency_key_hash TEXT PRIMARY KEY NOT NULL CHECK (length(idempotency_key_hash) = 64),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  operation TEXT NOT NULL CHECK (operation IN ('CREATE','UPDATE')),
  module_id TEXT NOT NULL REFERENCES workforce_training_modules(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
