-- PAP-2439 / PAP-761 / PAP-759. SQL-ready local rehearsal, MIG-TBD.
-- These are configuration revisions only, not OPEN receipts or review rounds.
CREATE TABLE delivery_checklist_item_revisions (
  item_id TEXT NOT NULL CHECK(length(item_id)=36 AND lower(item_id)=item_id AND substr(item_id,15,1)='7'
    AND substr(item_id,20,1) IN ('8','9','a','b') AND length(replace(item_id,'-',''))=32
    AND replace(item_id,'-','') NOT GLOB '*[^0-9a-f]*'
    AND substr(item_id,9,1)='-' AND substr(item_id,14,1)='-' AND substr(item_id,19,1)='-' AND substr(item_id,24,1)='-'),
  version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
  label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 200 AND label=trim(label)),
  mode TEXT NOT NULL CHECK(mode IN ('CHECK','CHECK_PHOTO')),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','RETIRED')),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  changed_at TEXT NOT NULL CHECK(length(changed_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',changed_at,'+0 seconds') IS changed_at),
  PRIMARY KEY(item_id,version)
);
CREATE TRIGGER delivery_checklist_item_revision_guard BEFORE INSERT ON delivery_checklist_item_revisions
BEGIN
  SELECT RAISE(ABORT,'CHECKLIST_ACTOR_INVALID') WHERE NOT EXISTS(SELECT 1 FROM access_users u WHERE u.id=NEW.actor_user_id AND u.status='active');
  SELECT RAISE(ABORT,'CHECKLIST_ITEM_STALE') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM delivery_checklist_item_revisions WHERE item_id=NEW.item_id),0);
  SELECT RAISE(ABORT,'CHECKLIST_ITEM_LIFECYCLE') WHERE (NEW.version=1 AND NEW.status='RETIRED') OR EXISTS(
    SELECT 1 FROM delivery_checklist_item_revisions p WHERE p.item_id=NEW.item_id AND p.version=NEW.version-1
      AND (p.status='RETIRED' OR (p.status='PUBLISHED' AND NEW.status='DRAFT') OR p.changed_at>NEW.changed_at));
END;
CREATE TRIGGER delivery_checklist_item_revision_no_update BEFORE UPDATE ON delivery_checklist_item_revisions
BEGIN SELECT RAISE(ABORT,'CHECKLIST_ITEM_IMMUTABLE'); END;
CREATE TRIGGER delivery_checklist_item_revision_no_delete BEFORE DELETE ON delivery_checklist_item_revisions
BEGIN SELECT RAISE(ABORT,'CHECKLIST_ITEM_IMMUTABLE'); END;

-- IDs (not labels/modes) recur across future class occurrences, preserving order.
-- A confirmed empty assignment is version zero until the first persisted revision.
CREATE TABLE delivery_running_class_checklist_revisions (
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
  item_ids_json TEXT NOT NULL CHECK(CASE WHEN json_valid(item_ids_json) THEN json_type(item_ids_json)='array' ELSE 0 END),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  changed_at TEXT NOT NULL CHECK(length(changed_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',changed_at,'+0 seconds') IS changed_at),
  PRIMARY KEY(running_class_id,version)
);
CREATE TRIGGER delivery_running_class_checklist_revision_guard BEFORE INSERT ON delivery_running_class_checklist_revisions
BEGIN
  SELECT RAISE(ABORT,'CHECKLIST_ACTOR_INVALID') WHERE NOT EXISTS(SELECT 1 FROM access_users u WHERE u.id=NEW.actor_user_id AND u.status='active');
  SELECT RAISE(ABORT,'CHECKLIST_CLASS_SCOPE_INVALID') WHERE NOT EXISTS(
    SELECT 1 FROM running_classes r JOIN centers c ON c.id=r.center_id AND c.status='active'
    WHERE r.id=NEW.running_class_id AND r.center_id=NEW.center_id AND r.status IN ('ACTIVE','INACTIVE'));
  SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_STALE') WHERE NEW.version<>1+COALESCE((
    SELECT MAX(version) FROM delivery_running_class_checklist_revisions WHERE running_class_id=NEW.running_class_id),0);
  SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_HISTORY_SCOPE') WHERE EXISTS(
    SELECT 1 FROM delivery_running_class_checklist_revisions p WHERE p.running_class_id=NEW.running_class_id AND p.version=NEW.version-1
      AND (p.center_id<>NEW.center_id OR p.changed_at>NEW.changed_at));
  SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_INVALID_JSON') WHERE NOT json_valid(NEW.item_ids_json);
  SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_INVALID_JSON') WHERE json_type(NEW.item_ids_json)<>'array';
  SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_DUPLICATE') WHERE EXISTS(
    SELECT 1 FROM json_each(NEW.item_ids_json) GROUP BY value HAVING COUNT(*)>1);
  SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_UNAVAILABLE_ITEM') WHERE EXISTS(
    SELECT 1 FROM json_each(NEW.item_ids_json) j WHERE j.type<>'text' OR NOT EXISTS(
      SELECT 1 FROM delivery_checklist_item_revisions i WHERE i.item_id=j.value AND i.version=(
        SELECT MAX(x.version) FROM delivery_checklist_item_revisions x WHERE x.item_id=i.item_id)
      AND (i.status='PUBLISHED' OR (i.status='RETIRED' AND EXISTS(
        SELECT 1 FROM delivery_running_class_checklist_revisions p,json_each(p.item_ids_json) old
        WHERE p.running_class_id=NEW.running_class_id AND p.version=NEW.version-1 AND p.center_id=NEW.center_id AND old.value=i.item_id)))));
