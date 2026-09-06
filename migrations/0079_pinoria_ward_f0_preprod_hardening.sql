-- PNR-WARD/F0 hardening: restore catalog/loadout integrity and close default-variant gaps.
-- Merge Tower must restack the currently-open WARD F2/F3 migration numbers after this lands.

UPDATE pinoria_wearable_items
SET default_variant_id=(
  SELECT v.id FROM pinoria_wearable_variants v
  WHERE v.wearable_id=pinoria_wearable_items.id AND v.status='ACTIVE'
  ORDER BY v.variant_key,v.id LIMIT 1
)
WHERE status='ACTIVE' AND default_variant_id IS NULL
  AND EXISTS(SELECT 1 FROM pinoria_wearable_variants v WHERE v.wearable_id=pinoria_wearable_items.id AND v.status='ACTIVE');

CREATE TABLE pinoria_ward_f0_migration_guard (
  invalid_count INTEGER NOT NULL CHECK(invalid_count=0)
);
INSERT INTO pinoria_ward_f0_migration_guard(invalid_count)
SELECT COUNT(*) FROM pinoria_wearable_items w
WHERE w.status='ACTIVE' AND (w.default_variant_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v
  WHERE v.id=w.default_variant_id AND v.wearable_id=w.id AND v.status='ACTIVE'
));
DROP TABLE pinoria_ward_f0_migration_guard;

CREATE TRIGGER pinoria_ward_active_item_default_update_guard
BEFORE UPDATE OF status,default_variant_id ON pinoria_wearable_items
WHEN NEW.status='ACTIVE' AND (NEW.default_variant_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v WHERE v.id=NEW.default_variant_id AND v.wearable_id=NEW.id AND v.status='ACTIVE'
))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_DEFAULT_VARIANT_INVALID'); END;

CREATE TRIGGER pinoria_ward_default_variant_availability_guard
BEFORE UPDATE OF status,wearable_id ON pinoria_wearable_variants
WHEN (NEW.status<>'ACTIVE' OR NEW.wearable_id<>OLD.wearable_id) AND EXISTS(
  SELECT 1 FROM pinoria_wearable_items w WHERE w.default_variant_id=OLD.id AND w.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_DEFAULT_VARIANT_IN_USE'); END;

CREATE TRIGGER pinoria_ward_default_variant_delete_guard
BEFORE DELETE ON pinoria_wearable_variants
WHEN EXISTS(SELECT 1 FROM pinoria_wearable_items w WHERE w.default_variant_id=OLD.id AND w.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_DEFAULT_VARIANT_IN_USE'); END;

-- 0071 rebuilt pinoria_wearable_items and accidentally dropped this 0062 invariant.
CREATE TRIGGER pinoria_equipped_wearable_catalog_guard
BEFORE UPDATE OF slot,status ON pinoria_wearable_items
WHEN (NEW.slot<>OLD.slot OR NEW.status<>'ACTIVE') AND EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_character_loadout_slots s ON s.variant_id=v.id WHERE v.wearable_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_IN_USE'); END;
