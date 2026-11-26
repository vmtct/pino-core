-- PAP-2400 HO Editorial versioned submission history — UNNUMBERED rehearsal only.
-- Not admitted for deployment. No parent lifecycle or authorization changes.
-- Rebuild only the four immutable MIG0206 submission tables; preserve all history.
DROP TRIGGER piner_post_submit_snapshot;
DROP TRIGGER piner_post_submission_no_update;
DROP TRIGGER piner_post_submission_no_delete;
DROP TRIGGER piner_post_submission_media_no_update;
DROP TRIGGER piner_post_submission_media_no_delete;
DROP TRIGGER piner_post_submission_insert_guard;
DROP TRIGGER piner_post_submission_media_insert_guard;
DROP TRIGGER piner_post_submit_diary_claim_snapshot;
DROP TRIGGER piner_post_submit_diary_media_snapshot;
DROP TRIGGER piner_post_submission_diaries_insert_guard;
DROP TRIGGER piner_post_submission_diary_media_insert_guard;
DROP TRIGGER piner_post_submission_diaries_no_update;
DROP TRIGGER piner_post_submission_diaries_no_delete;
DROP TRIGGER piner_post_submission_diary_media_no_update;
DROP TRIGGER piner_post_submission_diary_media_no_delete;
DROP TRIGGER piner_post_pending_media_no_archive;

ALTER TABLE piner_post_submissions RENAME TO legacy_2400_submissions;
ALTER TABLE piner_post_submission_media RENAME TO legacy_2400_media;
ALTER TABLE piner_post_submission_diaries RENAME TO legacy_2400_diaries;
ALTER TABLE piner_post_submission_diary_media RENAME TO legacy_2400_diary_media;

CREATE TABLE piner_post_submissions (
 post_id TEXT NOT NULL REFERENCES piner_post_drafts(id) ON DELETE RESTRICT,
 submitted_version INTEGER NOT NULL CHECK(typeof(submitted_version)='integer' AND submitted_version>=2),
 caption TEXT NOT NULL CHECK(length(trim(caption))>0 AND length(caption)<=2000),
 submitted_at TEXT NOT NULL,
 submitted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 audit_event_id TEXT NOT NULL UNIQUE,
 PRIMARY KEY(post_id,submitted_version)
);
CREATE TABLE piner_post_submission_media (
 post_id TEXT NOT NULL,
 submitted_version INTEGER NOT NULL,
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 5),
 attachment_id TEXT NOT NULL REFERENCES piner_post_attachments(id) ON DELETE RESTRICT,
 attachment_version INTEGER NOT NULL CHECK(attachment_version>=2),
 media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
 PRIMARY KEY(post_id,submitted_version,position),
 UNIQUE(post_id,submitted_version,attachment_id),
 FOREIGN KEY(post_id,submitted_version) REFERENCES piner_post_submissions(post_id,submitted_version) ON DELETE RESTRICT
);
CREATE TABLE piner_post_submission_diaries (
 post_id TEXT NOT NULL,
 submitted_version INTEGER NOT NULL,
 claim_id TEXT NOT NULL REFERENCES piner_post_diary_claims(id) ON DELETE RESTRICT,
 diary_id TEXT NOT NULL REFERENCES learning_path_diaries(id) ON DELETE RESTRICT,
 PRIMARY KEY(post_id,submitted_version,claim_id),
 UNIQUE(post_id,submitted_version,diary_id),
 FOREIGN KEY(post_id,submitted_version) REFERENCES piner_post_submissions(post_id,submitted_version) ON DELETE RESTRICT
);
CREATE TABLE piner_post_submission_diary_media (
 post_id TEXT NOT NULL,
 submitted_version INTEGER NOT NULL,
 position INTEGER NOT NULL,
 attachment_id TEXT NOT NULL REFERENCES piner_post_attachment_diary_provenance(attachment_id) ON DELETE RESTRICT,
 claim_id TEXT NOT NULL,
 evidence_id TEXT NOT NULL REFERENCES learning_path_diary_private_evidence(id) ON DELETE RESTRICT,
 transform TEXT NOT NULL CHECK(transform IN ('RAW','RETOUCHED')),
 source_checksum_sha256 TEXT NOT NULL CHECK(length(source_checksum_sha256)=64),
 PRIMARY KEY(post_id,submitted_version,position),
 FOREIGN KEY(post_id,submitted_version,position) REFERENCES piner_post_submission_media(post_id,submitted_version,position) ON DELETE RESTRICT,
 FOREIGN KEY(post_id,submitted_version,claim_id) REFERENCES piner_post_submission_diaries(post_id,submitted_version,claim_id) ON DELETE RESTRICT
);
INSERT INTO piner_post_submissions SELECT post_id,submitted_version,caption,submitted_at,submitted_by_user_id,audit_event_id FROM legacy_2400_submissions;
INSERT INTO piner_post_submission_media SELECT m.post_id,s.submitted_version,m.position,m.attachment_id,m.attachment_version,m.media_asset_id
 FROM legacy_2400_media m JOIN legacy_2400_submissions s ON s.post_id=m.post_id;