END;
CREATE TRIGGER delivery_running_class_checklist_revision_no_update BEFORE UPDATE ON delivery_running_class_checklist_revisions
BEGIN SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_IMMUTABLE'); END;
CREATE TRIGGER delivery_running_class_checklist_revision_no_delete BEFORE DELETE ON delivery_running_class_checklist_revisions
BEGIN SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_IMMUTABLE'); END;

-- Enforce the existing immutable evidence round's 10-photo capacity at configuration time.
-- New assignments and future published mode changes must both remain openable.
CREATE TRIGGER delivery_checklist_assignment_photo_capacity_guard
 BEFORE INSERT ON delivery_running_class_checklist_revisions
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_PHOTO_CAPACITY_EXCEEDED') WHERE (
  SELECT COUNT(*) FROM json_each(NEW.item_ids_json) j JOIN delivery_checklist_item_revisions i
    ON i.item_id=j.value AND i.version=(SELECT MAX(v.version) FROM delivery_checklist_item_revisions v WHERE v.item_id=i.item_id)
  WHERE i.status='PUBLISHED' AND i.mode='CHECK_PHOTO'
 )>10;
END;
CREATE TRIGGER delivery_checklist_item_photo_capacity_guard
 BEFORE INSERT ON delivery_checklist_item_revisions
 WHEN NEW.status='PUBLISHED' AND NEW.mode='CHECK_PHOTO'
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_PHOTO_CAPACITY_EXCEEDED') WHERE EXISTS(
  SELECT 1 FROM delivery_running_class_checklist_revisions a
  WHERE a.version=(SELECT MAX(v.version) FROM delivery_running_class_checklist_revisions v WHERE v.running_class_id=a.running_class_id)
    AND EXISTS(SELECT 1 FROM json_each(a.item_ids_json) j WHERE j.value=NEW.item_id)
    AND (SELECT COUNT(*) FROM json_each(a.item_ids_json) j JOIN delivery_checklist_item_revisions i
          ON i.item_id=j.value AND i.version=(SELECT MAX(v.version) FROM delivery_checklist_item_revisions v WHERE v.item_id=i.item_id)
         WHERE i.item_id<>NEW.item_id AND i.status='PUBLISHED' AND i.mode='CHECK_PHOTO')>=10);
END;

