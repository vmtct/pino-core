-- PNR-WARD/F1-SET: canonical Ward-owned set membership + synthesized WEBM.
-- Legacy Wish pinoria_wearable_sets remains historical compatibility only.

CREATE TABLE pinoria_ward_sets (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  set_key TEXT NOT NULL UNIQUE CHECK(length(trim(set_key)) BETWEEN 1 AND 100 AND set_key=lower(set_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  webm_asset_key TEXT,
  status TEXT NOT NULL CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE TABLE pinoria_ward_set_members (
  set_id TEXT NOT NULL REFERENCES pinoria_ward_sets(id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order>=0),
  created_at TEXT NOT NULL,
  PRIMARY KEY(set_id,variant_id)
);
CREATE INDEX idx_pinoria_ward_set_members_variant
  ON pinoria_ward_set_members(variant_id,set_id);

CREATE TRIGGER pinoria_ward_set_member_insert_guard
BEFORE INSERT ON pinoria_ward_set_members
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v
  WHERE v.id=NEW.variant_id AND v.status<>'ARCHIVED'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_MEMBER_UNAVAILABLE'); END;

CREATE TRIGGER pinoria_ward_set_publish_guard
BEFORE UPDATE OF status,webm_asset_key ON pinoria_ward_sets
WHEN NEW.status='ACTIVE' AND (
  COALESCE(NULLIF(trim(NEW.webm_asset_key),''),'')=''
  OR NOT EXISTS(SELECT 1 FROM pinoria_ward_set_members m WHERE m.set_id=NEW.id)
  OR EXISTS(
    SELECT 1 FROM pinoria_ward_set_members m
    JOIN pinoria_wearable_variants v ON v.id=m.variant_id
    WHERE m.set_id=NEW.id AND v.status<>'ACTIVE'
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_PUBLISH_INVALID'); END;
CREATE TRIGGER pinoria_ward_set_member_mutation_guard_insert
BEFORE INSERT ON pinoria_ward_set_members
WHEN EXISTS(SELECT 1 FROM pinoria_ward_sets s WHERE s.id=NEW.set_id AND s.status<>'DRAFT')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_NOT_DRAFT'); END;

CREATE TRIGGER pinoria_ward_set_member_mutation_guard_delete
BEFORE DELETE ON pinoria_ward_set_members
WHEN EXISTS(SELECT 1 FROM pinoria_ward_sets s WHERE s.id=OLD.set_id AND s.status<>'DRAFT')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_NOT_DRAFT'); END;

CREATE TRIGGER pinoria_ward_set_lifecycle_guard
BEFORE UPDATE OF status ON pinoria_ward_sets
WHEN (OLD.status='ACTIVE' AND NEW.status='DRAFT') OR OLD.status='ARCHIVED'
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_LIFECYCLE_INVALID'); END;
CREATE TABLE pinoria_ward_set_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  set_id TEXT NOT NULL REFERENCES pinoria_ward_sets(id) ON DELETE RESTRICT,
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  created_at TEXT NOT NULL
);

CREATE TRIGGER pinoria_ward_set_version_guard
BEFORE INSERT ON pinoria_ward_set_lifecycle_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_ward_sets s
  WHERE s.id=NEW.set_id AND s.version=NEW.expected_version AND s.status<>'ARCHIVED'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_STALE_OR_ARCHIVED'); END;

CREATE TRIGGER pinoria_ward_set_lifecycle_immutable_update
BEFORE UPDATE ON pinoria_ward_set_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_LIFECYCLE_IMMUTABLE'); END;
CREATE TRIGGER pinoria_ward_set_lifecycle_immutable_delete
BEFORE DELETE ON pinoria_ward_set_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_LIFECYCLE_IMMUTABLE'); END;
