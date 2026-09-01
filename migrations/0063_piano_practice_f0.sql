-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE practice_resources (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  piano_repertoire_item_id TEXT NOT NULL REFERENCES piano_repertoire_items(id) ON DELETE RESTRICT,
  family TEXT NOT NULL CHECK(family IN ('STARTER','JOURNEY','SPECIALTY')),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
  current_published_version_id TEXT REFERENCES practice_resource_versions(id) ON DELETE RESTRICT,
  last_publish_token TEXT CHECK(last_publish_token IS NULL OR length(last_publish_token)=36),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(piano_repertoire_item_id)
);

CREATE TABLE practice_resource_versions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  resource_id TEXT NOT NULL REFERENCES practice_resources(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK(version_number>0),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
  format_definition TEXT NOT NULL CHECK(format_definition='PIANO_SHEET_176X250_8ROW_V1'),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','FROZEN')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  last_mutation_token TEXT NOT NULL CHECK(length(last_mutation_token)=36),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  published_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  publish_audit_event_id TEXT UNIQUE CHECK(publish_audit_event_id IS NULL OR length(publish_audit_event_id)=36),
  publish_request_id TEXT CHECK(publish_request_id IS NULL OR length(publish_request_id)=36),
  publish_environment TEXT CHECK(publish_environment IS NULL OR publish_environment IN ('development','staging','production')),
  UNIQUE(resource_id,version_number),
  CHECK(
    (status='DRAFT' AND published_at IS NULL AND published_by_user_id IS NULL
      AND publish_audit_event_id IS NULL AND publish_request_id IS NULL AND publish_environment IS NULL)
    OR
    (status='FROZEN' AND published_at IS NOT NULL AND published_by_user_id IS NOT NULL
      AND publish_audit_event_id IS NOT NULL AND publish_request_id IS NOT NULL AND publish_environment IS NOT NULL)
  )
);

CREATE TABLE practice_pages (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  version_id TEXT NOT NULL REFERENCES practice_resource_versions(id) ON DELETE RESTRICT,
  page_order INTEGER NOT NULL CHECK(page_order>0),
  sheet_media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  worksheet_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(version_id,page_order)
);

CREATE TABLE practice_media_bindings (
  media_asset_id TEXT PRIMARY KEY NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_practice_media_bindings_path
  ON practice_media_bindings(path_program_id,media_asset_id);

CREATE TABLE practice_publication_certificates (
  version_id TEXT PRIMARY KEY NOT NULL REFERENCES practice_resource_versions(id) ON DELETE RESTRICT,
  resource_id TEXT NOT NULL REFERENCES practice_resources(id) ON DELETE RESTRICT,
  source_revision INTEGER NOT NULL CHECK(source_revision>0),
  source_mutation_token TEXT NOT NULL CHECK(length(source_mutation_token)=36),
  manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)),
  manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256)=64 AND lower(manifest_sha256)=manifest_sha256),
  key_id TEXT NOT NULL CHECK(length(trim(key_id)) BETWEEN 1 AND 64),
  signature_hex TEXT NOT NULL CHECK(length(signature_hex)=64 AND lower(signature_hex)=signature_hex),
  published_at TEXT NOT NULL,
  published_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL CHECK(length(request_id)=36),
  audit_event_id TEXT NOT NULL UNIQUE CHECK(length(audit_event_id)=36),
  environment TEXT NOT NULL CHECK(environment IN ('development','staging','production'))
);

CREATE TABLE practice_command_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  command_type TEXT NOT NULL CHECK(command_type IN ('CREATE_RESOURCE','INGEST_MEDIA')),
  idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(command_type,idempotency_key_hash)
);
CREATE INDEX idx_practice_command_receipts_actor
  ON practice_command_receipts(created_by_user_id,created_at);

CREATE UNIQUE INDEX idx_practice_one_draft_per_resource
  ON practice_resource_versions(resource_id) WHERE status='DRAFT';
CREATE INDEX idx_practice_versions_resource
  ON practice_resource_versions(resource_id,version_number,id);
CREATE INDEX idx_practice_pages_version_order
  ON practice_pages(version_id,page_order,id);

