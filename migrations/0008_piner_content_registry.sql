-- Piner learner/parent product-copy registry.
-- Fallback inventory is seeded idempotently by the Content module so code remains
-- the degraded-mode fallback while D1 becomes canonical once the module is used.

CREATE TABLE piner_content_registry_state (
  product TEXT NOT NULL,
  locale TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  PRIMARY KEY(product, locale)
);

CREATE TABLE piner_content_entries (
  id TEXT PRIMARY KEY,
  content_key TEXT NOT NULL,
  product TEXT NOT NULL,
  locale TEXT NOT NULL,
  surface TEXT NOT NULL,
  section TEXT NOT NULL,
  value_type TEXT NOT NULL CHECK (value_type IN ('label','text','cta','rich_text')),
  fallback_value TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(product, locale, content_key)
);

CREATE INDEX idx_piner_content_entries_scope
  ON piner_content_entries(product, locale, is_active, surface, section, content_key);

CREATE TABLE piner_content_releases (
  id TEXT PRIMARY KEY,
  product TEXT NOT NULL,
  locale TEXT NOT NULL,
  release_number INTEGER NOT NULL CHECK (release_number > 0),
  release_key TEXT NOT NULL UNIQUE,
  published_at TEXT NOT NULL,
  published_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(product, locale, release_number)
);

CREATE INDEX idx_piner_content_releases_scope
  ON piner_content_releases(product, locale, release_number DESC);

CREATE TABLE piner_content_versions (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES piner_content_entries(id) ON DELETE CASCADE,
  value TEXT NOT NULL,
  release_id TEXT REFERENCES piner_content_releases(id) ON DELETE RESTRICT,
  state TEXT NOT NULL CHECK (state IN ('draft','published')),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  CHECK (
    (state = 'draft' AND release_id IS NULL)
    OR (state = 'published' AND release_id IS NOT NULL)
  )
);

CREATE INDEX idx_piner_content_versions_entry
  ON piner_content_versions(entry_id, state, created_at DESC, id DESC);

CREATE UNIQUE INDEX idx_piner_content_versions_release_entry
  ON piner_content_versions(release_id, entry_id)
  WHERE release_id IS NOT NULL;
