-- PAP-1994 / PAP-761 / PAP-765 / PAP-759. MIG-0183: immutable class opening and shared evidence rounds.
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

CREATE TABLE delivery_opening_evidence_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  subject_type TEXT NOT NULL CHECK(subject_type IN ('CLASS','RECEPTION')),
  opening_receipt_id TEXT NOT NULL,
  class_receipt_id TEXT REFERENCES delivery_class_opening_receipts(receipt_id) ON DELETE RESTRICT,
  reception_receipt_id TEXT REFERENCES workforce_reception_ready_receipts(receipt_id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version>0),
  request_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('SUBMISSION','REVIEW')),
  round_id TEXT NOT NULL,
  actor_staff_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  actor_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  occurred_at TEXT NOT NULL CHECK(length(occurred_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',occurred_at,'+0 seconds') IS occurred_at),
  photo_receipt_id TEXT UNIQUE,
  private_asset_id TEXT UNIQUE,
  bucket_identity TEXT,
  object_key TEXT UNIQUE,
  mime_type TEXT,
  byte_size INTEGER,
  etag TEXT,
  object_version TEXT,
  sha256 TEXT,
  additional_photos_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(additional_photos_json) AND json_type(additional_photos_json)='array' AND json_array_length(additional_photos_json)<=9),
  submission_note TEXT NOT NULL DEFAULT '' CHECK(length(submission_note)<=1000),
  verdict TEXT,
  reason TEXT,
  CHECK((subject_type='CLASS' AND class_receipt_id IS NOT NULL AND class_receipt_id=opening_receipt_id AND reception_receipt_id IS NULL)
    OR (subject_type='RECEPTION' AND reception_receipt_id IS NOT NULL AND reception_receipt_id=opening_receipt_id AND class_receipt_id IS NULL)),
  CHECK((kind='SUBMISSION' AND actor_staff_id IS NOT NULL AND actor_user_id IS NULL AND round_id=event_id AND photo_receipt_id IS NOT NULL AND private_asset_id IS NOT NULL
    AND bucket_identity IS NOT NULL AND length(bucket_identity)>0 AND object_key IS NOT NULL
    AND object_key='delivery/opening-evidence/'||center_id||'/'||opening_receipt_id||'/'||private_asset_id
    AND mime_type IS NOT NULL AND mime_type IN ('image/jpeg','image/png','image/webp')
    AND byte_size IS NOT NULL AND byte_size BETWEEN 1 AND 2097152
    AND etag IS NOT NULL AND length(etag)>0 AND object_version IS NOT NULL AND length(object_version)>0
    AND sha256 IS NOT NULL AND length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'
    AND verdict IS NULL AND reason IS NULL)
    OR (kind='REVIEW' AND (actor_staff_id IS NOT NULL OR actor_user_id IS NOT NULL) AND photo_receipt_id IS NULL AND private_asset_id IS NULL
    AND bucket_identity IS NULL AND object_key IS NULL AND mime_type IS NULL AND byte_size IS NULL
    AND etag IS NULL AND object_version IS NULL AND sha256 IS NULL
    AND additional_photos_json='[]' AND submission_note='' AND verdict IS NOT NULL AND verdict IN ('APPROVED','REJECTED') AND reason IS NOT NULL
    AND length(reason)<=1000 AND (verdict='APPROVED' OR length(trim(reason))>=8))),
  UNIQUE(subject_type,opening_receipt_id,version),
  UNIQUE(subject_type,opening_receipt_id,request_key)
);
CREATE VIEW delivery_opening_evidence_timeline AS
 SELECT 'RECEPTION' subject_type,receipt_id opening_receipt_id,center_id,1 version,
   first_photo_receipt_id event_id,first_photo_receipt_id round_id,NULL request_key,'SUBMISSION' kind,
   opened_by_staff_id actor_staff_id,first_photo_submitted_at occurred_at,NULL actor_user_id,
   first_photo_receipt_id photo_receipt_id,first_photo_asset_id private_asset_id,first_photo_bucket bucket_identity,
   first_photo_key object_key,first_photo_mime mime_type,first_photo_bytes byte_size,first_photo_etag etag,
   first_photo_version object_version,first_photo_sha256 sha256,NULL verdict,NULL reason,'[]' additional_photos_json,'' submission_note
 FROM workforce_reception_ready_receipts
 UNION ALL
 SELECT subject_type,opening_receipt_id,center_id,version,event_id,round_id,request_key,kind,actor_staff_id,occurred_at,actor_user_id,
   photo_receipt_id,private_asset_id,bucket_identity,object_key,mime_type,byte_size,etag,object_version,sha256,verdict,reason,additional_photos_json,submission_note
 FROM delivery_opening_evidence_events;