CREATE TRIGGER practice_resource_shape_insert BEFORE INSERT ON practice_resources WHEN NOT EXISTS(
  SELECT 1 FROM piano_repertoire_items i WHERE i.id=NEW.piano_repertoire_item_id
    AND i.path_program_id=NEW.path_program_id
    AND ((NEW.family='STARTER' AND i.repertoire_class='KHOI_HANH')
      OR (NEW.family='JOURNEY' AND i.repertoire_class='HANH_TRINH')
      OR (NEW.family='SPECIALTY' AND i.repertoire_class='CHUYEN_DE'))
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_RESOURCE_CONTEXT_INVALID'); END;

CREATE TRIGGER practice_resource_shape_update BEFORE UPDATE OF path_program_id,piano_repertoire_item_id,family ON practice_resources
BEGIN SELECT RAISE(ABORT,'PRACTICE_RESOURCE_CONTEXT_IMMUTABLE'); END;

CREATE TRIGGER practice_repertoire_context_immutable
BEFORE UPDATE OF path_program_id,repertoire_class,specialty_module_id,progression_profile_id ON piano_repertoire_items
WHEN EXISTS(SELECT 1 FROM practice_resources r WHERE r.piano_repertoire_item_id=OLD.id) AND (
  NEW.path_program_id<>OLD.path_program_id
  OR NEW.repertoire_class<>OLD.repertoire_class
  OR NEW.specialty_module_id IS NOT OLD.specialty_module_id
  OR NEW.progression_profile_id<>OLD.progression_profile_id
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_RESOURCE_CONTEXT_IMMUTABLE'); END;

CREATE TRIGGER practice_page_media_insert BEFORE INSERT ON practice_pages WHEN
  NOT EXISTS(SELECT 1 FROM media_assets m JOIN practice_media_bindings b ON b.media_asset_id=m.id JOIN practice_resource_versions v ON v.id=NEW.version_id JOIN practice_resources r ON r.id=v.resource_id WHERE m.id=NEW.sheet_media_asset_id AND b.path_program_id=r.path_program_id AND m.status='ready' AND m.delivery_class='PROTECTED_MEMBER' AND m.mime_type IN ('image/webp','image/png','image/jpeg'))
  OR (NEW.worksheet_media_asset_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM media_assets m JOIN practice_media_bindings b ON b.media_asset_id=m.id JOIN practice_resource_versions v ON v.id=NEW.version_id JOIN practice_resources r ON r.id=v.resource_id WHERE m.id=NEW.worksheet_media_asset_id AND b.path_program_id=r.path_program_id AND m.status='ready' AND m.delivery_class='PROTECTED_MEMBER' AND m.mime_type IN ('image/webp','image/png','image/jpeg')))
BEGIN SELECT RAISE(ABORT,'PRACTICE_MEDIA_INVALID'); END;

CREATE TRIGGER practice_page_media_update BEFORE UPDATE OF sheet_media_asset_id,worksheet_media_asset_id ON practice_pages WHEN
  NOT EXISTS(SELECT 1 FROM media_assets m JOIN practice_media_bindings b ON b.media_asset_id=m.id JOIN practice_resource_versions v ON v.id=NEW.version_id JOIN practice_resources r ON r.id=v.resource_id WHERE m.id=NEW.sheet_media_asset_id AND b.path_program_id=r.path_program_id AND m.status='ready' AND m.delivery_class='PROTECTED_MEMBER' AND m.mime_type IN ('image/webp','image/png','image/jpeg'))
  OR (NEW.worksheet_media_asset_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM media_assets m JOIN practice_media_bindings b ON b.media_asset_id=m.id JOIN practice_resource_versions v ON v.id=NEW.version_id JOIN practice_resources r ON r.id=v.resource_id WHERE m.id=NEW.worksheet_media_asset_id AND b.path_program_id=r.path_program_id AND m.status='ready' AND m.delivery_class='PROTECTED_MEMBER' AND m.mime_type IN ('image/webp','image/png','image/jpeg')))
BEGIN SELECT RAISE(ABORT,'PRACTICE_MEDIA_INVALID'); END;

CREATE TRIGGER practice_media_binding_update_guard BEFORE UPDATE ON practice_media_bindings
BEGIN SELECT RAISE(ABORT,'PRACTICE_MEDIA_INVALID'); END;
CREATE TRIGGER practice_media_binding_delete_guard BEFORE DELETE ON practice_media_bindings
BEGIN SELECT RAISE(ABORT,'PRACTICE_MEDIA_INVALID'); END;

