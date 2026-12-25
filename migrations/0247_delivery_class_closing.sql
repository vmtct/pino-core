-- PAP-3015 | Dedicated assignment history; same published catalog and capacity as opening.
-- IDs (not labels/modes) recur across future class occurrences, preserving order.
-- A confirmed empty assignment is version zero until the first persisted revision.
CREATE TABLE delivery_running_class_closing_revisions (
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
  item_ids_json TEXT NOT NULL CHECK(CASE WHEN json_valid(item_ids_json) THEN json_type(item_ids_json)='array' ELSE 0 END),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  changed_at TEXT NOT NULL CHECK(length(changed_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',changed_at,'+0 seconds') IS changed_at),
  PRIMARY KEY(running_class_id,version)
);
CREATE TRIGGER delivery_running_class_closing_revision_guard BEFORE INSERT ON delivery_running_class_closing_revisions
BEGIN
  SELECT RAISE(ABORT,'CHECKLIST_ACTOR_INVALID') WHERE NOT EXISTS(SELECT 1 FROM access_users u WHERE u.id=NEW.actor_user_id AND u.status='active');
  SELECT RAISE(ABORT,'CHECKLIST_CLASS_SCOPE_INVALID') WHERE NOT EXISTS(
    SELECT 1 FROM running_classes r JOIN centers c ON c.id=r.center_id AND c.status='active'
    WHERE r.id=NEW.running_class_id AND r.center_id=NEW.center_id AND r.status IN ('ACTIVE','INACTIVE'));
  SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_STALE') WHERE NEW.version<>1+COALESCE((
    SELECT MAX(version) FROM delivery_running_class_closing_revisions WHERE running_class_id=NEW.running_class_id),0);
  SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_HISTORY_SCOPE') WHERE EXISTS(
    SELECT 1 FROM delivery_running_class_closing_revisions p WHERE p.running_class_id=NEW.running_class_id AND p.version=NEW.version-1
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
        SELECT 1 FROM delivery_running_class_closing_revisions p,json_each(p.item_ids_json) old
        WHERE p.running_class_id=NEW.running_class_id AND p.version=NEW.version-1 AND p.center_id=NEW.center_id AND old.value=i.item_id)))));
END;
CREATE TRIGGER delivery_running_class_closing_revision_no_update BEFORE UPDATE ON delivery_running_class_closing_revisions
BEGIN SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_IMMUTABLE'); END;
CREATE TRIGGER delivery_running_class_closing_revision_no_delete BEFORE DELETE ON delivery_running_class_closing_revisions
BEGIN SELECT RAISE(ABORT,'CHECKLIST_ASSIGNMENT_IMMUTABLE'); END;

-- Enforce the existing immutable evidence round's 10-photo capacity at configuration time.
-- New assignments and future published mode changes must both remain openable.
CREATE TRIGGER delivery_closing_assignment_photo_capacity_guard
 BEFORE INSERT ON delivery_running_class_closing_revisions
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_PHOTO_CAPACITY_EXCEEDED') WHERE (
  SELECT COUNT(*) FROM json_each(NEW.item_ids_json) j JOIN delivery_checklist_item_revisions i
    ON i.item_id=j.value AND i.version=(SELECT MAX(v.version) FROM delivery_checklist_item_revisions v WHERE v.item_id=i.item_id)
  WHERE i.status='PUBLISHED' AND i.mode='CHECK_PHOTO'
 )>10;
END;
CREATE TRIGGER delivery_closing_item_photo_capacity_guard
 BEFORE INSERT ON delivery_checklist_item_revisions
 WHEN NEW.status='PUBLISHED' AND NEW.mode='CHECK_PHOTO'
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_PHOTO_CAPACITY_EXCEEDED') WHERE EXISTS(
  SELECT 1 FROM delivery_running_class_closing_revisions a
  WHERE a.version=(SELECT MAX(v.version) FROM delivery_running_class_closing_revisions v WHERE v.running_class_id=a.running_class_id)
    AND EXISTS(SELECT 1 FROM json_each(a.item_ids_json) j WHERE j.value=NEW.item_id)
    AND (SELECT COUNT(*) FROM json_each(a.item_ids_json) j JOIN delivery_checklist_item_revisions i
          ON i.item_id=j.value AND i.version=(SELECT MAX(v.version) FROM delivery_checklist_item_revisions v WHERE v.item_id=i.item_id)
         WHERE i.item_id<>NEW.item_id AND i.status='PUBLISHED' AND i.mode='CHECK_PHOTO')>=10);
END;

CREATE VIEW delivery_current_closing_requirements AS
 SELECT a.running_class_id,a.center_id,a.version assignment_version,
  row_number() OVER(PARTITION BY a.running_class_id ORDER BY CAST(j.key AS INTEGER))-1 ordinal,
  i.item_id,i.version item_version,i.label,i.mode
 FROM delivery_running_class_closing_revisions a,json_each(a.item_ids_json) j
 JOIN delivery_checklist_item_revisions i ON i.item_id=j.value
 WHERE a.version=(SELECT MAX(x.version) FROM delivery_running_class_closing_revisions x WHERE x.running_class_id=a.running_class_id)
 AND i.version=(SELECT MAX(x.version) FROM delivery_checklist_item_revisions x WHERE x.item_id=i.item_id)
 AND i.status='PUBLISHED';
