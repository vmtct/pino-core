-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE learning_syllabi (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  owner_type TEXT NOT NULL CHECK (owner_type IN ('HOUSE_PATH','TOPPI_PROGRAM')),
  owner_id TEXT NOT NULL CHECK (length(owner_id)=36 AND lower(owner_id)=owner_id AND substr(owner_id,15,1)='7'),
  code TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 64 AND code=lower(trim(code)) AND code NOT GLOB '*[^a-z0-9_-]*'),
  lifecycle TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (lifecycle IN ('ACTIVE','ARCHIVED')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision>=1),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  archived_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  archived_at TEXT,
  archive_reason TEXT CHECK (archive_reason IS NULL OR length(trim(archive_reason)) BETWEEN 1 AND 500),
  UNIQUE(owner_type,owner_id,code),
  CHECK ((lifecycle='ACTIVE' AND archived_by_user_id IS NULL AND archived_at IS NULL AND archive_reason IS NULL)
    OR (lifecycle='ARCHIVED' AND archived_by_user_id IS NOT NULL AND archived_at IS NOT NULL AND archive_reason IS NOT NULL))
);
CREATE INDEX idx_learning_syllabi_owner ON learning_syllabi(owner_type,owner_id,lifecycle,code,id);
CREATE TABLE learning_syllabus_versions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  syllabus_id TEXT NOT NULL REFERENCES learning_syllabi(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number>=1),
  state TEXT NOT NULL CHECK (state IN ('DRAFT','PUBLISHED')),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  short_description TEXT CHECK (short_description IS NULL OR length(short_description)<=500),
  public_description TEXT CHECK (public_description IS NULL OR length(public_description)<=4000),
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json) AND json_type(tags_json)='array' AND json_array_length(tags_json)<=20 AND length(tags_json)<=2000),
  thumbnail_media_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  cover_media_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  source_type TEXT CHECK (source_type IS NULL OR length(trim(source_type)) BETWEEN 1 AND 64),
  source_ref TEXT CHECK (source_ref IS NULL OR length(trim(source_ref)) BETWEEN 1 AND 500),
  provenance_json TEXT CHECK (provenance_json IS NULL OR (json_valid(provenance_json) AND json_type(provenance_json)='object' AND length(provenance_json)<=4000)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision>=1),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  published_at TEXT,
  UNIQUE(syllabus_id,version_number),
  CHECK ((state='DRAFT' AND published_by_user_id IS NULL AND published_at IS NULL)
    OR (state='PUBLISHED' AND published_by_user_id IS NOT NULL AND published_at IS NOT NULL))
);
CREATE UNIQUE INDEX idx_learning_syllabus_one_draft ON learning_syllabus_versions(syllabus_id) WHERE state='DRAFT';
CREATE INDEX idx_learning_syllabus_version_history ON learning_syllabus_versions(syllabus_id,version_number DESC,id);
CREATE TRIGGER learning_syllabus_house_owner_insert_guard BEFORE INSERT ON learning_syllabi
WHEN NEW.owner_type='HOUSE_PATH' AND NOT EXISTS (SELECT 1 FROM path_programs WHERE id=NEW.owner_id AND status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SYLLABUS_OWNER_INVALID'); END;
CREATE TRIGGER learning_syllabus_identity_immutable BEFORE UPDATE OF owner_type,owner_id,code,created_by_user_id,created_at ON learning_syllabi
BEGIN SELECT RAISE(ABORT,'SYLLABUS_CROSS_OWNER_DENIED'); END;
CREATE TRIGGER learning_syllabus_archived_immutable BEFORE UPDATE ON learning_syllabi WHEN OLD.lifecycle='ARCHIVED'
BEGIN SELECT RAISE(ABORT,'SYLLABUS_ARCHIVED'); END;
CREATE TRIGGER learning_syllabus_archive_transition BEFORE UPDATE OF lifecycle ON learning_syllabi
WHEN NOT (OLD.lifecycle='ACTIVE' AND NEW.lifecycle='ARCHIVED')
BEGIN SELECT RAISE(ABORT,'SYLLABUS_ARCHIVED'); END;
CREATE TRIGGER learning_syllabus_delete_guard BEFORE DELETE ON learning_syllabi
BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER learning_syllabus_version_parent_guard BEFORE INSERT ON learning_syllabus_versions
WHEN NOT EXISTS (SELECT 1 FROM learning_syllabi WHERE id=NEW.syllabus_id AND lifecycle='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SYLLABUS_ARCHIVED'); END;
CREATE TRIGGER learning_syllabus_version_sequence_guard BEFORE INSERT ON learning_syllabus_versions
WHEN NEW.version_number <> COALESCE((SELECT MAX(version_number)+1 FROM learning_syllabus_versions WHERE syllabus_id=NEW.syllabus_id),1)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_DRAFT_CONFLICT'); END;
CREATE TRIGGER learning_syllabus_version_media_insert_guard BEFORE INSERT ON learning_syllabus_versions
WHEN (NEW.thumbnail_media_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_assets WHERE id=NEW.thumbnail_media_id AND status='ready' AND delivery_class='PUBLIC'))
  OR (NEW.cover_media_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_assets WHERE id=NEW.cover_media_id AND status='ready' AND delivery_class='PUBLIC'))
BEGIN SELECT RAISE(ABORT,'SYLLABUS_MEDIA_UNAVAILABLE'); END;
CREATE TRIGGER learning_syllabus_version_media_update_guard BEFORE UPDATE OF thumbnail_media_id,cover_media_id ON learning_syllabus_versions
WHEN (NEW.thumbnail_media_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_assets WHERE id=NEW.thumbnail_media_id AND status='ready' AND delivery_class='PUBLIC'))
  OR (NEW.cover_media_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_assets WHERE id=NEW.cover_media_id AND status='ready' AND delivery_class='PUBLIC'))
BEGIN SELECT RAISE(ABORT,'SYLLABUS_MEDIA_UNAVAILABLE'); END;
CREATE TRIGGER learning_syllabus_published_immutable BEFORE UPDATE ON learning_syllabus_versions WHEN OLD.state='PUBLISHED'
BEGIN SELECT RAISE(ABORT,'SYLLABUS_PUBLISHED_IMMUTABLE'); END;
CREATE TRIGGER learning_syllabus_version_identity_immutable BEFORE UPDATE OF id,syllabus_id,version_number,created_by_user_id,created_at ON learning_syllabus_versions
BEGIN SELECT RAISE(ABORT,'SYLLABUS_PUBLISHED_IMMUTABLE'); END;
CREATE TRIGGER learning_syllabus_version_delete_guard BEFORE DELETE ON learning_syllabus_versions
BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER learning_syllabus_media_reference_guard BEFORE UPDATE OF status,delivery_class ON media_assets
WHEN (NEW.status<>'ready' OR NEW.delivery_class<>'PUBLIC') AND (
  EXISTS(SELECT 1 FROM learning_syllabus_versions WHERE thumbnail_media_id=OLD.id)
  OR EXISTS(SELECT 1 FROM learning_syllabus_versions WHERE cover_media_id=OLD.id)
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_MEDIA_UNAVAILABLE'); END;
