-- PAP-1226 / PAP-1120: additive, nullable universal Item -> Item variant reference.
-- Preserve S1 Item content, published snapshots, revision ledger and R2 provenance.
-- SET schema expansion is a separate deliberately unshipped migration.
ALTER TABLE pinoria_items
  ADD COLUMN variant_of_item_id TEXT REFERENCES pinoria_items(id) ON DELETE RESTRICT;
CREATE INDEX idx_pinoria_items_variant_of ON pinoria_items(variant_of_item_id);

-- Guard against unsafe concurrent graph writes at D1, not only UI/service reads.
CREATE TRIGGER pinoria_item_variant_guard_insert
BEFORE INSERT ON pinoria_items
WHEN NEW.variant_of_item_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'PINORIA_ITEM_VARIANT_SELF')
    WHERE NEW.variant_of_item_id=NEW.id;
  SELECT RAISE(ABORT, 'PINORIA_ITEM_VARIANT_CYCLE') WHERE EXISTS (
    WITH RECURSIVE ancestry(id) AS (
      SELECT NEW.variant_of_item_id
      UNION
      SELECT item.variant_of_item_id
      FROM pinoria_items AS item JOIN ancestry ON item.id=ancestry.id
      WHERE item.variant_of_item_id IS NOT NULL
    )
    SELECT 1 FROM ancestry WHERE id=NEW.id
  );
END;
CREATE TRIGGER pinoria_item_variant_guard_update
BEFORE UPDATE OF variant_of_item_id ON pinoria_items
WHEN NEW.variant_of_item_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'PINORIA_ITEM_VARIANT_SELF')
    WHERE NEW.variant_of_item_id=NEW.id;
  SELECT RAISE(ABORT, 'PINORIA_ITEM_VARIANT_CYCLE') WHERE EXISTS (
    WITH RECURSIVE ancestry(id) AS (
      SELECT NEW.variant_of_item_id
      UNION
      SELECT item.variant_of_item_id
      FROM pinoria_items AS item JOIN ancestry ON item.id=ancestry.id
      WHERE item.variant_of_item_id IS NOT NULL
    )
    SELECT 1 FROM ancestry WHERE id=NEW.id
  );
END;
