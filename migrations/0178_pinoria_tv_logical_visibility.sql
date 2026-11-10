-- PAP-1815 / PAP-1751 / Epic PAP-650 PNR-TV · additive logical TV visibility, not a physical Display.
-- Revision 1; no legacy backfill, no Policy scope rekey, no Viewer entitlement.
-- Predecessor: 0177_subscription_specialty_grant_completion.sql; schema epoch 119 -> 120.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_tv_logical_visibility (
  policy_ref TEXT PRIMARY KEY NOT NULL,
  origin_center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL CHECK(
    length(trim(display_name)) BETWEEN 1 AND 200 AND trim(display_name)=display_name
  ),
  visibility_scope TEXT NOT NULL CHECK(visibility_scope IN ('DEFAULT','CENTER')),
  assigned_center_ids_json TEXT NOT NULL DEFAULT '[]' CHECK(
    json_valid(assigned_center_ids_json)
    AND json_type(assigned_center_ids_json)='array'
    AND json_array_length(assigned_center_ids_json) BETWEEN 0 AND 100
  ),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  CHECK(
    (origin_center_id IS NULL AND policy_ref='tvp1-default')
    OR (origin_center_id IS NOT NULL AND policy_ref='tvp1-center-' || origin_center_id)
  )
);
CREATE INDEX idx_pnr_tv_logical_visibility_scope ON pinoria_tv_logical_visibility(visibility_scope,policy_ref);

-- Do not invent persisted rows for synthetic legacy policy slots. Validation is on each write.
CREATE TRIGGER pnr_tv_visibility_insert_guard BEFORE INSERT ON pinoria_tv_logical_visibility
BEGIN
  SELECT RAISE(ABORT,'PNR_TV_ORIGIN_CENTER_INVALID')
    WHERE NEW.origin_center_id IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.origin_center_id AND c.status='active');
  SELECT RAISE(ABORT,'PNR_TV_ASSIGNMENT_INVALID')
    WHERE (NEW.visibility_scope='DEFAULT' AND json_array_length(NEW.assigned_center_ids_json)<>0)
      OR EXISTS(SELECT 1 FROM json_each(NEW.assigned_center_ids_json) j
                WHERE j.type<>'text' OR NOT EXISTS(
                  SELECT 1 FROM centers c WHERE c.id=j.value AND c.status='active'))
      OR EXISTS(SELECT 1 FROM json_each(NEW.assigned_center_ids_json)
                GROUP BY value HAVING COUNT(*)>1);
END;
CREATE TRIGGER pnr_tv_visibility_update_guard BEFORE UPDATE ON pinoria_tv_logical_visibility
BEGIN
  SELECT RAISE(ABORT,'PNR_TV_IDENTITY_IMMUTABLE')
    WHERE NEW.policy_ref<>OLD.policy_ref
      OR NEW.origin_center_id IS NOT OLD.origin_center_id
      OR NEW.created_at<>OLD.created_at
      OR NEW.created_by_user_id<>OLD.created_by_user_id;
  SELECT RAISE(ABORT,'PNR_TV_REVISION_INVALID')
    WHERE NEW.revision<>OLD.revision+1;
  SELECT RAISE(ABORT,'PNR_TV_ASSIGNMENT_INVALID')
    WHERE (NEW.visibility_scope='DEFAULT' AND json_array_length(NEW.assigned_center_ids_json)<>0)
      OR EXISTS(SELECT 1 FROM json_each(NEW.assigned_center_ids_json) j
                WHERE j.type<>'text' OR NOT EXISTS(
                  SELECT 1 FROM centers c WHERE c.id=j.value AND c.status='active'))
      OR EXISTS(SELECT 1 FROM json_each(NEW.assigned_center_ids_json)
                GROUP BY value HAVING COUNT(*)>1);
END;
CREATE TRIGGER pnr_tv_visibility_no_delete BEFORE DELETE ON pinoria_tv_logical_visibility
BEGIN SELECT RAISE(ABORT,'PNR_TV_VISIBILITY_DELETE_FORBIDDEN'); END;

CREATE TABLE pinoria_tv_logical_visibility_audit (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  policy_ref TEXT NOT NULL REFERENCES pinoria_tv_logical_visibility(policy_ref) ON DELETE RESTRICT,
  event_kind TEXT NOT NULL CHECK(event_kind IN ('CREATED','UPDATED')),
  resulting_revision INTEGER NOT NULL CHECK(resulting_revision>=1),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  occurred_at TEXT NOT NULL,
  previous_json TEXT,
  next_json TEXT NOT NULL CHECK(json_valid(next_json)),
  UNIQUE(policy_ref,resulting_revision)
);
CREATE TRIGGER pnr_tv_visibility_audit_insert AFTER INSERT ON pinoria_tv_logical_visibility
BEGIN
  INSERT INTO pinoria_tv_logical_visibility_audit
    (policy_ref,event_kind,resulting_revision,actor_user_id,occurred_at,previous_json,next_json)
  VALUES (NEW.policy_ref,'CREATED',NEW.revision,NEW.updated_by_user_id,NEW.updated_at,NULL,
    json_object('name',NEW.display_name,'scope',NEW.visibility_scope,
      'assignedCenterIds',json(NEW.assigned_center_ids_json),'revision',NEW.revision));
END;
CREATE TRIGGER pnr_tv_visibility_audit_update AFTER UPDATE ON pinoria_tv_logical_visibility
BEGIN
  INSERT INTO pinoria_tv_logical_visibility_audit
    (policy_ref,event_kind,resulting_revision,actor_user_id,occurred_at,previous_json,next_json)
  VALUES (NEW.policy_ref,'UPDATED',NEW.revision,NEW.updated_by_user_id,NEW.updated_at,
    json_object('name',OLD.display_name,'scope',OLD.visibility_scope,
      'assignedCenterIds',json(OLD.assigned_center_ids_json),'revision',OLD.revision),
    json_object('name',NEW.display_name,'scope',NEW.visibility_scope,
      'assignedCenterIds',json(NEW.assigned_center_ids_json),'revision',NEW.revision));
END;
CREATE TRIGGER pnr_tv_visibility_audit_immutable BEFORE UPDATE ON pinoria_tv_logical_visibility_audit
BEGIN SELECT RAISE(ABORT,'PNR_TV_AUDIT_IMMUTABLE'); END;
CREATE TRIGGER pnr_tv_visibility_audit_no_delete BEFORE DELETE ON pinoria_tv_logical_visibility_audit
BEGIN SELECT RAISE(ABORT,'PNR_TV_AUDIT_DELETE_FORBIDDEN'); END;