-- Rehearsal only: preserve original 0183 rows, then extend the existing evidence timeline.
DROP TRIGGER delivery_opening_evidence_append_guard;
DROP TRIGGER delivery_opening_evidence_immutable_update;
DROP TRIGGER delivery_opening_evidence_immutable_delete;
DROP VIEW delivery_opening_evidence_photos;
DROP VIEW delivery_opening_evidence_timeline;
ALTER TABLE delivery_opening_evidence_events RENAME TO delivery_opening_evidence_events_pre_checklist;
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
    OR (kind='SUBMISSION' AND subject_type='CLASS' AND version=1 AND actor_staff_id IS NOT NULL AND actor_user_id IS NULL AND round_id=event_id
    AND photo_receipt_id IS NULL AND private_asset_id IS NULL AND bucket_identity IS NULL AND object_key IS NULL AND mime_type IS NULL AND byte_size IS NULL
    AND etag IS NULL AND object_version IS NULL AND sha256 IS NULL AND additional_photos_json='[]' AND verdict IS NULL AND reason IS NULL)
    OR (kind='REVIEW' AND (actor_staff_id IS NOT NULL OR actor_user_id IS NOT NULL) AND photo_receipt_id IS NULL AND private_asset_id IS NULL
    AND bucket_identity IS NULL AND object_key IS NULL AND mime_type IS NULL AND byte_size IS NULL
    AND etag IS NULL AND object_version IS NULL AND sha256 IS NULL
    AND additional_photos_json='[]' AND submission_note='' AND verdict IS NOT NULL AND verdict IN ('APPROVED','REJECTED') AND reason IS NOT NULL
    AND length(reason)<=1000 AND (verdict='APPROVED' OR length(trim(reason))>=8))),
  UNIQUE(subject_type,opening_receipt_id,version),
  UNIQUE(subject_type,opening_receipt_id,request_key)
);
INSERT INTO delivery_opening_evidence_events SELECT * FROM delivery_opening_evidence_events_pre_checklist;
DROP TABLE delivery_opening_evidence_events_pre_checklist;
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
 FROM delivery_opening_evidence_timeline WHERE kind='SUBMISSION' AND photo_receipt_id IS NOT NULL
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
-- PAP-2439 / PAP-761 / PAP-759. Local rehearsal only, MIG-TBD.
-- One immutable configuration/answer snapshot for one canonical CLASS OPEN.
CREATE TABLE delivery_class_checklist_snapshots (
  opening_receipt_id TEXT PRIMARY KEY NOT NULL REFERENCES delivery_class_opening_receipts(receipt_id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  local_date TEXT NOT NULL CHECK(date(local_date,'+0 days') IS local_date),
  running_class_version INTEGER NOT NULL CHECK(typeof(running_class_version)='integer' AND running_class_version>0),
  assignment_version INTEGER NOT NULL CHECK(typeof(assignment_version)='integer' AND assignment_version>=0),
  items_json TEXT NOT NULL CHECK(CASE WHEN json_valid(items_json) THEN json_type(items_json)='array' ELSE 0 END)
);
CREATE VIEW delivery_current_checklist_requirements AS
 SELECT a.running_class_id,a.center_id,a.version assignment_version,
  row_number() OVER(PARTITION BY a.running_class_id ORDER BY CAST(j.key AS INTEGER))-1 ordinal,
  i.item_id,i.version item_version,i.label,i.mode
 FROM delivery_running_class_checklist_revisions a,json_each(a.item_ids_json) j
 JOIN delivery_checklist_item_revisions i ON i.item_id=j.value
 WHERE a.version=(SELECT MAX(x.version) FROM delivery_running_class_checklist_revisions x WHERE x.running_class_id=a.running_class_id)
 AND i.version=(SELECT MAX(x.version) FROM delivery_checklist_item_revisions x WHERE x.item_id=i.item_id)
 AND i.status='PUBLISHED';
CREATE TRIGGER delivery_class_checklist_snapshot_guard BEFORE INSERT ON delivery_class_checklist_snapshots
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_SCOPE_INVALID') WHERE NOT EXISTS(
  SELECT 1 FROM delivery_class_opening_receipts p JOIN running_classes r ON r.id=p.running_class_id AND r.center_id=p.center_id AND r.version=p.running_class_version
  WHERE p.receipt_id=NEW.opening_receipt_id AND p.center_id=NEW.center_id AND p.running_class_id=NEW.running_class_id
   AND p.local_date=NEW.local_date AND p.running_class_version=NEW.running_class_version AND r.status='ACTIVE');
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_ALREADY_SUBMITTED') WHERE EXISTS(
  SELECT 1 FROM delivery_opening_evidence_events e WHERE e.class_receipt_id=NEW.opening_receipt_id);
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_ASSIGNMENT_STALE') WHERE NEW.assignment_version<>COALESCE((
  SELECT MAX(version) FROM delivery_running_class_checklist_revisions WHERE running_class_id=NEW.running_class_id),0)
  OR EXISTS(SELECT 1 FROM delivery_running_class_checklist_revisions a
   WHERE a.running_class_id=NEW.running_class_id AND a.version=NEW.assignment_version AND a.center_id<>NEW.center_id);
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_REQUIREMENTS_STALE') WHERE json_array_length(NEW.items_json)<>(
  SELECT COUNT(*) FROM delivery_current_checklist_requirements r WHERE r.running_class_id=NEW.running_class_id AND r.center_id=NEW.center_id)
  OR EXISTS(SELECT 1 FROM json_each(NEW.items_json) j WHERE j.type<>'object' OR NOT EXISTS(
    SELECT 1 FROM delivery_current_checklist_requirements r WHERE r.running_class_id=NEW.running_class_id
      AND r.center_id=NEW.center_id AND r.ordinal=CAST(j.key AS INTEGER)
      AND r.assignment_version=NEW.assignment_version
      AND r.item_id=json_extract(j.value,'$.itemId') AND json_type(j.value,'$.itemVersion')='integer'
      AND r.item_version=json_extract(j.value,'$.itemVersion') AND r.label=json_extract(j.value,'$.label') AND r.mode=json_extract(j.value,'$.mode')));
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_ANSWER_INVALID') WHERE EXISTS(
  SELECT 1 FROM json_each(NEW.items_json) j WHERE json_type(j.value,'$.checked') IS NOT 'true'
   OR (json_extract(j.value,'$.mode')='CHECK' AND (json_type(j.value,'$.photoReceiptId') IS NOT 'null' OR json_type(j.value,'$.privateAssetId') IS NOT 'null'))
   OR (json_extract(j.value,'$.mode')='CHECK_PHOTO' AND
    (json_type(j.value,'$.photoReceiptId') IS NOT 'text' OR json_type(j.value,'$.privateAssetId') IS NOT 'text'
     OR length(json_extract(j.value,'$.photoReceiptId'))<>36 OR length(json_extract(j.value,'$.privateAssetId'))<>36)));
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_PHOTO_DUPLICATE') WHERE EXISTS(
  SELECT 1 FROM json_each(NEW.items_json) a,json_each(NEW.items_json) b WHERE CAST(a.key AS INTEGER)<CAST(b.key AS INTEGER)
  AND (json_extract(a.value,'$.photoReceiptId')=json_extract(b.value,'$.photoReceiptId') OR json_extract(a.value,'$.privateAssetId')=json_extract(b.value,'$.privateAssetId')));
