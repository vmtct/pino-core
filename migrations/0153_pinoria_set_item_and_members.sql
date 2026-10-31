-- PAP-1226 / PAP-1120. DRAFT protected D1 migration. Existing Item is the only authority.
-- D1 migrations execute transactionally; defer FKs while preserving 0148 S1 revisions
-- and 0151 Variant links across the constrained parent-table rebuild.
PRAGMA defer_foreign_keys = ON;
CREATE TABLE pinoria_s2_item_backup AS SELECT * FROM pinoria_items;
CREATE TABLE pinoria_s2_revision_backup AS SELECT * FROM pinoria_item_revisions;

DROP TRIGGER pinoria_item_revision_must_match_current;
DROP TRIGGER pinoria_item_variant_guard_insert;
DROP TRIGGER pinoria_item_variant_guard_update;
DELETE FROM pinoria_item_revisions;
UPDATE pinoria_items SET variant_of_item_id=NULL;
DROP TABLE pinoria_items;

CREATE TABLE pinoria_items_s2 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  item_key TEXT NOT NULL UNIQUE CHECK(length(trim(item_key)) BETWEEN 1 AND 120 AND item_key=lower(item_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 160),
  item_type TEXT NOT NULL CHECK(item_type IN ('WEARABLE','ACCESSORY','SET')),
  slot TEXT CHECK(slot IN ('HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK')),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','UNPUBLISHED')),
  asset_key TEXT UNIQUE CHECK(asset_key IS NULL OR (length(trim(asset_key)) BETWEEN 1 AND 1024 AND asset_key GLOB 'pinoria/item/uploads/*')),
  asset_mime_type TEXT CHECK(asset_mime_type IN ('image/png','image/webp')),
  asset_byte_size INTEGER CHECK(asset_byte_size BETWEEN 1 AND 10485760),
  asset_sha256 TEXT CHECK(asset_sha256 IS NULL OR (length(asset_sha256)=64 AND lower(asset_sha256)=asset_sha256)),
  position_x REAL NOT NULL CHECK(position_x>=-1 AND position_x<=1),
  position_y REAL NOT NULL CHECK(position_y>=-1 AND position_y<=1),
  scale REAL NOT NULL CHECK(scale>0 AND scale<=10),
  rotation_degrees REAL CHECK(rotation_degrees IS NULL OR (rotation_degrees>=-360 AND rotation_degrees<=360)),
  revision INTEGER NOT NULL CHECK(revision>0),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  unpublished_at TEXT,
  variant_of_item_id TEXT REFERENCES pinoria_items_s2(id) ON DELETE RESTRICT,
  starter_eligible INTEGER NOT NULL DEFAULT 0 CHECK(starter_eligible IN (0,1)),
  published_membership_revision INTEGER CHECK(published_membership_revision IS NULL OR published_membership_revision>0),
  CHECK((status='PUBLISHED' AND published_at IS NOT NULL AND unpublished_at IS NULL) OR (status IN ('DRAFT','UNPUBLISHED') AND published_at IS NULL)),
  CHECK(
    (item_type='SET' AND slot IS NULL AND asset_key IS NULL AND asset_mime_type IS NULL
      AND asset_byte_size IS NULL AND asset_sha256 IS NULL AND position_x=0
      AND position_y=0 AND scale=1 AND rotation_degrees IS NULL)
    OR
    (item_type IN ('WEARABLE','ACCESSORY') AND slot IS NOT NULL AND asset_key IS NOT NULL
      AND asset_mime_type IS NOT NULL AND asset_byte_size IS NOT NULL AND asset_sha256 IS NOT NULL
      AND starter_eligible=0 AND published_membership_revision IS NULL)
  ),
  CHECK(item_type!='SET' OR status!='PUBLISHED' OR published_membership_revision IS NOT NULL)
);

INSERT INTO pinoria_items_s2(
 id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,
 asset_sha256,position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,
 created_at,updated_at,published_at,unpublished_at,variant_of_item_id
) SELECT id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,
 asset_sha256,position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,
 created_at,updated_at,published_at,unpublished_at,variant_of_item_id
 FROM pinoria_s2_item_backup;
