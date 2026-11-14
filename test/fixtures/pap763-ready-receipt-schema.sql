-- PAP-1982 / PAP-763 / PAP-759 (SCH-OPENING-EVIDENCE).
-- Unnumbered rehearsal only. Not discovered by Wrangler migrations.
-- Revisit before JIT allocation; this does not admit READY writes or media.
CREATE TABLE workforce_reception_ready_receipts (
  receipt_id TEXT PRIMARY KEY NOT NULL CHECK(length(receipt_id)=36 AND lower(receipt_id)=receipt_id AND substr(receipt_id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK(work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(work_date,'+0 days') IS work_date),
  shift_template_id TEXT NOT NULL REFERENCES workforce_shift_templates(id) ON DELETE RESTRICT,
  opened_by_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  opened_at TEXT NOT NULL CHECK(length(opened_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',opened_at,'+0 seconds') IS opened_at),
  start_local_time TEXT NOT NULL CHECK(start_local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_local_time <= '23:59'),
  end_local_time TEXT NOT NULL CHECK(end_local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_local_time <= '23:59' AND end_local_time > start_local_time),
  first_photo_receipt_id TEXT NOT NULL UNIQUE CHECK(length(first_photo_receipt_id)>0),
  first_photo_asset_id TEXT NOT NULL UNIQUE CHECK(length(first_photo_asset_id)>0),
  first_photo_bucket TEXT NOT NULL CHECK(length(first_photo_bucket)>0),
  first_photo_key TEXT NOT NULL UNIQUE CHECK(first_photo_key='delivery/opening-evidence/'||center_id||'/'||receipt_id||'/'||first_photo_asset_id),
  first_photo_mime TEXT NOT NULL CHECK(first_photo_mime IN ('image/jpeg','image/png','image/webp')),
  first_photo_bytes INTEGER NOT NULL CHECK(first_photo_bytes>0),
  first_photo_etag TEXT NOT NULL CHECK(length(first_photo_etag)>0),
  first_photo_version TEXT NOT NULL CHECK(length(first_photo_version)>0),
  first_photo_sha256 TEXT NOT NULL CHECK(length(first_photo_sha256)=64 AND first_photo_sha256 NOT GLOB '*[^0-9a-f]*'),
  first_photo_submitted_at TEXT NOT NULL CHECK(julianday(first_photo_submitted_at) IS NOT NULL AND julianday(first_photo_submitted_at)<=julianday(opened_at)),
  UNIQUE(center_id,work_date,shift_template_id)
);
CREATE TRIGGER workforce_reception_ready_receipt_immutable_update
BEFORE UPDATE ON workforce_reception_ready_receipts
BEGIN
  SELECT RAISE(ABORT,'RECEPTION_READY_RECEIPT_IMMUTABLE');
END;
CREATE TRIGGER workforce_reception_ready_receipt_immutable_delete
BEFORE DELETE ON workforce_reception_ready_receipts
BEGIN
  SELECT RAISE(ABORT,'RECEPTION_READY_RECEIPT_IMMUTABLE');
END;
