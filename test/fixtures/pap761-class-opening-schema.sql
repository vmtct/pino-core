-- PAP-761 / PAP-759. Unnumbered local rehearsal; not a Wrangler migration.
CREATE TABLE delivery_class_opening_receipts (
  receipt_id TEXT PRIMARY KEY NOT NULL CHECK(length(receipt_id)=36 AND lower(receipt_id)=receipt_id AND substr(receipt_id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  local_date TEXT NOT NULL CHECK(date(local_date,'+0 days') IS local_date),
  opened_by_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  opened_at TEXT NOT NULL CHECK(length(opened_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',opened_at,'+0 seconds') IS opened_at),
  running_class_version INTEGER NOT NULL CHECK(running_class_version>0),
  UNIQUE(running_class_id,local_date)
);
CREATE TRIGGER delivery_class_opening_immutable_update BEFORE UPDATE ON delivery_class_opening_receipts
BEGIN SELECT RAISE(ABORT,'CLASS_OPENING_IMMUTABLE'); END;
CREATE TRIGGER delivery_class_opening_immutable_delete BEFORE DELETE ON delivery_class_opening_receipts
BEGIN SELECT RAISE(ABORT,'CLASS_OPENING_IMMUTABLE'); END;
