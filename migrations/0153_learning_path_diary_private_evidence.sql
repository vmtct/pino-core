-- PAP-724: append-only private Diary media receipts, never public media assets.
-- Source-only schema. A receipt is not confirmed until R2 object metadata is checked.
CREATE TABLE learning_path_diary_private_evidence (
 id TEXT PRIMARY KEY NOT NULL,
 diary_id TEXT NOT NULL REFERENCES learning_path_diaries(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL,
 object_key TEXT NOT NULL UNIQUE CHECK(
  substr(object_key,1,length('learning/path-diaries/'||diary_id||'/'))=
   'learning/path-diaries/'||diary_id||'/'),
 bucket_identity TEXT NOT NULL,
 mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp')),
 byte_size INTEGER NOT NULL CHECK(byte_size BETWEEN 1 AND 10485760),
 object_etag TEXT NOT NULL CHECK(length(object_etag)>0),
 object_version TEXT NOT NULL CHECK(length(object_version)>0),
 checksum_sha256 TEXT NOT NULL CHECK(length(checksum_sha256)=64 AND checksum_sha256 NOT GLOB '*[^0-9a-f]*'),
 confirmed_at TEXT NOT NULL,
 confirmed_by_user_id TEXT NOT NULL,
 created_at TEXT NOT NULL,
 UNIQUE(diary_id,object_key)
);
CREATE INDEX idx_learning_path_diary_private_evidence_diary
 ON learning_path_diary_private_evidence(diary_id,confirmed_at);
CREATE TRIGGER learning_path_diary_private_evidence_no_update
 BEFORE UPDATE ON learning_path_diary_private_evidence
 BEGIN SELECT RAISE(ABORT,'PATH_DIARY_EVIDENCE_IMMUTABLE'); END;
CREATE TRIGGER learning_path_diary_private_evidence_no_delete
 BEFORE DELETE ON learning_path_diary_private_evidence
 BEGIN SELECT RAISE(ABORT,'PATH_DIARY_EVIDENCE_DELETE_DENIED'); END;
CREATE TRIGGER learning_path_diary_private_evidence_parent_guard
 BEFORE INSERT ON learning_path_diary_private_evidence
 BEGIN
 SELECT RAISE(ABORT,'PATH_DIARY_EVIDENCE_SCOPE') WHERE NOT EXISTS(
 SELECT 1 FROM learning_path_diaries d WHERE d.id=NEW.diary_id
 AND d.center_id=NEW.center_id AND d.status='REGISTERED');
 END;