CREATE VIEW delivery_opening_evidence_photos AS
 SELECT subject_type,opening_receipt_id,center_id,actor_staff_id,occurred_at,photo_receipt_id,private_asset_id,
   bucket_identity,object_key,mime_type,byte_size,etag,object_version,sha256
 FROM delivery_opening_evidence_timeline WHERE kind='SUBMISSION'
 UNION ALL
 SELECT t.subject_type,t.opening_receipt_id,t.center_id,t.actor_staff_id,t.occurred_at,
   json_extract(p.value,'$.photo_receipt_id'),json_extract(p.value,'$.private_asset_id'),
   json_extract(p.value,'$.bucket_identity'),json_extract(p.value,'$.object_key'),
   json_extract(p.value,'$.mime_type'),json_extract(p.value,'$.byte_size'),
   json_extract(p.value,'$.etag'),json_extract(p.value,'$.object_version'),json_extract(p.value,'$.sha256')
 FROM delivery_opening_evidence_timeline t,json_each(t.additional_photos_json) p WHERE t.kind='SUBMISSION';
CREATE TRIGGER delivery_opening_evidence_append_guard BEFORE INSERT ON delivery_opening_evidence_events
BEGIN
  SELECT RAISE(ABORT,'EVIDENCE_PARENT_SCOPE_INVALID') WHERE NOT (
    (NEW.subject_type='CLASS' AND EXISTS(SELECT 1 FROM delivery_class_opening_receipts p
      WHERE p.receipt_id=NEW.opening_receipt_id AND p.center_id=NEW.center_id AND p.opened_at<=NEW.occurred_at))
    OR (NEW.subject_type='RECEPTION' AND EXISTS(SELECT 1 FROM workforce_reception_ready_receipts p
      WHERE p.receipt_id=NEW.opening_receipt_id AND p.center_id=NEW.center_id AND p.opened_at<=NEW.occurred_at)));
  SELECT RAISE(ABORT,'EVIDENCE_VERSION_CONFLICT') WHERE NEW.version<>1+COALESCE((
    SELECT MAX(version) FROM delivery_opening_evidence_timeline t WHERE t.subject_type=NEW.subject_type
      AND t.opening_receipt_id=NEW.opening_receipt_id),0);
  SELECT RAISE(ABORT,'EVIDENCE_CHRONOLOGY_INVALID') WHERE EXISTS(
    SELECT 1 FROM delivery_opening_evidence_timeline t WHERE t.subject_type=NEW.subject_type
      AND t.opening_receipt_id=NEW.opening_receipt_id AND t.occurred_at>NEW.occurred_at);
  SELECT RAISE(ABORT,'EVIDENCE_PHOTO_DUPLICATE') WHERE NEW.kind='SUBMISSION' AND EXISTS(
    SELECT 1 FROM delivery_opening_evidence_photos t WHERE t.photo_receipt_id=NEW.photo_receipt_id
      OR t.private_asset_id=NEW.private_asset_id OR t.object_key=NEW.object_key);
  SELECT RAISE(ABORT,'EVIDENCE_ATTACHMENT_INVALID') WHERE NEW.kind='SUBMISSION' AND EXISTS(
    SELECT 1 FROM json_each(NEW.additional_photos_json) p WHERE p.type<>'object'
      OR json_type(p.value,'$.photo_receipt_id') IS NOT 'text' OR length(json_extract(p.value,'$.photo_receipt_id'))<>36
      OR json_type(p.value,'$.private_asset_id') IS NOT 'text' OR length(json_extract(p.value,'$.private_asset_id'))<>36
      OR json_type(p.value,'$.bucket_identity') IS NOT 'text' OR json_extract(p.value,'$.bucket_identity')<>NEW.bucket_identity
      OR json_type(p.value,'$.object_key') IS NOT 'text'
      OR json_extract(p.value,'$.object_key')<>'delivery/opening-evidence/'||NEW.center_id||'/'||NEW.opening_receipt_id||'/'||json_extract(p.value,'$.private_asset_id')
      OR json_type(p.value,'$.mime_type') IS NOT 'text' OR json_extract(p.value,'$.mime_type') NOT IN ('image/jpeg','image/png','image/webp')
      OR json_type(p.value,'$.byte_size') IS NOT 'integer' OR json_extract(p.value,'$.byte_size') NOT BETWEEN 1 AND 2097152
      OR json_type(p.value,'$.etag') IS NOT 'text' OR length(json_extract(p.value,'$.etag'))=0
      OR json_type(p.value,'$.object_version') IS NOT 'text' OR length(json_extract(p.value,'$.object_version'))=0
      OR json_type(p.value,'$.sha256') IS NOT 'text' OR length(json_extract(p.value,'$.sha256'))<>64
      OR json_extract(p.value,'$.sha256') GLOB '*[^0-9a-f]*'
      OR json_extract(p.value,'$.photo_receipt_id')=NEW.photo_receipt_id
      OR json_extract(p.value,'$.private_asset_id')=NEW.private_asset_id
      OR EXISTS(SELECT 1 FROM delivery_opening_evidence_photos t
        WHERE t.photo_receipt_id=json_extract(p.value,'$.photo_receipt_id')
           OR t.private_asset_id=json_extract(p.value,'$.private_asset_id')
           OR t.object_key=json_extract(p.value,'$.object_key')));
  SELECT RAISE(ABORT,'EVIDENCE_ATTACHMENT_DUPLICATE') WHERE NEW.kind='SUBMISSION' AND EXISTS(
    SELECT 1 FROM json_each(NEW.additional_photos_json) a,json_each(NEW.additional_photos_json) b
    WHERE a.key<b.key AND (json_extract(a.value,'$.photo_receipt_id')=json_extract(b.value,'$.photo_receipt_id')
      OR json_extract(a.value,'$.private_asset_id')=json_extract(b.value,'$.private_asset_id')
      OR json_extract(a.value,'$.object_key')=json_extract(b.value,'$.object_key')));
  SELECT RAISE(ABORT,'EVIDENCE_ATTACHMENT_BYTES') WHERE NEW.kind='SUBMISSION' AND NEW.byte_size+
    COALESCE((SELECT SUM(json_extract(value,'$.byte_size')) FROM json_each(NEW.additional_photos_json)),0)>10485760;
  SELECT RAISE(ABORT,'EVIDENCE_REVIEW_ACTOR_LINK_INVALID') WHERE NEW.kind='REVIEW' AND NEW.actor_user_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM access_users u WHERE u.id=NEW.actor_user_id AND u.status='active' AND u.staff_member_id IS NEW.actor_staff_id);
  SELECT RAISE(ABORT,'EVIDENCE_REVIEW_NOT_LATEST_PENDING_OR_SELF') WHERE NEW.kind='REVIEW' AND NOT EXISTS(
    SELECT 1 FROM delivery_opening_evidence_timeline t WHERE t.subject_type=NEW.subject_type
      AND t.opening_receipt_id=NEW.opening_receipt_id AND t.version=NEW.version-1
      AND t.kind='SUBMISSION' AND t.round_id=NEW.round_id AND t.actor_staff_id IS NOT NEW.actor_staff_id);
END;
CREATE TRIGGER delivery_opening_evidence_immutable_update BEFORE UPDATE ON delivery_opening_evidence_events
BEGIN SELECT RAISE(ABORT,'EVIDENCE_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER delivery_opening_evidence_immutable_delete BEFORE DELETE ON delivery_opening_evidence_events
BEGIN SELECT RAISE(ABORT,'EVIDENCE_HISTORY_IMMUTABLE'); END;