ALTER TABLE pinoria_items_s2 RENAME TO pinoria_items;
INSERT INTO pinoria_item_revisions SELECT * FROM pinoria_s2_revision_backup;
CREATE TRIGGER pinoria_item_revision_must_match_current
BEFORE INSERT ON pinoria_item_revisions
WHEN NEW.revision<>(SELECT revision FROM pinoria_items WHERE id=NEW.item_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_ITEM_STALE_REVISION'); END;

CREATE INDEX idx_pinoria_items_variant_of ON pinoria_items(variant_of_item_id);
CREATE TRIGGER pinoria_item_variant_guard_insert BEFORE INSERT ON pinoria_items
WHEN NEW.variant_of_item_id IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'PINORIA_ITEM_VARIANT_SELF') WHERE NEW.variant_of_item_id=NEW.id;
 SELECT RAISE(ABORT,'PINORIA_ITEM_VARIANT_CYCLE') WHERE EXISTS (
  WITH RECURSIVE ancestry(id) AS (
   SELECT NEW.variant_of_item_id UNION
   SELECT item.variant_of_item_id FROM pinoria_items item JOIN ancestry ON item.id=ancestry.id
    WHERE item.variant_of_item_id IS NOT NULL)
  SELECT 1 FROM ancestry WHERE id=NEW.id);
END;
CREATE TRIGGER pinoria_item_variant_guard_update BEFORE UPDATE OF variant_of_item_id ON pinoria_items
WHEN NEW.variant_of_item_id IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'PINORIA_ITEM_VARIANT_SELF') WHERE NEW.variant_of_item_id=NEW.id;
 SELECT RAISE(ABORT,'PINORIA_ITEM_VARIANT_CYCLE') WHERE EXISTS (
  WITH RECURSIVE ancestry(id) AS (
   SELECT NEW.variant_of_item_id UNION
   SELECT item.variant_of_item_id FROM pinoria_items item JOIN ancestry ON item.id=ancestry.id
    WHERE item.variant_of_item_id IS NOT NULL)
  SELECT 1 FROM ancestry WHERE id=NEW.id);
END;

-- Members are immutable per revision. Item revision ledger is the CAS authority.
-- Published SET points at a previous immutable member revision while edits stage a new revision.
CREATE TABLE pinoria_item_set_members(
 set_item_id TEXT NOT NULL REFERENCES pinoria_items(id) ON DELETE RESTRICT,
 set_revision INTEGER NOT NULL CHECK(set_revision>0),
 ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 8),
 member_item_id TEXT NOT NULL REFERENCES pinoria_items(id) ON DELETE RESTRICT,
 PRIMARY KEY(set_item_id,set_revision,ordinal),
 UNIQUE(set_item_id,set_revision,member_item_id),
 FOREIGN KEY(set_item_id,set_revision) REFERENCES pinoria_item_revisions(item_id,revision) ON DELETE RESTRICT,
 CHECK(set_item_id<>member_item_id)
);
CREATE INDEX idx_pinoria_item_set_members_member ON pinoria_item_set_members(member_item_id);
CREATE TRIGGER pinoria_item_set_members_validate BEFORE INSERT ON pinoria_item_set_members BEGIN
 SELECT RAISE(ABORT,'PINORIA_SET_MEMBERS_PUBLISHED_IMMUTABLE') WHERE EXISTS (
  SELECT 1 FROM pinoria_items s WHERE s.id=NEW.set_item_id AND s.item_type='SET'
    AND s.status='PUBLISHED' AND s.published_membership_revision=NEW.set_revision);
 SELECT RAISE(ABORT,'PINORIA_SET_OWNER_REQUIRED')
  WHERE NOT EXISTS(SELECT 1 FROM pinoria_items WHERE id=NEW.set_item_id AND item_type='SET');
 SELECT RAISE(ABORT,'PINORIA_SET_NESTED_MEMBER')
  WHERE NOT EXISTS(SELECT 1 FROM pinoria_items WHERE id=NEW.member_item_id AND item_type IN ('WEARABLE','ACCESSORY'));
 SELECT RAISE(ABORT,'PINORIA_SET_DUPLICATE_SLOT') WHERE EXISTS(
  SELECT 1 FROM pinoria_item_set_members prior
   JOIN pinoria_items p ON p.id=prior.member_item_id
   JOIN pinoria_items incoming ON incoming.id=NEW.member_item_id
   WHERE prior.set_item_id=NEW.set_item_id AND prior.set_revision=NEW.set_revision
     AND p.slot=incoming.slot
 );
