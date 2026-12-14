-- PAP-2774 / PAP-2775: keep Staging QA catalog revisions outside the legacy global picker.
CREATE TABLE delivery_qa_checklist_item_revisions (
  item_id TEXT NOT NULL CHECK(length(item_id)=36 AND lower(item_id)=item_id AND substr(item_id,15,1)='7'
    AND substr(item_id,20,1) IN ('8','9','a','b') AND length(replace(item_id,'-',''))=32
    AND replace(item_id,'-','') NOT GLOB '*[^0-9a-f]*'
    AND substr(item_id,9,1)='-' AND substr(item_id,14,1)='-' AND substr(item_id,19,1)='-' AND substr(item_id,24,1)='-'),
  qa_center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
  label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 200 AND label=trim(label)),
  mode TEXT NOT NULL CHECK(mode IN ('CHECK','CHECK_PHOTO')),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','RETIRED')),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  changed_at TEXT NOT NULL CHECK(length(changed_at)=24 AND strftime('%Y-%m-%dT%H:%M:%fZ',changed_at,'+0 seconds') IS changed_at),
  PRIMARY KEY(item_id,version)
);
CREATE TRIGGER delivery_qa_checklist_item_revision_guard BEFORE INSERT ON delivery_qa_checklist_item_revisions
BEGIN
  SELECT RAISE(ABORT,'CHECKLIST_QA_SCOPE_INVALID') WHERE NOT EXISTS(
    SELECT 1 FROM centers c WHERE c.id=NEW.qa_center_id AND c.center_key='qa' AND c.status='active')
    OR EXISTS(SELECT 1 FROM delivery_qa_checklist_item_revisions i WHERE i.item_id=NEW.item_id AND i.qa_center_id<>NEW.qa_center_id)
    OR EXISTS(SELECT 1 FROM delivery_checklist_item_revisions i WHERE i.item_id=NEW.item_id);
  SELECT RAISE(ABORT,'CHECKLIST_ACTOR_INVALID') WHERE NOT EXISTS(SELECT 1 FROM access_users u WHERE u.id=NEW.actor_user_id AND u.status='active');
  SELECT RAISE(ABORT,'CHECKLIST_ITEM_STALE') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM delivery_qa_checklist_item_revisions WHERE item_id=NEW.item_id),0);
  SELECT RAISE(ABORT,'CHECKLIST_ITEM_LIFECYCLE') WHERE (NEW.version=1 AND NEW.status='RETIRED') OR EXISTS(
    SELECT 1 FROM delivery_qa_checklist_item_revisions p WHERE p.item_id=NEW.item_id AND p.version=NEW.version-1
      AND (p.status='RETIRED' OR (p.status='PUBLISHED' AND NEW.status='DRAFT') OR p.changed_at>NEW.changed_at));
END;
CREATE TRIGGER delivery_qa_checklist_item_revision_no_update BEFORE UPDATE ON delivery_qa_checklist_item_revisions
BEGIN SELECT RAISE(ABORT,'CHECKLIST_ITEM_IMMUTABLE'); END;
CREATE TRIGGER delivery_qa_checklist_item_revision_no_delete BEFORE DELETE ON delivery_qa_checklist_item_revisions
BEGIN SELECT RAISE(ABORT,'CHECKLIST_ITEM_IMMUTABLE'); END;

CREATE VIEW delivery_checklist_catalog_revisions AS
 SELECT item_id,version,label,mode,status,actor_user_id,changed_at,NULL AS qa_center_id
 FROM delivery_checklist_item_revisions
 UNION ALL
 SELECT item_id,version,label,mode,status,actor_user_id,changed_at,qa_center_id
 FROM delivery_qa_checklist_item_revisions;

CREATE TRIGGER delivery_checklist_global_item_scope_guard BEFORE INSERT ON delivery_checklist_item_revisions
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_QA_SCOPE_INVALID') WHERE EXISTS(
   SELECT 1 FROM delivery_qa_checklist_item_revisions i WHERE i.item_id=NEW.item_id);
END;

DROP TRIGGER delivery_running_class_checklist_revision_guard;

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
      SELECT 1 FROM delivery_checklist_catalog_revisions i WHERE i.item_id=j.value AND i.version=(
        SELECT MAX(x.version) FROM delivery_checklist_catalog_revisions x WHERE x.item_id=i.item_id)
      AND (i.qa_center_id IS NULL OR i.qa_center_id=NEW.center_id)
      AND (i.status='PUBLISHED' OR (i.status='RETIRED' AND EXISTS(
        SELECT 1 FROM delivery_running_class_checklist_revisions p,json_each(p.item_ids_json) old
        WHERE p.running_class_id=NEW.running_class_id AND p.version=NEW.version-1 AND p.center_id=NEW.center_id AND old.value=i.item_id)))));
