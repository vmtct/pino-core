-- PAP-666: canonical versioned shop offers and immutable PLS purchase receipts.
-- The application must atomically insert the debit and canonical Ward ownership/loadout mutation.
CREATE TABLE pinoria_shop_offers (
  id TEXT PRIMARY KEY,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  price_pls INTEGER NOT NULL CHECK(price_pls > 0 AND price_pls <= 1000000),
  version INTEGER NOT NULL CHECK(version >= 1),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','RETIRED')),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  UNIQUE(variant_id,version)
);
CREATE UNIQUE INDEX idx_pinoria_shop_one_active_variant ON pinoria_shop_offers(variant_id) WHERE status='ACTIVE';

CREATE TABLE pinoria_shop_purchases (
  id TEXT PRIMARY KEY,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  offer_id TEXT NOT NULL REFERENCES pinoria_shop_offers(id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  price_pls INTEGER NOT NULL CHECK(price_pls > 0 AND price_pls <= 1000000),
  request_key_hash TEXT NOT NULL UNIQUE CHECK(length(request_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  purchased_at TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  UNIQUE(student_profile_id,variant_id)
);
CREATE INDEX idx_pinoria_shop_purchases_student ON pinoria_shop_purchases(student_profile_id,purchased_at);

CREATE TRIGGER pinoria_shop_purchase_validity BEFORE INSERT ON pinoria_shop_purchases
WHEN NOT EXISTS (
  SELECT 1 FROM pinoria_shop_offers o
  WHERE o.id=NEW.offer_id AND o.variant_id=NEW.variant_id
    AND o.price_pls=NEW.price_pls AND o.status='ACTIVE'
) OR NOT EXISTS (
  SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_INVALID_OFFER'); END;

-- Fail closed if a previously offered variant or its wearable is no longer active.
CREATE TRIGGER pinoria_shop_purchase_catalog_guard BEFORE INSERT ON pinoria_shop_purchases
WHEN NOT EXISTS (
  SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id
  WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_CATALOG_UNAVAILABLE'); END;
-- SQLite serializes writes; the guard is checked inside the same transaction as each debit.
CREATE TRIGGER pinoria_shop_purchase_balance BEFORE INSERT ON pinoria_shop_purchases
WHEN NEW.price_pls > (
  COALESCE((SELECT SUM(CAST(json_extract(result_json,'$.amount') AS INTEGER))
    FROM command_receipts WHERE command_scope='pinoria.pls.toppi_practice.v1'
      AND subject_id=NEW.student_profile_id),0)
  - COALESCE((SELECT SUM(price_pls) FROM pinoria_shop_purchases
      WHERE student_profile_id=NEW.student_profile_id),0)
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_INSUFFICIENT_PLS'); END;

-- Offers and receipts are append-only audit facts. Retirement is the sole offer mutation.
CREATE TRIGGER pinoria_shop_offer_no_delete BEFORE DELETE ON pinoria_shop_offers
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_OFFER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_shop_offer_no_reprice BEFORE UPDATE ON pinoria_shop_offers
WHEN NEW.id<>OLD.id OR NEW.variant_id<>OLD.variant_id OR NEW.price_pls<>OLD.price_pls
 OR NEW.version<>OLD.version OR NEW.created_at<>OLD.created_at
 OR NEW.created_by_user_id<>OLD.created_by_user_id OR NEW.status<>'RETIRED' OR OLD.status<>'ACTIVE'
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_OFFER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_shop_purchase_no_update BEFORE UPDATE ON pinoria_shop_purchases
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_shop_purchase_no_delete BEFORE DELETE ON pinoria_shop_purchases
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_RECEIPT_IMMUTABLE'); END;
-- Reject payment unless the learner is present and the target is not already owned or revoked.
CREATE TRIGGER pinoria_shop_purchase_ownership_guard BEFORE INSERT ON pinoria_shop_purchases
WHEN NOT EXISTS (
  SELECT 1 FROM student_visits v WHERE v.student_profile_id=NEW.student_profile_id
    AND v.checked_out_at IS NULL
) OR EXISTS (
  SELECT 1 FROM pinoria_student_wearable_variants o
    WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.variant_id
) OR EXISTS (
  SELECT 1 FROM pinoria_manual_wearable_variant_grants g
    WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.variant_id
) OR EXISTS (
  SELECT 1 FROM pinoria_wearable_variant_revocations r
    WHERE r.student_profile_id=NEW.student_profile_id AND r.variant_id=NEW.variant_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_OWNERSHIP_OR_VISIT_INVALID'); END;
-- Shop equip CAS is mandatory: a zero-row Ward update must ABORT the entire D1 batch.
CREATE TABLE pinoria_shop_equip_guards (
  purchase_id TEXT PRIMARY KEY REFERENCES pinoria_shop_purchases(id) ON DELETE RESTRICT,
  character_id TEXT NOT NULL REFERENCES pinoria_characters(id) ON DELETE RESTRICT,
  expected_loadout_version INTEGER NOT NULL CHECK(expected_loadout_version > 0),
  command_key_hash TEXT NOT NULL
);
CREATE TRIGGER pinoria_shop_equip_cas_guard BEFORE INSERT ON pinoria_shop_equip_guards
WHEN NOT EXISTS (SELECT 1 FROM pinoria_character_loadouts l WHERE l.character_id=NEW.character_id
  AND l.version=NEW.expected_loadout_version AND l.last_command_key_hash=NEW.command_key_hash)
BEGIN SELECT RAISE(ABORT,'PINORIA_SHOP_EQUIP_STALE'); END;