END;
CREATE TRIGGER pinoria_item_set_members_no_update BEFORE UPDATE ON pinoria_item_set_members
BEGIN SELECT RAISE(ABORT,'PINORIA_SET_MEMBERS_IMMUTABLE'); END;
CREATE TRIGGER pinoria_item_set_members_no_delete BEFORE DELETE ON pinoria_item_set_members
BEGIN SELECT RAISE(ABORT,'PINORIA_SET_MEMBERS_IMMUTABLE'); END;

-- First creation is always Draft: no Published SET can bypass member revision validation.
CREATE TRIGGER pinoria_item_set_publish_insert_guard BEFORE INSERT ON pinoria_items
WHEN NEW.item_type='SET' AND NEW.status='PUBLISHED'
BEGIN SELECT RAISE(ABORT,'PINORIA_SET_MUST_START_DRAFT'); END;
-- Publish is a protected transition: neither missing members nor placeholders are valid.
CREATE TRIGGER pinoria_item_set_publish_guard BEFORE UPDATE OF status,published_membership_revision,starter_eligible ON pinoria_items
WHEN NEW.item_type='SET' AND NEW.status='PUBLISHED' BEGIN
 SELECT RAISE(ABORT,'PINORIA_SET_MEMBERS_REQUIRED') WHERE NOT EXISTS (
  SELECT 1 FROM pinoria_item_set_members m
   WHERE m.set_item_id=NEW.id AND m.set_revision=NEW.published_membership_revision);
 SELECT RAISE(ABORT,'PINORIA_SET_MEMBER_UNPUBLISHED') WHERE EXISTS (
  SELECT 1 FROM pinoria_item_set_members m JOIN pinoria_items item ON item.id=m.member_item_id
   WHERE m.set_item_id=NEW.id AND m.set_revision=NEW.published_membership_revision
     AND (item.status!='PUBLISHED' OR item.asset_key IS NULL OR item.slot IS NULL));
 SELECT RAISE(ABORT,'PINORIA_SET_STARTER_REQUIRED') WHERE NEW.starter_eligible=1
  AND (SELECT COUNT(DISTINCT item.slot) FROM pinoria_item_set_members m
    JOIN pinoria_items item ON item.id=m.member_item_id
    WHERE m.set_item_id=NEW.id AND m.set_revision=NEW.published_membership_revision
      AND item.slot IN ('HAIR','FACE','OUTFIT'))<>3;
END;
-- Immutable published compositions cannot silently change when a source Item is republished.
CREATE TRIGGER pinoria_item_set_published_member_guard BEFORE UPDATE ON pinoria_items
WHEN NEW.item_key IS NOT OLD.item_key OR NEW.display_name IS NOT OLD.display_name
 OR NEW.item_type IS NOT OLD.item_type OR NEW.status IS NOT OLD.status
 OR NEW.slot IS NOT OLD.slot OR NEW.asset_key IS NOT OLD.asset_key
 OR NEW.asset_mime_type IS NOT OLD.asset_mime_type
 OR NEW.asset_byte_size IS NOT OLD.asset_byte_size OR NEW.asset_sha256 IS NOT OLD.asset_sha256
 OR NEW.position_x IS NOT OLD.position_x OR NEW.position_y IS NOT OLD.position_y
 OR NEW.scale IS NOT OLD.scale OR NEW.rotation_degrees IS NOT OLD.rotation_degrees
 OR NEW.variant_of_item_id IS NOT OLD.variant_of_item_id BEGIN
 SELECT RAISE(ABORT,'PINORIA_SET_MEMBER_REFERENCED_PUBLISHED') WHERE EXISTS (
  SELECT 1 FROM pinoria_item_set_members m JOIN pinoria_items s ON s.id=m.set_item_id
   WHERE m.member_item_id=OLD.id AND s.item_type='SET' AND s.status='PUBLISHED'
    AND s.published_membership_revision=m.set_revision);
END;

-- Fail closed if an unanticipated external FK or old revision relationship was lost.
CREATE TABLE pinoria_s2_fk_assert(n INTEGER NOT NULL CHECK(n=0));
INSERT INTO pinoria_s2_fk_assert SELECT count(*) FROM pragma_foreign_key_check;
DROP TABLE pinoria_s2_fk_assert;
DROP TABLE pinoria_s2_revision_backup;
DROP TABLE pinoria_s2_item_backup;
