-- PAP-2876 source-only cutover rehearsal. Apply with the PAP-2873 table in the
-- admitted cutover migration. Permits exist only within the central D1 batch.
CREATE TABLE global_tag_write_permits (
  record_kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  PRIMARY KEY (record_kind, record_id)
);
CREATE TRIGGER global_tag_require_central_insert BEFORE INSERT ON global_tag_associations
WHEN NOT EXISTS (SELECT 1 FROM global_tag_write_permits
  WHERE record_kind=NEW.record_kind AND record_id=NEW.record_id)
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_CENTRAL_WRITER_REQUIRED'); END;
CREATE TRIGGER global_tag_require_central_delete BEFORE DELETE ON global_tag_associations
WHEN NOT EXISTS (SELECT 1 FROM global_tag_write_permits
  WHERE record_kind=OLD.record_kind AND record_id=OLD.record_id)
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_CENTRAL_WRITER_REQUIRED'); END;