INSERT INTO piner_post_submission_diaries SELECT d.post_id,s.submitted_version,d.claim_id,d.diary_id
 FROM legacy_2400_diaries d JOIN legacy_2400_submissions s ON s.post_id=d.post_id;
INSERT INTO piner_post_submission_diary_media SELECT d.post_id,s.submitted_version,d.position,d.attachment_id,d.claim_id,d.evidence_id,d.transform,d.source_checksum_sha256
 FROM legacy_2400_diary_media d JOIN legacy_2400_submissions s ON s.post_id=d.post_id;
DROP TABLE legacy_2400_diary_media;
DROP TABLE legacy_2400_diaries;
DROP TABLE legacy_2400_media;
DROP TABLE legacy_2400_submissions;

CREATE TRIGGER piner_post_submit_snapshot AFTER UPDATE OF status ON piner_post_drafts
WHEN OLD.status='DRAFT' AND NEW.status='PENDING_APPROVAL'
BEGIN
 INSERT INTO piner_post_submissions VALUES(NEW.id,NEW.version,NEW.caption,NEW.updated_at,NEW.updated_by_user_id,NEW.last_audit_event_id);
 INSERT INTO piner_post_submission_media
 SELECT NEW.id,NEW.version,CAST(j.key AS INTEGER)+1,a.id,a.version,a.media_asset_id
 FROM json_each(NEW.submission_order_json) j JOIN piner_post_attachments a ON a.id=j.value
 WHERE a.post_id=NEW.id AND a.state='READY';
END;
CREATE TRIGGER piner_post_submission_insert_guard BEFORE INSERT ON piner_post_submissions
WHEN NOT EXISTS(SELECT 1 FROM piner_post_drafts p WHERE p.id=NEW.post_id AND p.status='PENDING_APPROVAL'
 AND p.version=NEW.submitted_version AND p.caption=NEW.caption AND p.updated_at=NEW.submitted_at
 AND p.updated_by_user_id=NEW.submitted_by_user_id AND p.last_audit_event_id=NEW.audit_event_id)
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_INVALID'); END;
CREATE TRIGGER piner_post_submission_media_insert_guard BEFORE INSERT ON piner_post_submission_media
WHEN NOT EXISTS(SELECT 1 FROM piner_post_submissions s JOIN piner_post_attachments a ON a.post_id=s.post_id
 WHERE s.post_id=NEW.post_id AND s.submitted_version=NEW.submitted_version AND a.id=NEW.attachment_id AND a.state='READY'
 AND a.version=NEW.attachment_version AND a.media_asset_id=NEW.media_asset_id
 AND EXISTS(SELECT 1 FROM piner_post_drafts p JOIN json_each(p.submission_order_json) j
  WHERE p.id=s.post_id AND p.status='PENDING_APPROVAL' AND p.version=s.submitted_version
  AND j.value=a.id AND CAST(j.key AS INTEGER)+1=NEW.position))
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_MEDIA_INVALID'); END;
CREATE TRIGGER piner_post_submit_diary_claim_snapshot AFTER INSERT ON piner_post_submissions
BEGIN
 INSERT INTO piner_post_submission_diaries SELECT NEW.post_id,NEW.submitted_version,c.id,c.diary_id
 FROM piner_post_diary_claims c WHERE c.post_id=NEW.post_id AND c.state='ACTIVE';
