-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_wish_bearers (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  bearer_key TEXT NOT NULL UNIQUE CHECK(length(trim(bearer_key)) BETWEEN 1 AND 80 AND bearer_key=lower(bearer_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 120),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 180),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE TABLE pinoria_wearable_sets (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  set_key TEXT NOT NULL UNIQUE CHECK(length(trim(set_key)) BETWEEN 1 AND 100 AND set_key=lower(set_key)),
  bearer_id TEXT NOT NULL REFERENCES pinoria_wish_bearers(id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE TABLE pinoria_wearable_items (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  wearable_key TEXT NOT NULL UNIQUE CHECK(length(trim(wearable_key)) BETWEEN 1 AND 120 AND wearable_key=lower(wearable_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  slot TEXT NOT NULL CHECK(slot IN ('HEADWEAR','WINGS','OUTFIT')),
  rarity TEXT NOT NULL CHECK(rarity IN ('COMMON','RARE','MYTHIC')),
  set_id TEXT REFERENCES pinoria_wearable_sets(id) ON DELETE RESTRICT,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE INDEX idx_pinoria_wearable_items_set ON pinoria_wearable_items(set_id,slot);

CREATE TABLE pinoria_wearable_variants (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  wearable_id TEXT NOT NULL REFERENCES pinoria_wearable_items(id) ON DELETE RESTRICT,
  variant_key TEXT NOT NULL CHECK(length(trim(variant_key)) BETWEEN 1 AND 100 AND variant_key=lower(variant_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(wearable_id,variant_key)
);

CREATE TABLE pinoria_wish_banners (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  banner_key TEXT NOT NULL UNIQUE CHECK(length(trim(banner_key)) BETWEEN 1 AND 120 AND banner_key=lower(banner_key)),
  family_key TEXT NOT NULL CHECK(length(trim(family_key)) BETWEEN 1 AND 80),
  bearer_id TEXT NOT NULL REFERENCES pinoria_wish_bearers(id) ON DELETE RESTRICT,
  signature_set_id TEXT NOT NULL REFERENCES pinoria_wearable_sets(id) ON DELETE RESTRICT,
  rules_version TEXT NOT NULL CHECK(length(trim(rules_version)) BETWEEN 1 AND 80),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','SCHEDULED','ACTIVE','RETIRED')),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL CHECK(ends_at>starts_at),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE INDEX idx_pinoria_wish_banners_active ON pinoria_wish_banners(family_key,status,starts_at,ends_at);
CREATE TRIGGER pinoria_wish_banner_signature_guard BEFORE INSERT ON pinoria_wish_banners
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_sets s WHERE s.id=NEW.signature_set_id AND s.bearer_id=NEW.bearer_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_SIGNATURE_BEARER_MISMATCH'); END;

CREATE TABLE pinoria_wish_banner_pool_entries (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  banner_id TEXT NOT NULL REFERENCES pinoria_wish_banners(id) ON DELETE RESTRICT,
  wearable_id TEXT NOT NULL REFERENCES pinoria_wearable_items(id) ON DELETE RESTRICT,
  pool_kind TEXT NOT NULL CHECK(pool_kind IN ('OFF_BANNER','RARE_POOL','COMMON_POOL')),
  weight REAL NOT NULL DEFAULT 1 CHECK(weight>0),
  UNIQUE(banner_id,wearable_id)
);

CREATE TRIGGER pinoria_wish_pool_rarity_guard BEFORE INSERT ON pinoria_wish_banner_pool_entries
WHEN EXISTS(
  SELECT 1 FROM pinoria_wearable_items w WHERE w.id=NEW.wearable_id AND NOT (
    (NEW.pool_kind='OFF_BANNER' AND w.rarity='MYTHIC') OR
    (NEW.pool_kind='RARE_POOL' AND w.rarity='RARE') OR
    (NEW.pool_kind='COMMON_POOL' AND w.rarity='COMMON')
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_POOL_RARITY_MISMATCH'); END;

CREATE TABLE pinoria_bearer_resonance_unlocks (
  bearer_id TEXT NOT NULL REFERENCES pinoria_wish_bearers(id) ON DELETE RESTRICT,
  resonance_level INTEGER NOT NULL CHECK(resonance_level BETWEEN 0 AND 6),
  entitlement_key TEXT NOT NULL CHECK(length(trim(entitlement_key)) BETWEEN 1 AND 120),
  PRIMARY KEY(bearer_id,resonance_level,entitlement_key)
);

CREATE TABLE pinoria_resource_wallets (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  resource_type TEXT NOT NULL CHECK(resource_type IN ('ENERGY_SEED','ECHO_COMMON','ECHO_RARE','ECHO_MYTHIC')),
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(student_profile_id,resource_type)
);

CREATE TABLE pinoria_resource_ledger (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  resource_type TEXT NOT NULL CHECK(resource_type IN ('ENERGY_SEED','ECHO_COMMON','ECHO_RARE','ECHO_MYTHIC')),
  delta INTEGER NOT NULL CHECK(delta<>0),
  reason TEXT NOT NULL CHECK(reason IN ('ATTENDANCE','WEEKLY_MISSION','ARC_COMPLETION','DISCOVERY','EVENT','ADMIN_COMPENSATION','WISH_DRAW','WISH_DUPLICATE')),
  reference_type TEXT NOT NULL CHECK(length(trim(reference_type)) BETWEEN 1 AND 80),
  reference_id TEXT NOT NULL CHECK(length(trim(reference_id)) BETWEEN 1 AND 120),
  balance_after INTEGER NOT NULL CHECK(balance_after>=0),
  created_at TEXT NOT NULL,
  UNIQUE(student_profile_id,resource_type,reason,reference_type,reference_id),
  CHECK((resource_type='ENERGY_SEED' AND ((reason='WISH_DRAW' AND delta<0) OR (reason IN ('ATTENDANCE','WEEKLY_MISSION','ARC_COMPLETION','DISCOVERY','EVENT','ADMIN_COMPENSATION') AND delta>0))) OR (resource_type IN ('ECHO_COMMON','ECHO_RARE','ECHO_MYTHIC') AND reason='WISH_DUPLICATE' AND delta>0))
);
CREATE INDEX idx_pinoria_resource_ledger_student ON pinoria_resource_ledger(student_profile_id,created_at,id);
CREATE TRIGGER pinoria_resource_ledger_update_guard BEFORE UPDATE ON pinoria_resource_ledger
BEGIN SELECT RAISE(ABORT,'PINORIA_RESOURCE_LEDGER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_resource_ledger_delete_guard BEFORE DELETE ON pinoria_resource_ledger
BEGIN SELECT RAISE(ABORT,'PINORIA_RESOURCE_LEDGER_IMMUTABLE'); END;

CREATE TABLE pinoria_wish_pity (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  family_key TEXT NOT NULL CHECK(length(trim(family_key)) BETWEEN 1 AND 80),
  mythic_since_last_hit INTEGER NOT NULL DEFAULT 0 CHECK(mythic_since_last_hit>=0),
  rare_since_last_hit INTEGER NOT NULL DEFAULT 0 CHECK(rare_since_last_hit>=0),
  featured_guarantee INTEGER NOT NULL DEFAULT 0 CHECK(featured_guarantee IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(student_profile_id,family_key)
);

CREATE TABLE pinoria_bearer_resonance (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  bearer_id TEXT NOT NULL REFERENCES pinoria_wish_bearers(id) ON DELETE RESTRICT,
  resonance_level INTEGER NOT NULL DEFAULT -1 CHECK(resonance_level BETWEEN -1 AND 6),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(student_profile_id,bearer_id)
);

CREATE TABLE pinoria_wardrobe_state (
  student_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE pinoria_wish_draws (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  banner_id TEXT NOT NULL REFERENCES pinoria_wish_banners(id) ON DELETE RESTRICT,
  pull_count INTEGER NOT NULL CHECK(pull_count IN (1,5)),
  seed_spent INTEGER NOT NULL CHECK(seed_spent=pull_count),
  rules_version TEXT NOT NULL CHECK(length(trim(rules_version)) BETWEEN 1 AND 80),
  wallet_version_before INTEGER NOT NULL CHECK(wallet_version_before>0),
  pity_version_before INTEGER NOT NULL CHECK(pity_version_before>=0),
  resonance_version_before INTEGER NOT NULL CHECK(resonance_version_before>=0),
  wardrobe_version_before INTEGER NOT NULL CHECK(wardrobe_version_before>=0),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  created_at TEXT NOT NULL
);

CREATE TRIGGER pinoria_wish_draw_banner_guard BEFORE INSERT ON pinoria_wish_draws
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_wish_banners b WHERE b.id=NEW.banner_id
    AND b.status='ACTIVE' AND b.starts_at<=NEW.created_at AND NEW.created_at<b.ends_at
    AND b.rules_version=NEW.rules_version
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_wish_draw_wallet_guard BEFORE INSERT ON pinoria_wish_draws
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_resource_wallets w WHERE w.student_profile_id=NEW.student_profile_id
    AND w.resource_type='ENERGY_SEED' AND w.version=NEW.wallet_version_before AND w.balance>=NEW.seed_spent
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_WALLET_CONFLICT'); END;
CREATE TRIGGER pinoria_wish_draw_pity_guard BEFORE INSERT ON pinoria_wish_draws
WHEN EXISTS(SELECT 1 FROM pinoria_wish_banners b WHERE b.id=NEW.banner_id) AND NOT (
  (NEW.pity_version_before=0 AND NOT EXISTS(
    SELECT 1 FROM pinoria_wish_pity p JOIN pinoria_wish_banners b ON b.id=NEW.banner_id
    WHERE p.student_profile_id=NEW.student_profile_id AND p.family_key=b.family_key
  )) OR EXISTS(
    SELECT 1 FROM pinoria_wish_pity p JOIN pinoria_wish_banners b ON b.id=NEW.banner_id
    WHERE p.student_profile_id=NEW.student_profile_id AND p.family_key=b.family_key AND p.version=NEW.pity_version_before
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_PITY_CONFLICT'); END;

CREATE TRIGGER pinoria_wish_draw_resonance_guard BEFORE INSERT ON pinoria_wish_draws
WHEN EXISTS(SELECT 1 FROM pinoria_wish_banners b WHERE b.id=NEW.banner_id) AND NOT (
  (NEW.resonance_version_before=0 AND NOT EXISTS(
    SELECT 1 FROM pinoria_bearer_resonance r JOIN pinoria_wish_banners b ON b.id=NEW.banner_id
    WHERE r.student_profile_id=NEW.student_profile_id AND r.bearer_id=b.bearer_id
  )) OR EXISTS(
    SELECT 1 FROM pinoria_bearer_resonance r JOIN pinoria_wish_banners b ON b.id=NEW.banner_id
    WHERE r.student_profile_id=NEW.student_profile_id AND r.bearer_id=b.bearer_id AND r.version=NEW.resonance_version_before
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RESONANCE_CONFLICT'); END;
CREATE TRIGGER pinoria_wish_draw_wardrobe_guard BEFORE INSERT ON pinoria_wish_draws
WHEN NOT (
  (NEW.wardrobe_version_before=0 AND NOT EXISTS(
    SELECT 1 FROM pinoria_wardrobe_state s WHERE s.student_profile_id=NEW.student_profile_id
  )) OR EXISTS(
    SELECT 1 FROM pinoria_wardrobe_state s WHERE s.student_profile_id=NEW.student_profile_id
      AND s.version=NEW.wardrobe_version_before
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_WARDROBE_CONFLICT'); END;
CREATE TRIGGER pinoria_wish_draw_update_guard BEFORE UPDATE ON pinoria_wish_draws
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_DRAW_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_draw_delete_guard BEFORE DELETE ON pinoria_wish_draws
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_DRAW_IMMUTABLE'); END;

CREATE TABLE pinoria_student_wearables (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  wearable_id TEXT NOT NULL REFERENCES pinoria_wearable_items(id) ON DELETE RESTRICT,
  source_draw_id TEXT NOT NULL REFERENCES pinoria_wish_draws(id) ON DELETE RESTRICT,
  acquired_at TEXT NOT NULL,
  PRIMARY KEY(student_profile_id,wearable_id)
);
CREATE TABLE pinoria_student_wearable_variants (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  source_draw_id TEXT NOT NULL REFERENCES pinoria_wish_draws(id) ON DELETE RESTRICT,
  acquired_at TEXT NOT NULL,
  PRIMARY KEY(student_profile_id,variant_id)
);
CREATE TABLE pinoria_student_bearer_entitlements (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  bearer_id TEXT NOT NULL REFERENCES pinoria_wish_bearers(id) ON DELETE RESTRICT,
  entitlement_key TEXT NOT NULL CHECK(length(trim(entitlement_key)) BETWEEN 1 AND 120),
  source_draw_id TEXT NOT NULL REFERENCES pinoria_wish_draws(id) ON DELETE RESTRICT,
  unlocked_at TEXT NOT NULL,
  PRIMARY KEY(student_profile_id,bearer_id,entitlement_key)
);

CREATE TABLE pinoria_wish_pull_results (
  draw_id TEXT NOT NULL REFERENCES pinoria_wish_draws(id) ON DELETE RESTRICT,
  pull_index INTEGER NOT NULL CHECK(pull_index BETWEEN 1 AND 5),
  rarity TEXT NOT NULL CHECK(rarity IN ('COMMON','RARE','MYTHIC')),
  source TEXT NOT NULL CHECK(source IN ('FEATURED','OFF_BANNER','RARE_POOL','COMMON_POOL')),
  featured INTEGER NOT NULL CHECK(featured IN (0,1)),
  perfect_memory INTEGER NOT NULL CHECK(perfect_memory IN (0,1)),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  audit_json TEXT NOT NULL CHECK(json_valid(audit_json)),
  PRIMARY KEY(draw_id,pull_index)
);

CREATE TRIGGER pinoria_wish_pull_update_guard BEFORE UPDATE ON pinoria_wish_pull_results
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_PULL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_pull_delete_guard BEFORE DELETE ON pinoria_wish_pull_results
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_PULL_IMMUTABLE'); END;

CREATE TABLE pinoria_wish_outbox_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  draw_id TEXT NOT NULL REFERENCES pinoria_wish_draws(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type='WISH_REVEAL_READY'),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX idx_pinoria_wish_outbox_pending ON pinoria_wish_outbox_events(published_at,sequence);
CREATE TRIGGER pinoria_wish_outbox_guard BEFORE UPDATE ON pinoria_wish_outbox_events
WHEN NOT (
  NEW.sequence=OLD.sequence AND NEW.id=OLD.id AND NEW.draw_id=OLD.draw_id
  AND NEW.event_type=OLD.event_type AND NEW.payload_json=OLD.payload_json
  AND NEW.created_at=OLD.created_at AND OLD.published_at IS NULL AND NEW.published_at IS NOT NULL
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_OUTBOX_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_outbox_delete_guard BEFORE DELETE ON pinoria_wish_outbox_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_OUTBOX_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_banner_active_guard BEFORE UPDATE ON pinoria_wish_banners
WHEN OLD.status='ACTIVE' AND NOT (
  NEW.status='RETIRED' AND NEW.id=OLD.id AND NEW.banner_key=OLD.banner_key
  AND NEW.family_key=OLD.family_key AND NEW.bearer_id=OLD.bearer_id
  AND NEW.signature_set_id=OLD.signature_set_id AND NEW.rules_version=OLD.rules_version
  AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_ACTIVE_BANNER_IMMUTABLE'); END;