-- One independent event stream per confirmed opening. A correction never creates another close.
CREATE TABLE delivery_class_closing_events (
 opening_receipt_id TEXT NOT NULL REFERENCES delivery_class_opening_receipts(receipt_id),
 center_id TEXT NOT NULL REFERENCES centers(id),
 version INTEGER NOT NULL CHECK(version>0),
 kind TEXT NOT NULL CHECK(kind IN ('CLOSED','APPROVED','REJECTED','RESUBMITTED')),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id),
 actor_staff_id TEXT REFERENCES workforce_staff_members(id),
 occurred_at TEXT NOT NULL CHECK(length(occurred_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',occurred_at,'+0 seconds') IS occurred_at),
 reason TEXT,
 snapshot TEXT,
 media TEXT,
 PRIMARY KEY(opening_receipt_id,version),
 CHECK((kind='REJECTED' AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 1000) OR (kind!='REJECTED' AND reason IS NULL)),
 CHECK((version=1 AND kind='CLOSED' AND snapshot IS NOT NULL AND json_valid(snapshot)) OR (version>1 AND kind!='CLOSED' AND snapshot IS NULL)),
 CHECK((kind IN ('CLOSED','RESUBMITTED') AND actor_staff_id IS NOT NULL AND media IS NOT NULL AND json_valid(media) AND json_type(media)='array' AND json_array_length(media)<=10) OR (kind IN ('APPROVED','REJECTED') AND media IS NULL))
);
CREATE INDEX delivery_closing_center ON delivery_class_closing_events(center_id,opening_receipt_id,version DESC);
CREATE TRIGGER delivery_closing_guard BEFORE INSERT ON delivery_class_closing_events
BEGIN
 SELECT RAISE(ABORT,'CLOSING_SCOPE') WHERE NOT EXISTS (
  SELECT 1 FROM delivery_class_opening_receipts o WHERE o.receipt_id=NEW.opening_receipt_id AND o.center_id=NEW.center_id AND o.opened_at<=NEW.occurred_at);
 SELECT RAISE(ABORT,'CLOSING_STALE') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM delivery_class_closing_events WHERE opening_receipt_id=NEW.opening_receipt_id),0);
 SELECT RAISE(ABORT,'CLOSING_TRANSITION') WHERE NEW.version>1 AND NOT EXISTS (
  SELECT 1 FROM delivery_class_closing_events e WHERE e.opening_receipt_id=NEW.opening_receipt_id AND e.version=NEW.version-1 AND e.occurred_at<=NEW.occurred_at AND
   ((e.kind IN ('CLOSED','RESUBMITTED') AND NEW.kind IN ('APPROVED','REJECTED')) OR
    (e.kind='REJECTED' AND NEW.kind='RESUBMITTED' AND NEW.actor_staff_id=(SELECT actor_staff_id FROM delivery_class_closing_events WHERE opening_receipt_id=NEW.opening_receipt_id AND version=1))));
 SELECT RAISE(ABORT,'CLOSING_SNAPSHOT') WHERE NEW.version=1 AND NOT EXISTS (
  SELECT 1 FROM delivery_class_opening_receipts o JOIN running_classes r ON r.id=o.running_class_id AND r.center_id=o.center_id
  WHERE o.receipt_id=NEW.opening_receipt_id AND o.running_class_id=json_extract(NEW.snapshot,'$.runningClassId')
   AND o.center_id=json_extract(NEW.snapshot,'$.centerId') AND o.local_date=json_extract(NEW.snapshot,'$.localDate')
   AND r.version=json_extract(NEW.snapshot,'$.runningClassVersion')
   AND COALESCE((SELECT MAX(version) FROM delivery_running_class_closing_revisions WHERE running_class_id=r.id),0)=json_extract(NEW.snapshot,'$.assignmentVersion')
   AND (SELECT COUNT(*) FROM delivery_current_closing_requirements WHERE running_class_id=r.id)=json_array_length(NEW.snapshot,'$.requirements')
   AND NOT EXISTS (SELECT 1 FROM delivery_current_closing_requirements i WHERE i.running_class_id=r.id AND NOT EXISTS (
    SELECT 1 FROM json_each(NEW.snapshot,'$.requirements') j WHERE j.key=i.ordinal AND json_extract(j.value,'$.itemId')=i.item_id AND json_extract(j.value,'$.itemVersion')=i.item_version)));
END;
CREATE TRIGGER delivery_closing_no_update BEFORE UPDATE ON delivery_class_closing_events BEGIN SELECT RAISE(ABORT,'CLOSING_IMMUTABLE'); END;
CREATE TRIGGER delivery_closing_no_delete BEFORE DELETE ON delivery_class_closing_events BEGIN SELECT RAISE(ABORT,'CLOSING_IMMUTABLE'); END;