END;
CREATE TRIGGER piner_post_submit_diary_media_snapshot AFTER INSERT ON piner_post_submission_media
BEGIN
 INSERT INTO piner_post_submission_diary_media SELECT NEW.post_id,NEW.submitted_version,NEW.position,l.attachment_id,l.claim_id,l.evidence_id,l.transform,l.source_checksum_sha256
 FROM piner_post_attachment_diary_provenance l WHERE l.attachment_id=NEW.attachment_id;
END;
CREATE TRIGGER piner_post_submission_diaries_insert_guard BEFORE INSERT ON piner_post_submission_diaries
WHEN NOT EXISTS(SELECT 1 FROM piner_post_submissions s JOIN piner_post_drafts p ON p.id=s.post_id
 JOIN piner_post_diary_claims c ON c.post_id=p.id AND c.id=NEW.claim_id
 WHERE p.id=NEW.post_id AND s.submitted_version=NEW.submitted_version AND p.status='PENDING_APPROVAL'
 AND p.version=s.submitted_version AND c.state='ACTIVE' AND c.diary_id=NEW.diary_id)
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_INVALID'); END;
CREATE TRIGGER piner_post_submission_diary_media_insert_guard BEFORE INSERT ON piner_post_submission_diary_media
WHEN NOT EXISTS(SELECT 1 FROM piner_post_submission_media m
 JOIN piner_post_drafts p ON p.id=m.post_id AND p.status='PENDING_APPROVAL' AND p.version=m.submitted_version
 JOIN piner_post_attachment_diary_provenance l ON l.attachment_id=m.attachment_id
 WHERE m.post_id=NEW.post_id AND m.submitted_version=NEW.submitted_version AND m.position=NEW.position AND m.attachment_id=NEW.attachment_id
 AND l.claim_id=NEW.claim_id AND l.evidence_id=NEW.evidence_id AND l.transform=NEW.transform AND l.source_checksum_sha256=NEW.source_checksum_sha256)
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_INVALID'); END;
CREATE TRIGGER piner_post_submission_no_update BEFORE UPDATE ON piner_post_submissions
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_no_delete BEFORE DELETE ON piner_post_submissions
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_media_no_update BEFORE UPDATE ON piner_post_submission_media
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_media_no_delete BEFORE DELETE ON piner_post_submission_media
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_diaries_no_update BEFORE UPDATE ON piner_post_submission_diaries
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_diaries_no_delete BEFORE DELETE ON piner_post_submission_diaries
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_diary_media_no_update BEFORE UPDATE ON piner_post_submission_diary_media
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_diary_media_no_delete BEFORE DELETE ON piner_post_submission_diary_media
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_pending_media_no_archive BEFORE UPDATE OF status ON media_assets
WHEN NEW.status<>'ready' AND EXISTS(SELECT 1 FROM piner_post_submission_media m
 JOIN piner_post_drafts p ON p.id=m.post_id AND p.version=m.submitted_version
 WHERE m.media_asset_id=OLD.id AND p.status='PENDING_APPROVAL')
BEGIN SELECT RAISE(ABORT,'PINER_POST_PENDING_MEDIA_IMMUTABLE'); END;