END;
CREATE TRIGGER delivery_class_checklist_snapshot_no_update BEFORE UPDATE ON delivery_class_checklist_snapshots
BEGIN SELECT RAISE(ABORT,'CHECKLIST_OPEN_IMMUTABLE'); END;
CREATE TRIGGER delivery_class_checklist_snapshot_no_delete BEFORE DELETE ON delivery_class_checklist_snapshots
BEGIN SELECT RAISE(ABORT,'CHECKLIST_OPEN_IMMUTABLE'); END;
CREATE TRIGGER delivery_checklist_initial_submission_guard BEFORE INSERT ON delivery_opening_evidence_events
WHEN NEW.subject_type='CLASS' AND NEW.kind='SUBMISSION' AND NEW.version=1
BEGIN
 -- The legacy photo writer may continue only where no active configured requirements exist.
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_SNAPSHOT_REQUIRED') WHERE NOT EXISTS(
  SELECT 1 FROM delivery_class_checklist_snapshots s WHERE s.opening_receipt_id=NEW.class_receipt_id)
 AND (NEW.photo_receipt_id IS NULL OR EXISTS(
  SELECT 1 FROM delivery_class_opening_receipts p JOIN delivery_current_checklist_requirements r
   ON r.running_class_id=p.running_class_id AND r.center_id=p.center_id WHERE p.receipt_id=NEW.class_receipt_id));
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_ROUND_SCOPE_INVALID') WHERE EXISTS(
  SELECT 1 FROM delivery_class_checklist_snapshots s JOIN delivery_class_opening_receipts p ON p.receipt_id=s.opening_receipt_id
  WHERE s.opening_receipt_id=NEW.class_receipt_id AND
   (NEW.center_id<>p.center_id OR NEW.actor_staff_id<>p.opened_by_staff_id OR NEW.occurred_at<>p.opened_at));
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_MEDIA_COUNT') WHERE EXISTS(
  SELECT 1 FROM delivery_class_checklist_snapshots s WHERE s.opening_receipt_id=NEW.class_receipt_id
  AND (SELECT COUNT(*) FROM json_each(s.items_json) j WHERE json_extract(j.value,'$.mode')='CHECK_PHOTO')<>
   (CASE WHEN NEW.photo_receipt_id IS NULL THEN 0 ELSE 1 END)+json_array_length(NEW.additional_photos_json));
 SELECT RAISE(ABORT,'CHECKLIST_OPEN_MEDIA_MAPPING') WHERE EXISTS(
  SELECT 1 FROM delivery_class_checklist_snapshots s,json_each(s.items_json) j
  WHERE s.opening_receipt_id=NEW.class_receipt_id AND json_extract(j.value,'$.mode')='CHECK_PHOTO'
   AND NOT (COALESCE(NEW.photo_receipt_id=json_extract(j.value,'$.photoReceiptId')
     AND NEW.private_asset_id=json_extract(j.value,'$.privateAssetId'),0)
    OR EXISTS(SELECT 1 FROM json_each(NEW.additional_photos_json) a WHERE
     json_extract(a.value,'$.photo_receipt_id')=json_extract(j.value,'$.photoReceiptId')
     AND json_extract(a.value,'$.private_asset_id')=json_extract(j.value,'$.privateAssetId'))));
