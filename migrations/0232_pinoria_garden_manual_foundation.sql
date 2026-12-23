-- PAP-2904 / PAP-8: additive, dormant Sky Garden manual-first foundation.
-- No data seed, route, permission or runtime activation. Do not overload wardrobe.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_garden_templates (
  world_id TEXT PRIMARY KEY REFERENCES pinoria_worlds(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL CHECK(revision > 0),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','ACTIVE','RETIRED')),
  layout_key TEXT NOT NULL CHECK(length(trim(layout_key)) BETWEEN 1 AND 120),
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  changed_by TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL
);

CREATE TABLE pinoria_garden_items (
  id TEXT PRIMARY KEY CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  item_key TEXT NOT NULL UNIQUE CHECK(length(trim(item_key)) BETWEEN 1 AND 120),
  kind TEXT NOT NULL CHECK(kind IN ('SEED','CROP','MATERIAL','POT','EXPERT','DECOR')),
  stack_policy TEXT NOT NULL CHECK(stack_policy IN ('QUANTITY','UNIQUE')),
  CHECK((kind IN ('SEED','CROP','MATERIAL','POT') AND stack_policy='QUANTITY') OR
        (kind='EXPERT' AND stack_policy='UNIQUE') OR kind='DECOR')
);
CREATE TABLE pinoria_garden_item_revisions (
  item_id TEXT NOT NULL REFERENCES pinoria_garden_items(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL CHECK(revision>0),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 160),
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  published_by TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  published_at TEXT NOT NULL,
  PRIMARY KEY(item_id,revision)
);
CREATE TRIGGER pinoria_garden_item_revision_immutable_update BEFORE UPDATE ON pinoria_garden_item_revisions
BEGIN SELECT RAISE(ABORT,'GARDEN_CATALOG_REVISION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_garden_item_revision_immutable_delete BEFORE DELETE ON pinoria_garden_item_revisions
BEGIN SELECT RAISE(ABORT,'GARDEN_CATALOG_REVISION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_garden_item_identity_immutable BEFORE UPDATE ON pinoria_garden_items
BEGIN SELECT RAISE(ABORT,'GARDEN_ITEM_IDENTITY_IMMUTABLE'); END;
CREATE TABLE pinoria_garden_item_heads (
  item_id TEXT PRIMARY KEY REFERENCES pinoria_garden_items(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  FOREIGN KEY(item_id,revision) REFERENCES pinoria_garden_item_revisions(item_id,revision) ON DELETE RESTRICT
);

CREATE TABLE pinoria_garden_instances (
  world_instance_id TEXT PRIMARY KEY REFERENCES pinoria_world_instances(id) ON DELETE RESTRICT,
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE pinoria_garden_capacity (
  world_instance_id TEXT NOT NULL REFERENCES pinoria_garden_instances(world_instance_id) ON DELETE RESTRICT,
  lane INTEGER NOT NULL CHECK(typeof(lane)='integer' AND lane BETWEEN 1 AND 4),
  slot INTEGER NOT NULL CHECK(typeof(slot)='integer' AND slot BETWEEN 0 AND 5),
  granted_at TEXT NOT NULL,
  PRIMARY KEY(world_instance_id,lane,slot)
);
CREATE TRIGGER pinoria_garden_capacity_parent BEFORE INSERT ON pinoria_garden_capacity
WHEN NEW.slot>0 AND NOT EXISTS (
 SELECT 1 FROM pinoria_garden_capacity WHERE world_instance_id=NEW.world_instance_id AND lane=NEW.lane AND slot=0
)
BEGIN SELECT RAISE(ABORT,'GARDEN_LANE_LOCKED'); END;
CREATE TRIGGER pinoria_garden_capacity_no_delete BEFORE DELETE ON pinoria_garden_capacity
BEGIN SELECT RAISE(ABORT,'GARDEN_CAPACITY_IMMUTABLE'); END;
CREATE TRIGGER pinoria_garden_capacity_no_update BEFORE UPDATE ON pinoria_garden_capacity
BEGIN SELECT RAISE(ABORT,'GARDEN_CAPACITY_IMMUTABLE'); END;

CREATE TABLE pinoria_garden_inventory (
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  item_id TEXT NOT NULL REFERENCES pinoria_garden_items(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(typeof(quantity)='integer' AND quantity BETWEEN 0 AND 2147483647),
  version INTEGER NOT NULL CHECK(version>0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(self_id,item_id)
);
CREATE TRIGGER pinoria_garden_inventory_unique_insert BEFORE INSERT ON pinoria_garden_inventory
WHEN NEW.quantity>1 AND EXISTS(SELECT 1 FROM pinoria_garden_items WHERE id=NEW.item_id AND stack_policy='UNIQUE')
BEGIN SELECT RAISE(ABORT,'GARDEN_UNIQUE_ENTITLEMENT'); END;
CREATE TRIGGER pinoria_garden_inventory_unique_update BEFORE UPDATE ON pinoria_garden_inventory
WHEN NEW.quantity>1 AND EXISTS(SELECT 1 FROM pinoria_garden_items WHERE id=NEW.item_id AND stack_policy='UNIQUE')
BEGIN SELECT RAISE(ABORT,'GARDEN_UNIQUE_ENTITLEMENT'); END;

-- The receipt is both the immutable manual operation and the grant provenance.
-- Only the unmounted command service may insert it after canonical permission/scope proof.
CREATE TABLE pinoria_garden_commands (
  id TEXT PRIMARY KEY CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  world_instance_id TEXT NOT NULL REFERENCES pinoria_world_instances(id) ON DELETE RESTRICT,
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK(kind IN ('INIT','GRANT','UNLOCK')),
  expected_version INTEGER NOT NULL CHECK(typeof(expected_version)='integer' AND expected_version>=0),
  world_version INTEGER NOT NULL CHECK(world_version>0),
  item_id TEXT,
  item_revision INTEGER,
  quantity INTEGER,
  lane INTEGER,
  slot INTEGER,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  key_hash TEXT NOT NULL CHECK(length(key_hash)=64 AND lower(key_hash)=key_hash),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND lower(fingerprint)=fingerprint),
  occurred_at TEXT NOT NULL,
  UNIQUE(self_id,key_hash),
  FOREIGN KEY(item_id,item_revision) REFERENCES pinoria_garden_item_revisions(item_id,revision) ON DELETE RESTRICT,
  CHECK(
    (kind='INIT' AND expected_version=0 AND item_id IS NULL AND item_revision IS NULL AND quantity IS NULL AND lane IS NULL AND slot IS NULL)
    OR (kind='GRANT' AND expected_version>0 AND item_id IS NOT NULL AND item_revision IS NOT NULL AND quantity IS NOT NULL AND typeof(quantity)='integer' AND quantity BETWEEN 1 AND 1000 AND lane IS NULL AND slot IS NULL)
    OR (kind='UNLOCK' AND expected_version>0 AND item_id IS NULL AND item_revision IS NULL AND quantity IS NULL AND lane IS NOT NULL AND slot IS NOT NULL AND typeof(lane)='integer' AND typeof(slot)='integer' AND lane BETWEEN 1 AND 4 AND slot BETWEEN 0 AND 5)
  )
);
CREATE TRIGGER pinoria_garden_command_validate BEFORE INSERT ON pinoria_garden_commands
BEGIN
 SELECT RAISE(ABORT,'GARDEN_SCOPE_OR_WORLD_STALE') WHERE NOT EXISTS (
   SELECT 1 FROM pinoria_world_instances wi
   JOIN pinoria_garden_templates gt ON gt.world_id=wi.world_id AND gt.status='ACTIVE'
   JOIN student_profile_identity_view sp ON sp.id=wi.student_profile_id AND sp.status='ACTIVE'
   JOIN pinoria_selfs ps ON ps.person_id=sp.person_id AND ps.id=NEW.self_id AND ps.status='ACTIVE'
   JOIN student_center_affiliations a ON a.student_profile_id=sp.id AND a.center_id=NEW.center_id
   JOIN centers c ON c.id=a.center_id AND c.status='active'
   WHERE wi.id=NEW.world_instance_id AND wi.status='LIVE' AND wi.version=NEW.world_version
 );
 SELECT RAISE(ABORT,'GARDEN_ALREADY_INITIALIZED') WHERE NEW.kind='INIT' AND EXISTS(SELECT 1 FROM pinoria_garden_instances WHERE world_instance_id=NEW.world_instance_id)
  ;
 SELECT RAISE(ABORT,'GARDEN_STALE') WHERE NEW.kind<>'INIT' AND NOT EXISTS (
   SELECT 1 FROM pinoria_garden_instances WHERE world_instance_id=NEW.world_instance_id AND self_id=NEW.self_id AND version=NEW.expected_version
 );
 SELECT RAISE(ABORT,'GARDEN_ITEM_NOT_ACTIVE') WHERE NEW.kind='GRANT' AND NOT EXISTS (
   SELECT 1 FROM pinoria_garden_item_heads WHERE item_id=NEW.item_id AND revision=NEW.item_revision AND enabled=1
 );
END;
CREATE TABLE pinoria_garden_expert_credits (
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id),
 item_id TEXT NOT NULL REFERENCES pinoria_garden_items(id),
 duplicate_credits INTEGER NOT NULL CHECK(typeof(duplicate_credits)='integer' AND duplicate_credits BETWEEN 0 AND 2147483647),
 PRIMARY KEY(self_id,item_id)
);
CREATE TRIGGER pinoria_garden_command_apply AFTER INSERT ON pinoria_garden_commands
BEGIN
 INSERT INTO pinoria_garden_instances(world_instance_id,self_id,version,created_at,updated_at)
 SELECT NEW.world_instance_id,NEW.self_id,1,NEW.occurred_at,NEW.occurred_at WHERE NEW.kind='INIT';
 INSERT INTO pinoria_garden_inventory(self_id,item_id,quantity,version,updated_at)
 SELECT NEW.self_id,NEW.item_id,CASE WHEN kind='EXPERT' THEN 1 ELSE NEW.quantity END,1,NEW.occurred_at
 FROM pinoria_garden_items WHERE id=NEW.item_id AND NEW.kind='GRANT'
 ON CONFLICT(self_id,item_id) DO UPDATE SET quantity=CASE WHEN EXISTS(SELECT 1 FROM pinoria_garden_items WHERE id=NEW.item_id AND kind='EXPERT') THEN 1 ELSE quantity+excluded.quantity END,version=version+1,updated_at=excluded.updated_at;
 INSERT INTO pinoria_garden_expert_credits(self_id,item_id,duplicate_credits)
 SELECT NEW.self_id,NEW.item_id,NEW.quantity-1 FROM pinoria_garden_items WHERE id=NEW.item_id AND kind='EXPERT' AND NEW.kind='GRANT'
 ON CONFLICT(self_id,item_id) DO UPDATE SET duplicate_credits=duplicate_credits+NEW.quantity;
 INSERT INTO pinoria_garden_capacity(world_instance_id,lane,slot,granted_at)
 SELECT NEW.world_instance_id,NEW.lane,NEW.slot,NEW.occurred_at WHERE NEW.kind='UNLOCK'
 ON CONFLICT(world_instance_id,lane,slot) DO NOTHING;
 UPDATE pinoria_garden_instances SET version=version+1,updated_at=NEW.occurred_at
 WHERE world_instance_id=NEW.world_instance_id AND NEW.kind<>'INIT';
END;
CREATE TRIGGER pinoria_garden_command_no_update BEFORE UPDATE ON pinoria_garden_commands
BEGIN SELECT RAISE(ABORT,'GARDEN_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_garden_command_no_delete BEFORE DELETE ON pinoria_garden_commands
BEGIN SELECT RAISE(ABORT,'GARDEN_RECEIPT_IMMUTABLE'); END;