CREATE TRIGGER practice_page_version_immutable BEFORE UPDATE OF version_id ON practice_pages WHEN NEW.version_id<>OLD.version_id
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;
CREATE TRIGGER practice_page_published_insert BEFORE INSERT ON practice_pages WHEN
  (SELECT status FROM practice_resource_versions WHERE id=NEW.version_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_page_published_update BEFORE UPDATE ON practice_pages WHEN
  (SELECT status FROM practice_resource_versions WHERE id=OLD.version_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_page_published_delete BEFORE DELETE ON practice_pages WHEN
  (SELECT status FROM practice_resource_versions WHERE id=OLD.version_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_publication_certificate_insert_guard BEFORE INSERT ON practice_publication_certificates WHEN NOT EXISTS(
  SELECT 1 FROM practice_resource_versions v WHERE v.id=NEW.version_id AND v.resource_id=NEW.resource_id AND v.status='DRAFT'
    AND v.revision=NEW.source_revision AND v.last_mutation_token=NEW.source_mutation_token
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISH_INVALID'); END;
CREATE TRIGGER practice_publication_certificate_update_guard BEFORE UPDATE ON practice_publication_certificates
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISH_INVALID'); END;
CREATE TRIGGER practice_publication_certificate_delete_guard BEFORE DELETE ON practice_publication_certificates WHEN
  (SELECT status FROM practice_resource_versions WHERE id=OLD.version_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_version_insert_guard BEFORE INSERT ON practice_resource_versions WHEN NEW.status<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISH_INVALID'); END;

CREATE TRIGGER practice_version_update_guard BEFORE UPDATE ON practice_resource_versions WHEN NOT (
  OLD.status='DRAFT'
  AND NEW.id=OLD.id AND NEW.resource_id=OLD.resource_id AND NEW.version_number=OLD.version_number
  AND NEW.format_definition=OLD.format_definition
  AND NEW.created_by_user_id=OLD.created_by_user_id AND NEW.created_at=OLD.created_at
  AND NEW.revision=OLD.revision+1
  AND NEW.last_mutation_token<>OLD.last_mutation_token
  AND (
    (NEW.status='DRAFT' AND NEW.published_at IS NULL AND NEW.published_by_user_id IS NULL
      AND NEW.publish_audit_event_id IS NULL AND NEW.publish_request_id IS NULL AND NEW.publish_environment IS NULL)
    OR
    (NEW.status='FROZEN'
      AND NEW.title=OLD.title
      AND NEW.published_at IS NOT NULL AND NEW.published_by_user_id IS NOT NULL
      AND NEW.publish_audit_event_id IS NOT NULL AND NEW.publish_request_id IS NOT NULL AND NEW.publish_environment IS NOT NULL
      AND EXISTS(SELECT 1 FROM practice_pages p WHERE p.version_id=OLD.id)
      AND (SELECT count(*) FROM practice_pages p WHERE p.version_id=OLD.id)=(SELECT max(page_order) FROM practice_pages p WHERE p.version_id=OLD.id)
      AND NOT EXISTS(
        SELECT 1 FROM practice_pages p
        LEFT JOIN media_assets s ON s.id=p.sheet_media_asset_id
        LEFT JOIN media_assets w ON w.id=p.worksheet_media_asset_id
        LEFT JOIN practice_media_bindings sb ON sb.media_asset_id=p.sheet_media_asset_id
        LEFT JOIN practice_media_bindings wb ON wb.media_asset_id=p.worksheet_media_asset_id
        WHERE p.version_id=OLD.id AND (
          s.id IS NULL OR s.status<>'ready' OR s.delivery_class<>'PROTECTED_MEMBER' OR s.mime_type NOT IN ('image/webp','image/png','image/jpeg')
          OR sb.media_asset_id IS NULL OR sb.path_program_id<>(SELECT path_program_id FROM practice_resources WHERE id=OLD.resource_id)
          OR (p.worksheet_media_asset_id IS NOT NULL AND (w.id IS NULL OR w.status<>'ready' OR w.delivery_class<>'PROTECTED_MEMBER' OR w.mime_type NOT IN ('image/webp','image/png','image/jpeg') OR wb.media_asset_id IS NULL OR wb.path_program_id<>(SELECT path_program_id FROM practice_resources WHERE id=OLD.resource_id)))
        )
      )
      AND EXISTS(
        SELECT 1 FROM practice_publication_certificates c WHERE c.version_id=OLD.id AND c.resource_id=OLD.resource_id
          AND c.source_revision=OLD.revision AND c.source_mutation_token=OLD.last_mutation_token
          AND c.published_at=NEW.published_at AND c.published_by_user_id=NEW.published_by_user_id
          AND c.request_id=NEW.publish_request_id AND c.audit_event_id=NEW.publish_audit_event_id
          AND c.environment=NEW.publish_environment
      )
    )
  )
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_version_publish_commit AFTER UPDATE OF status ON practice_resource_versions
WHEN OLD.status='DRAFT' AND NEW.status='FROZEN'
BEGIN
  INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
  VALUES(
    NEW.publish_audit_event_id,NEW.published_at,NEW.publish_request_id,'user',NEW.published_by_user_id,
    'PRACTICE_RESOURCE_PUBLISHED','practice_resource_version',NEW.id,'succeeded',NEW.publish_environment,
    json_object(
      'before',json_object('status','DRAFT','currentPublishedVersionId',(SELECT current_published_version_id FROM practice_resources WHERE id=NEW.resource_id)),
      'after',json_object('status','PUBLISHED','resourceId',NEW.resource_id,'versionNumber',NEW.version_number,'pageCount',(SELECT count(*) FROM practice_pages WHERE version_id=NEW.id),'currentPublishedVersionId',NEW.id)
    ),1
  );
  UPDATE practice_resources
  SET title=NEW.title,current_published_version_id=NEW.id,last_publish_token=NEW.last_mutation_token,revision=revision+1,updated_at=NEW.published_at
  WHERE id=NEW.resource_id;
END;

CREATE TRIGGER practice_version_delete_guard BEFORE DELETE ON practice_resource_versions
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_resource_update_guard BEFORE UPDATE ON practice_resources WHEN NOT (
  NEW.id=OLD.id
  AND NEW.path_program_id=OLD.path_program_id
  AND NEW.piano_repertoire_item_id=OLD.piano_repertoire_item_id
  AND NEW.family=OLD.family
  AND NEW.created_by_user_id=OLD.created_by_user_id
  AND NEW.created_at=OLD.created_at
  AND NEW.revision=OLD.revision+1
  AND NEW.current_published_version_id IS NOT NULL
  AND NEW.last_publish_token IS NOT NULL
  AND EXISTS(
    SELECT 1 FROM practice_resource_versions v
    JOIN audit_events a ON a.id=v.publish_audit_event_id
    WHERE v.id=NEW.current_published_version_id
      AND v.resource_id=NEW.id AND v.status='FROZEN'
      AND v.last_mutation_token=NEW.last_publish_token
      AND v.title=NEW.title AND v.published_at=NEW.updated_at
      AND a.action='PRACTICE_RESOURCE_PUBLISHED'
      AND a.subject_type='practice_resource_version' AND a.subject_id=v.id
      AND a.request_id=v.publish_request_id AND a.environment=v.publish_environment
  )
  AND (
    OLD.current_published_version_id IS NULL
    OR (SELECT version_number FROM practice_resource_versions WHERE id=NEW.current_published_version_id)
       > (SELECT version_number FROM practice_resource_versions WHERE id=OLD.current_published_version_id)
  )
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISH_INVALID'); END;

CREATE TRIGGER practice_resource_delete_guard BEFORE DELETE ON practice_resources
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_media_reference_update
BEFORE UPDATE OF provider,bucket,object_key,mime_type,byte_size,width,height,checksum_sha256,status,delivery_class ON media_assets
WHEN EXISTS(
  SELECT 1 FROM practice_pages p
  JOIN practice_resource_versions v ON v.id=p.version_id
  WHERE v.status='FROZEN' AND (p.sheet_media_asset_id=OLD.id OR p.worksheet_media_asset_id=OLD.id)
) AND (
  NEW.provider IS NOT OLD.provider OR NEW.bucket IS NOT OLD.bucket OR NEW.object_key IS NOT OLD.object_key
  OR NEW.mime_type IS NOT OLD.mime_type OR NEW.byte_size IS NOT OLD.byte_size
  OR NEW.width IS NOT OLD.width OR NEW.height IS NOT OLD.height OR NEW.checksum_sha256 IS NOT OLD.checksum_sha256
  OR NEW.status IS NOT OLD.status OR NEW.delivery_class IS NOT OLD.delivery_class
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_MEDIA_INVALID'); END;