END;

-- PAP-2439 / PAP-761: unnumbered LOCAL rehearsal; apply after checklist opening candidate.
-- Preserve the canonical single evidence timeline; mapping is part of the immutable event.
ALTER TABLE delivery_opening_evidence_events ADD COLUMN checklist_correction_json TEXT NOT NULL DEFAULT '[]'
 CHECK(CASE WHEN json_valid(checklist_correction_json) THEN json_type(checklist_correction_json)='array' AND json_array_length(checklist_correction_json)<=10 ELSE 0 END);

CREATE TRIGGER delivery_checklist_correction_scope_guard
 BEFORE INSERT ON delivery_opening_evidence_events
 WHEN json_array_length(NEW.checklist_correction_json)>0
 AND NOT (NEW.subject_type='CLASS' AND NEW.kind='SUBMISSION' AND NEW.version>1
  AND EXISTS(SELECT 1 FROM delivery_class_checklist_snapshots s WHERE s.opening_receipt_id=NEW.class_receipt_id AND s.center_id=NEW.center_id))
BEGIN SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_SCOPE_INVALID'); END;

CREATE TRIGGER delivery_checklist_correction_mapping_guard
 BEFORE INSERT ON delivery_opening_evidence_events
 WHEN NEW.subject_type='CLASS' AND NEW.kind='SUBMISSION' AND NEW.version>1
 AND EXISTS(SELECT 1 FROM delivery_class_checklist_snapshots s WHERE s.opening_receipt_id=NEW.class_receipt_id)
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_MAPPING_REQUIRED')
 WHERE json_array_length(NEW.checklist_correction_json)=0 OR NEW.photo_receipt_id IS NULL
  OR json_array_length(NEW.checklist_correction_json)<>1+json_array_length(NEW.additional_photos_json);
 -- Each entry is a typed, exact item binding from the original opening snapshot.
 SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_ITEM_INVALID') WHERE EXISTS(
  SELECT 1 FROM json_each(NEW.checklist_correction_json) m WHERE
    m.type<>'object' OR (SELECT COUNT(*) FROM json_each(m.value))<>4
    OR json_type(m.value,'$.itemId') IS NOT 'text'
    OR json_type(m.value,'$.itemVersion') IS NOT 'integer'
    OR json_type(m.value,'$.photoReceiptId') IS NOT 'text'
    OR json_type(m.value,'$.privateAssetId') IS NOT 'text'
    OR NOT EXISTS(SELECT 1 FROM delivery_class_checklist_snapshots s,json_each(s.items_json) j
       WHERE s.opening_receipt_id=NEW.class_receipt_id AND s.center_id=NEW.center_id
       AND json_extract(j.value,'$.mode')='CHECK_PHOTO'
       AND json_extract(j.value,'$.itemId')=json_extract(m.value,'$.itemId')
       AND json_extract(j.value,'$.itemVersion')=json_extract(m.value,'$.itemVersion')));
 SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_MEDIA_INVALID') WHERE EXISTS(
  SELECT 1 FROM json_each(NEW.checklist_correction_json) m WHERE
    json_extract(m.value,'$.photoReceiptId') IS NOT
      CASE WHEN m.key=0 THEN NEW.photo_receipt_id ELSE json_extract(NEW.additional_photos_json,'$['||(m.key-1)||'].photo_receipt_id') END
    OR json_extract(m.value,'$.privateAssetId') IS NOT
      CASE WHEN m.key=0 THEN NEW.private_asset_id ELSE json_extract(NEW.additional_photos_json,'$['||(m.key-1)||'].private_asset_id') END);
 SELECT RAISE(ABORT,'CHECKLIST_CORRECTION_ORDER_INVALID') WHERE EXISTS(
  SELECT 1 FROM delivery_class_checklist_snapshots s,json_each(NEW.checklist_correction_json) a,json_each(NEW.checklist_correction_json) b,
   json_each(s.items_json) ia,json_each(s.items_json) ib
  WHERE s.opening_receipt_id=NEW.class_receipt_id AND a.key<b.key
   AND json_extract(ia.value,'$.itemId')=json_extract(a.value,'$.itemId')
   AND json_extract(ib.value,'$.itemId')=json_extract(b.value,'$.itemId')
   AND ia.key>=ib.key);
END;
