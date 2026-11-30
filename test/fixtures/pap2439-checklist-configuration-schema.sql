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