END;

DROP TRIGGER delivery_checklist_assignment_photo_capacity_guard;

CREATE TRIGGER delivery_checklist_assignment_photo_capacity_guard
 BEFORE INSERT ON delivery_running_class_checklist_revisions
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_PHOTO_CAPACITY_EXCEEDED') WHERE (
  SELECT COUNT(*) FROM json_each(NEW.item_ids_json) j JOIN delivery_checklist_catalog_revisions i
    ON i.item_id=j.value AND i.version=(SELECT MAX(v.version) FROM delivery_checklist_catalog_revisions v WHERE v.item_id=i.item_id)
  WHERE (i.qa_center_id IS NULL OR i.qa_center_id=NEW.center_id) AND i.status='PUBLISHED' AND i.mode='CHECK_PHOTO'
 )>10;
END;

DROP TRIGGER delivery_checklist_item_photo_capacity_guard;

CREATE TRIGGER delivery_checklist_item_photo_capacity_guard
 BEFORE INSERT ON delivery_checklist_item_revisions
 WHEN NEW.status='PUBLISHED' AND NEW.mode='CHECK_PHOTO'
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_PHOTO_CAPACITY_EXCEEDED') WHERE EXISTS(
  SELECT 1 FROM delivery_running_class_checklist_revisions a
  WHERE a.version=(SELECT MAX(v.version) FROM delivery_running_class_checklist_revisions v WHERE v.running_class_id=a.running_class_id)
    AND EXISTS(SELECT 1 FROM json_each(a.item_ids_json) j WHERE j.value=NEW.item_id)
    AND (SELECT COUNT(*) FROM json_each(a.item_ids_json) j JOIN delivery_checklist_catalog_revisions i
          ON i.item_id=j.value AND i.version=(SELECT MAX(v.version) FROM delivery_checklist_catalog_revisions v WHERE v.item_id=i.item_id)
         WHERE (i.qa_center_id IS NULL OR i.qa_center_id=a.center_id) AND i.item_id<>NEW.item_id AND i.status='PUBLISHED' AND i.mode='CHECK_PHOTO')>=10);
END;

CREATE TRIGGER delivery_qa_checklist_item_photo_capacity_guard
 BEFORE INSERT ON delivery_qa_checklist_item_revisions
 WHEN NEW.status='PUBLISHED' AND NEW.mode='CHECK_PHOTO'
BEGIN
 SELECT RAISE(ABORT,'CHECKLIST_PHOTO_CAPACITY_EXCEEDED') WHERE EXISTS(
  SELECT 1 FROM delivery_running_class_checklist_revisions a
  WHERE a.version=(SELECT MAX(v.version) FROM delivery_running_class_checklist_revisions v WHERE v.running_class_id=a.running_class_id)
    AND a.center_id=NEW.qa_center_id
    AND EXISTS(SELECT 1 FROM json_each(a.item_ids_json) j WHERE j.value=NEW.item_id)
    AND (SELECT COUNT(*) FROM json_each(a.item_ids_json) j JOIN delivery_checklist_catalog_revisions i
          ON i.item_id=j.value AND i.version=(SELECT MAX(v.version) FROM delivery_checklist_catalog_revisions v WHERE v.item_id=i.item_id)
         WHERE (i.qa_center_id IS NULL OR i.qa_center_id=a.center_id) AND i.item_id<>NEW.item_id AND i.status='PUBLISHED' AND i.mode='CHECK_PHOTO')>=10);
END;

DROP VIEW IF EXISTS delivery_current_checklist_requirements;

CREATE VIEW delivery_current_checklist_requirements AS
 SELECT a.running_class_id,a.center_id,a.version assignment_version,
  row_number() OVER(PARTITION BY a.running_class_id ORDER BY CAST(j.key AS INTEGER))-1 ordinal,
  i.item_id,i.version item_version,i.label,i.mode
 FROM delivery_running_class_checklist_revisions a,json_each(a.item_ids_json) j
 JOIN delivery_checklist_catalog_revisions i ON i.item_id=j.value
 WHERE a.version=(SELECT MAX(x.version) FROM delivery_running_class_checklist_revisions x WHERE x.running_class_id=a.running_class_id)
 AND i.version=(SELECT MAX(x.version) FROM delivery_checklist_catalog_revisions x WHERE x.item_id=i.item_id)
 AND (i.qa_center_id IS NULL OR i.qa_center_id=a.center_id)
 AND i.status='PUBLISHED';
