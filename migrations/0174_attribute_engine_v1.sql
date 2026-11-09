-- PAP-1702 / Epic PAP-1665 PLT-ATTR · JIT migration 0174.
-- Predecessor: 0173_parent_center_affiliations.sql
-- Predecessor SHA256: 9a5caadea61084a1a88df97405dcd9251f8a10dbecb2a61a15baf8ce0163ebc8
-- Schema epoch: 115 -> 116 (.pino/contract-epochs.json).
-- D1 sidecar only; no PII backfill, Core grants, or native entity-table edits.
CREATE TABLE attribute_definitions (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 120 AND trim(display_name)=display_name),
 attribute_key TEXT NOT NULL CHECK(length(attribute_key) BETWEEN 2 AND 64
   AND substr(attribute_key,1,1) GLOB '[a-z]' AND attribute_key NOT GLOB '*[^a-z0-9_]*'),
 entity_type TEXT NOT NULL CHECK(entity_type IN ('Student','Parent','Center','Staff','Subscription','Mission')),
 value_type TEXT NOT NULL CHECK(value_type IN ('text','number','boolean','date','datetime','select','multiselect','json')),
 scope TEXT NOT NULL CHECK(scope IN ('GLOBAL','CENTER')),
 center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
 status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','PILOT','ACTIVE','DEPRECATED','ARCHIVED')),
 required INTEGER NOT NULL DEFAULT 0 CHECK(required IN (0,1)),
 visibility_json TEXT NOT NULL CHECK(json_valid(visibility_json) AND json_type(visibility_json)='array'
    AND json_array_length(visibility_json) BETWEEN 1 AND 3),
 options_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(options_json) AND json_type(options_json)='array'
    AND json_array_length(options_json)<=50),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 CHECK((scope='GLOBAL' AND center_id IS NULL) OR (scope='CENTER' AND center_id IS NOT NULL)),
 CHECK((value_type IN ('select','multiselect') AND json_array_length(options_json)>0)
    OR (value_type NOT IN ('select','multiselect') AND json_array_length(options_json)=0))
);
CREATE UNIQUE INDEX uq_attribute_def_global ON attribute_definitions(entity_type,attribute_key) WHERE scope='GLOBAL';
CREATE UNIQUE INDEX uq_attribute_def_center ON attribute_definitions(entity_type,center_id,attribute_key) WHERE scope='CENTER';
CREATE INDEX idx_attribute_def_scope ON attribute_definitions(entity_type,scope,center_id,status,id);
CREATE TRIGGER attribute_def_overlap BEFORE INSERT ON attribute_definitions
WHEN EXISTS (SELECT 1 FROM attribute_definitions x WHERE x.entity_type=NEW.entity_type
  AND x.attribute_key=NEW.attribute_key AND (x.scope='GLOBAL' OR NEW.scope='GLOBAL' OR x.center_id=NEW.center_id))
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_SCOPE_KEY_CONFLICT'); END;
CREATE TRIGGER attribute_def_immutable BEFORE UPDATE ON attribute_definitions
WHEN OLD.attribute_key IS NOT NEW.attribute_key OR OLD.entity_type IS NOT NEW.entity_type
  OR OLD.value_type IS NOT NEW.value_type OR OLD.scope IS NOT NEW.scope
  OR OLD.center_id IS NOT NEW.center_id OR OLD.created_at IS NOT NEW.created_at
  OR OLD.created_by_user_id IS NOT NEW.created_by_user_id
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_DEFINITION_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER attribute_def_revision BEFORE UPDATE ON attribute_definitions WHEN NEW.version<>OLD.version+1
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_DEFINITION_VERSION_INVALID'); END;
CREATE TRIGGER attribute_def_no_delete BEFORE DELETE ON attribute_definitions
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_DEFINITION_DELETE_FORBIDDEN'); END;

