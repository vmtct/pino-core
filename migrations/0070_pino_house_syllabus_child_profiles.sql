-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
CREATE TABLE piano_syllabus_profiles (
  syllabus_version_id TEXT PRIMARY KEY NOT NULL REFERENCES learning_syllabus_versions(id) ON DELETE RESTRICT,
  practice_resource_id TEXT NOT NULL REFERENCES practice_resources(id) ON DELETE RESTRICT,
  practice_resource_version_id TEXT NOT NULL REFERENCES practice_resource_versions(id) ON DELETE RESTRICT,
  practice_page_id TEXT NOT NULL REFERENCES practice_pages(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  updated_at TEXT NOT NULL
);
CREATE TRIGGER piano_syllabus_profile_insert_guard BEFORE INSERT ON piano_syllabus_profiles WHEN NOT EXISTS(
  SELECT 1 FROM learning_syllabus_profile_attachments a JOIN learning_syllabus_versions v ON v.id=a.syllabus_version_id
  WHERE a.syllabus_version_id=NEW.syllabus_version_id AND a.profile_kind='PIANOHOUSE' AND a.state='DRAFT' AND v.state='DRAFT'
) BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_KIND_MISMATCH'); END;
CREATE TRIGGER piano_syllabus_profile_update_guard BEFORE UPDATE ON piano_syllabus_profiles WHEN NOT EXISTS(SELECT 1 FROM learning_syllabus_profile_attachments WHERE syllabus_version_id=OLD.syllabus_version_id AND state='DRAFT') BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_PUBLISHED_IMMUTABLE'); END;
CREATE TRIGGER piano_syllabus_profile_delete_guard BEFORE DELETE ON piano_syllabus_profiles BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;

CREATE TABLE art_syllabus_profiles (
  syllabus_version_id TEXT PRIMARY KEY NOT NULL REFERENCES learning_syllabus_versions(id) ON DELETE RESTRICT,
  rich_content_json TEXT NOT NULL,
  tool_tags_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  mutation_token TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE art_syllabus_profile_worksheets (
  syllabus_version_id TEXT NOT NULL REFERENCES art_syllabus_profiles(syllabus_version_id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position>0),
  media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  mutation_token TEXT NOT NULL,
  PRIMARY KEY(syllabus_version_id,position),
  UNIQUE(syllabus_version_id,media_asset_id)
);
CREATE TRIGGER art_syllabus_profile_insert_guard BEFORE INSERT ON art_syllabus_profiles WHEN NOT EXISTS(
  SELECT 1 FROM learning_syllabus_profile_attachments a JOIN learning_syllabus_versions v ON v.id=a.syllabus_version_id
  WHERE a.syllabus_version_id=NEW.syllabus_version_id AND a.profile_kind='ARTCHITECT' AND a.state='DRAFT' AND v.state='DRAFT'
) BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_KIND_MISMATCH'); END;
CREATE TRIGGER art_syllabus_profile_update_guard BEFORE UPDATE ON art_syllabus_profiles WHEN NOT EXISTS(SELECT 1 FROM learning_syllabus_profile_attachments WHERE syllabus_version_id=OLD.syllabus_version_id AND state='DRAFT') BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_PUBLISHED_IMMUTABLE'); END;
CREATE TRIGGER art_syllabus_profile_delete_guard BEFORE DELETE ON art_syllabus_profiles BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER art_syllabus_worksheet_insert_guard BEFORE INSERT ON art_syllabus_profile_worksheets WHEN NOT EXISTS(SELECT 1 FROM learning_syllabus_profile_attachments a JOIN art_syllabus_profiles p ON p.syllabus_version_id=a.syllabus_version_id WHERE a.syllabus_version_id=NEW.syllabus_version_id AND a.profile_kind='ARTCHITECT' AND a.state='DRAFT' AND p.mutation_token=NEW.mutation_token) BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_STALE_REVISION'); END;
CREATE TRIGGER art_syllabus_worksheet_update_guard BEFORE UPDATE ON art_syllabus_profile_worksheets BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER art_syllabus_worksheet_delete_guard BEFORE DELETE ON art_syllabus_profile_worksheets WHEN NOT EXISTS(SELECT 1 FROM learning_syllabus_profile_attachments WHERE syllabus_version_id=OLD.syllabus_version_id AND state='DRAFT') BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_PUBLISHED_IMMUTABLE'); END;

CREATE TABLE little_piner_syllabus_profiles (
  syllabus_version_id TEXT PRIMARY KEY NOT NULL REFERENCES learning_syllabus_versions(id) ON DELETE RESTRICT,
  rich_content_json TEXT NOT NULL,
  tool_tags_json TEXT NOT NULL,
  practice_resource_id TEXT NOT NULL REFERENCES practice_resources(id) ON DELETE RESTRICT,
  practice_resource_version_id TEXT NOT NULL REFERENCES practice_resource_versions(id) ON DELETE RESTRICT,
  practice_page_id TEXT NOT NULL REFERENCES practice_pages(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  mutation_token TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE little_piner_syllabus_profile_worksheets (
  syllabus_version_id TEXT NOT NULL REFERENCES little_piner_syllabus_profiles(syllabus_version_id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position>0),
  media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  mutation_token TEXT NOT NULL,
  PRIMARY KEY(syllabus_version_id,position),
  UNIQUE(syllabus_version_id,media_asset_id)
);
CREATE TRIGGER little_piner_syllabus_profile_insert_guard BEFORE INSERT ON little_piner_syllabus_profiles WHEN NOT EXISTS(
  SELECT 1 FROM learning_syllabus_profile_attachments a JOIN learning_syllabus_versions v ON v.id=a.syllabus_version_id
  WHERE a.syllabus_version_id=NEW.syllabus_version_id AND a.profile_kind='LITTLE_PINER' AND a.state='DRAFT' AND v.state='DRAFT'
) BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_KIND_MISMATCH'); END;
CREATE TRIGGER little_piner_syllabus_profile_update_guard BEFORE UPDATE ON little_piner_syllabus_profiles WHEN NOT EXISTS(SELECT 1 FROM learning_syllabus_profile_attachments WHERE syllabus_version_id=OLD.syllabus_version_id AND state='DRAFT') BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_PUBLISHED_IMMUTABLE'); END;
CREATE TRIGGER little_piner_syllabus_profile_delete_guard BEFORE DELETE ON little_piner_syllabus_profiles BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER little_piner_worksheet_insert_guard BEFORE INSERT ON little_piner_syllabus_profile_worksheets WHEN NOT EXISTS(SELECT 1 FROM learning_syllabus_profile_attachments a JOIN little_piner_syllabus_profiles p ON p.syllabus_version_id=a.syllabus_version_id WHERE a.syllabus_version_id=NEW.syllabus_version_id AND a.profile_kind='LITTLE_PINER' AND a.state='DRAFT' AND p.mutation_token=NEW.mutation_token) BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_STALE_REVISION'); END;
CREATE TRIGGER little_piner_worksheet_update_guard BEFORE UPDATE ON little_piner_syllabus_profile_worksheets BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER little_piner_worksheet_delete_guard BEFORE DELETE ON little_piner_syllabus_profile_worksheets WHEN NOT EXISTS(SELECT 1 FROM learning_syllabus_profile_attachments WHERE syllabus_version_id=OLD.syllabus_version_id AND state='DRAFT') BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_PUBLISHED_IMMUTABLE'); END;
