-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_wish_rule_versions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  rules_key TEXT NOT NULL UNIQUE CHECK(length(trim(rules_key)) BETWEEN 1 AND 80 AND rules_key=lower(rules_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','RETIRED')),
  definition_json TEXT NOT NULL CHECK(json_valid(definition_json)),
  definition_hash TEXT CHECK(definition_hash IS NULL OR (length(definition_hash)=64 AND lower(definition_hash)=definition_hash)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  retired_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((status='DRAFT' AND definition_hash IS NULL AND published_at IS NULL AND retired_at IS NULL)
    OR (status='PUBLISHED' AND definition_hash IS NOT NULL AND published_at IS NOT NULL AND retired_at IS NULL)
    OR (status='RETIRED' AND definition_hash IS NOT NULL AND published_at IS NOT NULL AND retired_at IS NOT NULL))
);

CREATE TABLE pinoria_wish_rule_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  rule_id TEXT NOT NULL REFERENCES pinoria_wish_rule_versions(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('EDIT','PUBLISH','RETIRE')),
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  definition_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE TRIGGER pinoria_wish_rule_no_delete BEFORE DELETE ON pinoria_wish_rule_versions
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RULE_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_rule_published_guard BEFORE UPDATE ON pinoria_wish_rule_versions
WHEN OLD.status='RETIRED' OR (OLD.status='PUBLISHED' AND NOT (
  OLD.rules_key=NEW.rules_key AND OLD.display_name=NEW.display_name
  AND OLD.definition_json=NEW.definition_json AND OLD.definition_hash=NEW.definition_hash
  AND OLD.created_at=NEW.created_at AND OLD.published_at=NEW.published_at
  AND NEW.status='RETIRED' AND NEW.retired_at IS NOT NULL AND NEW.version=OLD.version+1
))
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RULE_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_banner_rule_insert_guard BEFORE INSERT ON pinoria_wish_banners
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wish_rule_versions r WHERE r.rules_key=NEW.rules_version AND r.status='PUBLISHED')
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RULE_NOT_PUBLISHED'); END;

CREATE TRIGGER pinoria_wish_banner_rule_update_guard BEFORE UPDATE OF rules_version ON pinoria_wish_banners
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wish_rule_versions r WHERE r.rules_key=NEW.rules_version AND r.status='PUBLISHED')
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RULE_NOT_PUBLISHED'); END;

INSERT INTO pinoria_wish_rule_versions(
  id,rules_key,display_name,status,definition_json,definition_hash,created_at,updated_at,published_at,retired_at,version
) VALUES(
  '019d2d00-0001-7000-8000-000000000001','pinoria-wish-v1-draft','Wish v1 tuning baseline','PUBLISHED',
  '{"version":"pinoria-wish-v1-draft","rareBaseRate":0.18,"rareHardPity":5,"mythicBaseRate":0.02,"mythicSoftPity":12,"mythicHardPity":16,"mythicRateByPity":[{"pity":12,"rate":0.08},{"pity":13,"rate":0.16},{"pity":14,"rate":0.3},{"pity":15,"rate":0.55},{"pity":16,"rate":1}],"featuredMythicRate":0.5,"perfectMemoryRate":0.15,"echoByRarity":{"COMMON":1,"RARE":3,"MYTHIC":12}}',
  '6c98d87f4eac7399acb7372252900afc5e30aacb158eb341f615e3ab725e739d','2026-08-29T00:00:00.000Z','2026-08-29T00:00:00.000Z','2026-08-29T00:00:00.000Z',NULL,1
);