CREATE TABLE entity_attribute_values (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 definition_id TEXT NOT NULL REFERENCES attribute_definitions(id) ON DELETE RESTRICT,
 entity_type TEXT NOT NULL CHECK(entity_type IN ('Student','Parent','Center','Staff','Subscription','Mission')),
 entity_id TEXT NOT NULL CHECK(length(entity_id)=36),
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 value_json TEXT NOT NULL CHECK(json_valid(value_json) AND length(CAST(value_json AS BLOB))<=8192
   AND json_type(value_json)<>'null'),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 UNIQUE(definition_id,entity_type,entity_id,center_id)
);
CREATE INDEX idx_entity_attribute_lookup ON entity_attribute_values(entity_type,center_id,entity_id,definition_id);
CREATE TRIGGER entity_attribute_admit_insert BEFORE INSERT ON entity_attribute_values
WHEN NOT EXISTS (SELECT 1 FROM attribute_definitions d WHERE d.id=NEW.definition_id AND d.entity_type=NEW.entity_type
 AND (d.scope='GLOBAL' OR d.center_id=NEW.center_id) AND d.status IN ('PILOT','ACTIVE')
 AND (
  (d.value_type IN ('text','date','datetime') AND json_type(NEW.value_json)='text')
  OR (d.value_type='number' AND json_type(NEW.value_json) IN ('integer','real'))
  OR (d.value_type='boolean' AND json_type(NEW.value_json) IN ('true','false'))
  OR (d.value_type='select' AND json_type(NEW.value_json)='text'
      AND EXISTS (SELECT 1 FROM json_each(d.options_json) o WHERE o.value=json_extract(NEW.value_json,'$')))
  OR (d.value_type='multiselect' AND json_type(NEW.value_json)='array'
      AND json_array_length(NEW.value_json)<=50
      AND NOT EXISTS (SELECT 1 FROM json_each(NEW.value_json) v WHERE v.type<>'text'
       OR NOT EXISTS(SELECT 1 FROM json_each(d.options_json) o WHERE o.value=v.value)))
  OR (d.value_type='json' AND json_type(NEW.value_json)<>'null')
 ))
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_VALUE_SCOPE_TYPE_OR_STATE_INVALID'); END;
CREATE TRIGGER entity_attribute_admit_update BEFORE UPDATE OF value_json ON entity_attribute_values
WHEN NOT EXISTS (SELECT 1 FROM attribute_definitions d WHERE d.id=OLD.definition_id AND d.status IN ('PILOT','ACTIVE')
 AND (
  (d.value_type IN ('text','date','datetime') AND json_type(NEW.value_json)='text')
  OR (d.value_type='number' AND json_type(NEW.value_json) IN ('integer','real'))
  OR (d.value_type='boolean' AND json_type(NEW.value_json) IN ('true','false'))
  OR (d.value_type='select' AND json_type(NEW.value_json)='text'
      AND EXISTS (SELECT 1 FROM json_each(d.options_json) o WHERE o.value=json_extract(NEW.value_json,'$')))
  OR (d.value_type='multiselect' AND json_type(NEW.value_json)='array'
      AND json_array_length(NEW.value_json)<=50
      AND NOT EXISTS (SELECT 1 FROM json_each(NEW.value_json) v WHERE v.type<>'text'
       OR NOT EXISTS(SELECT 1 FROM json_each(d.options_json) o WHERE o.value=v.value)))
  OR (d.value_type='json' AND json_type(NEW.value_json)<>'null')
 ))
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_VALUE_TYPE_OR_STATE_INVALID'); END;
CREATE TRIGGER entity_attribute_immutable BEFORE UPDATE ON entity_attribute_values
WHEN OLD.definition_id IS NOT NEW.definition_id OR OLD.entity_type IS NOT NEW.entity_type
 OR OLD.entity_id IS NOT NEW.entity_id OR OLD.center_id IS NOT NEW.center_id
 OR OLD.created_at IS NOT NEW.created_at OR OLD.created_by_user_id IS NOT NEW.created_by_user_id
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_VALUE_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER entity_attribute_revision BEFORE UPDATE ON entity_attribute_values WHEN NEW.version<>OLD.version+1
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_VALUE_VERSION_INVALID'); END;
CREATE TRIGGER entity_attribute_no_delete BEFORE DELETE ON entity_attribute_values
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_VALUE_DELETE_FORBIDDEN'); END;

CREATE TABLE attribute_audit_events (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 definition_id TEXT NOT NULL REFERENCES attribute_definitions(id) ON DELETE RESTRICT,
 entity_value_id TEXT REFERENCES entity_attribute_values(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('DEFINITION_CREATED','DEFINITION_UPDATED','DEFINITION_LIFECYCLE',
 'VALUE_CREATED','VALUE_UPDATED','VALUE_DEPRECATED')),
 resulting_version INTEGER NOT NULL CHECK(resulting_version>=1),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json)='object'
 AND length(CAST(payload_json AS BLOB))<=32768),
 occurred_at TEXT NOT NULL
);
CREATE INDEX idx_attribute_event_def ON attribute_audit_events(definition_id,occurred_at,id);
CREATE INDEX idx_attribute_event_value ON attribute_audit_events(entity_value_id,occurred_at,id);
-- PAP-1702: One Founder CREATE replay key per actor is atomic with audit insertion.
-- NULL/missing keys are not indexed for historical synthetic audit evidence.
CREATE UNIQUE INDEX uq_attribute_definition_create_replay
 ON attribute_audit_events(actor_user_id,json_extract(payload_json,'$.idempotencyKeyHash'))
 WHERE action='DEFINITION_CREATED' AND json_type(payload_json,'$.idempotencyKeyHash')='text';
CREATE TRIGGER attribute_audit_immutable BEFORE UPDATE ON attribute_audit_events
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_AUDIT_IMMUTABLE'); END;
CREATE TRIGGER attribute_audit_no_delete BEFORE DELETE ON attribute_audit_events
BEGIN SELECT RAISE(ABORT,'ATTRIBUTE_AUDIT_DELETE_FORBIDDEN'); END;
