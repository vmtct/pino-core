-- PAP-2380 / PNR-APP-HUB. UNNUMBERED draft; do not deploy or allocate ordinal.
-- Rebuild canonical 0200 tables without backfill or invented history.
DROP TRIGGER piner_post_draft_subject_insert;
DROP TRIGGER piner_post_draft_immutable_scope;
DROP TRIGGER piner_post_attachment_reserve;
DROP TRIGGER piner_post_attachment_transition;
DROP TRIGGER piner_post_attachment_no_delete;
DROP TRIGGER piner_post_attachment_receipt_scope;
DROP TRIGGER piner_post_media_namespace_insert;
DROP TRIGGER piner_post_media_namespace_update;
DROP INDEX idx_piner_post_drafts_center_id;
DROP INDEX idx_piner_post_attachment_scope;
ALTER TABLE piner_post_drafts RENAME TO legacy_piner_post_drafts;
ALTER TABLE piner_post_draft_receipts RENAME TO legacy_piner_post_draft_receipts;
ALTER TABLE piner_post_attachments RENAME TO legacy_piner_post_attachments;
ALTER TABLE piner_post_attachment_receipts RENAME TO legacy_piner_post_attachment_receipts;
-- PAP-2133 / PNR-APP-HUB: additive private Draft schema; no grants or runtime media admission.
-- Draft-only; no public, member or media access.
CREATE TABLE piner_post_drafts (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 student_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 caption TEXT NOT NULL DEFAULT '' CHECK(length(caption)<=2000),
 status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','PENDING_APPROVAL')),
 publisher TEXT NOT NULL DEFAULT 'PINO Afterschool' CHECK(publisher IN ('PINO Afterschool','MyTime by PINO')),
 subject_person_id TEXT REFERENCES persons(id) ON DELETE RESTRICT,
 program_key TEXT NOT NULL DEFAULT 'AFTERSCHOOL' CHECK(program_key IN ('AFTERSCHOOL','MYTIME')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at TEXT NOT NULL,
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_at TEXT NOT NULL,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 last_audit_event_id TEXT NOT NULL UNIQUE,
 submission_order_json TEXT,
 CHECK((status='DRAFT' AND submission_order_json IS NULL) OR
       (status='PENDING_APPROVAL' AND submission_order_json IS NOT NULL AND json_valid(submission_order_json))),
 CHECK((program_key='AFTERSCHOOL' AND student_id IS NOT NULL AND publisher='PINO Afterschool') OR
       (program_key='MYTIME' AND student_id IS NULL AND subject_person_id IS NOT NULL AND publisher='MyTime by PINO'))
);
CREATE INDEX idx_piner_post_drafts_center_id ON piner_post_drafts(center_id,id DESC);
CREATE TABLE piner_post_draft_receipts (
 actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('CREATE','EDIT','SUBMIT')),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 post_id TEXT NOT NULL REFERENCES piner_post_drafts(id) ON DELETE RESTRICT,
 committed_version INTEGER NOT NULL CHECK(committed_version>=1),
 PRIMARY KEY(actor_id,center_id,action,key_hash)
);


-- PAP-2173 / PNR-APP-HUB. Private Post attachments and exclusive canonical media namespace.
CREATE TABLE piner_post_attachments (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 post_id TEXT NOT NULL REFERENCES piner_post_drafts(id) ON DELETE RESTRICT,
 student_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 bucket TEXT NOT NULL CHECK(length(bucket) BETWEEN 3 AND 64),
 object_key TEXT NOT NULL CHECK(object_key='piner/posts/'||id),
 mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp')),
 byte_size INTEGER NOT NULL CHECK(typeof(byte_size)='integer' AND byte_size BETWEEN 1 AND 5242880),
 checksum_sha256 TEXT NOT NULL CHECK(length(checksum_sha256)=64 AND checksum_sha256 NOT GLOB '*[^0-9a-f]*'),
 state TEXT NOT NULL CHECK(state IN ('RESERVED','READY','REVOKED')),
 media_asset_id TEXT UNIQUE REFERENCES media_assets(id) ON DELETE RESTRICT,
 storage_etag TEXT,
 storage_version TEXT,
 created_at TEXT NOT NULL,
 expires_at TEXT NOT NULL CHECK(expires_at>created_at),
 updated_at TEXT NOT NULL,
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>=1),
 post_version INTEGER NOT NULL CHECK(typeof(post_version)='integer' AND post_version>=2),
 last_audit_event_id TEXT NOT NULL UNIQUE,
 UNIQUE(bucket,object_key),
 CHECK((media_asset_id IS NULL AND storage_etag IS NULL AND storage_version IS NULL)
 OR (media_asset_id IS NOT NULL AND storage_etag IS NOT NULL AND storage_version IS NOT NULL AND length(storage_etag)>0 AND length(storage_version)>0 AND state<>'RESERVED')),
 CHECK(state<>'READY' OR media_asset_id IS NOT NULL)
);
CREATE INDEX idx_piner_post_attachment_scope ON piner_post_attachments(post_id,state);



CREATE TABLE piner_post_attachment_receipts (
 actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 post_id TEXT NOT NULL REFERENCES piner_post_drafts(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('RESERVE','CONFIRM','REVOKE')),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64 AND key_hash NOT GLOB '*[^0-9a-f]*'),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
 attachment_id TEXT NOT NULL REFERENCES piner_post_attachments(id) ON DELETE RESTRICT,
 committed_post_version INTEGER NOT NULL CHECK(committed_post_version>=2),
 committed_attachment_version INTEGER NOT NULL CHECK(committed_attachment_version>=1),
 PRIMARY KEY(actor_id,center_id,post_id,action,key_hash)
);


-- Post object namespace is permanently reserved to this lifecycle. A late put
-- cannot acquire canonical metadata after its reservation becomes terminal.




INSERT INTO piner_post_drafts SELECT *,NULL FROM legacy_piner_post_drafts;
INSERT INTO piner_post_draft_receipts (actor_id, center_id, action, key_hash, fingerprint, post_id, committed_version) SELECT actor_id, center_id, action, key_hash, fingerprint, post_id, committed_version FROM legacy_piner_post_draft_receipts;
INSERT INTO piner_post_attachments (id, post_id, student_id, center_id, bucket, object_key, mime_type, byte_size, checksum_sha256, state, media_asset_id, storage_etag, storage_version, created_at, expires_at, updated_at, created_by_user_id, updated_by_user_id, version, post_version, last_audit_event_id) SELECT id, post_id, student_id, center_id, bucket, object_key, mime_type, byte_size, checksum_sha256, state, media_asset_id, storage_etag, storage_version, created_at, expires_at, updated_at, created_by_user_id, updated_by_user_id, version, post_version, last_audit_event_id FROM legacy_piner_post_attachments;
INSERT INTO piner_post_attachment_receipts (actor_id, center_id, post_id, action, key_hash, fingerprint, attachment_id, committed_post_version, committed_attachment_version) SELECT actor_id, center_id, post_id, action, key_hash, fingerprint, attachment_id, committed_post_version, committed_attachment_version FROM legacy_piner_post_attachment_receipts;
DROP TABLE legacy_piner_post_attachment_receipts;
DROP TABLE legacy_piner_post_attachments;
DROP TABLE legacy_piner_post_draft_receipts;
DROP TABLE legacy_piner_post_drafts;
CREATE TRIGGER piner_post_draft_immutable_scope
BEFORE UPDATE ON piner_post_drafts
WHEN NEW.id<>OLD.id OR NEW.student_id IS NOT OLD.student_id OR NEW.center_id<>OLD.center_id
 OR NEW.subject_person_id IS NOT OLD.subject_person_id OR NEW.program_key<>OLD.program_key OR NEW.publisher<>OLD.publisher OR OLD.status<>'DRAFT' OR (NEW.status='PENDING_APPROVAL' AND NEW.caption<>OLD.caption) OR NEW.created_at<>OLD.created_at
 OR NEW.created_by_user_id<>OLD.created_by_user_id OR NEW.version<>OLD.version+1
 OR NEW.last_audit_event_id=OLD.last_audit_event_id
BEGIN
 SELECT RAISE(ABORT,'PINER_POST_DRAFT_IMMUTABLE_SCOPE');
END;
CREATE TRIGGER piner_post_draft_subject_insert BEFORE INSERT ON piner_post_drafts
WHEN NEW.status<>'DRAFT' OR NOT EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
 OR (NEW.program_key='AFTERSCHOOL' AND (NEW.subject_person_id IS NULL
  OR NOT EXISTS(SELECT 1 FROM student_profiles s JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=NEW.center_id
   JOIN centers c ON c.id=a.center_id AND c.status='active'
   WHERE s.id=NEW.student_id AND s.status='ACTIVE'
    AND (EXISTS(SELECT 1 FROM person_student_profile_links l WHERE l.student_profile_id=s.id AND l.person_id=NEW.subject_person_id)
     OR EXISTS(SELECT 1 FROM person_student_profile_explicit_links l WHERE l.student_profile_id=s.id AND l.person_id=NEW.subject_person_id)))))
 OR (NEW.program_key='MYTIME' AND NOT EXISTS(SELECT 1 FROM mytime_guest_profiles g JOIN centers c ON c.id=g.center_id AND c.status='active' WHERE g.person_id=NEW.subject_person_id AND g.center_id=NEW.center_id))
BEGIN SELECT RAISE(ABORT,'PINER_POST_DRAFT_SUBJECT_INVALID'); END;
CREATE TRIGGER piner_post_attachment_reserve BEFORE INSERT ON piner_post_attachments
WHEN NEW.state<>'RESERVED' OR NEW.version<>1 OR NEW.media_asset_id IS NOT NULL
 OR NOT EXISTS(SELECT 1 FROM piner_post_drafts p
 LEFT JOIN student_profiles s ON s.id=p.student_id AND s.status='ACTIVE'
 LEFT JOIN student_center_affiliations a ON a.student_profile_id=p.student_id AND a.center_id=p.center_id
 JOIN centers c ON c.id=p.center_id AND c.status='active' AND ((p.program_key='MYTIME' AND EXISTS(SELECT 1 FROM mytime_guest_profiles g WHERE g.person_id=p.subject_person_id AND g.center_id=p.center_id)) OR (p.program_key='AFTERSCHOOL' AND s.id IS NOT NULL AND a.student_profile_id IS NOT NULL))
 WHERE p.id=NEW.post_id AND p.status='DRAFT' AND p.student_id IS NEW.student_id AND p.center_id=NEW.center_id
 AND p.version=NEW.post_version AND p.last_audit_event_id=NEW.last_audit_event_id
 AND p.updated_by_user_id=NEW.updated_by_user_id AND NEW.updated_by_user_id=NEW.created_by_user_id)
 OR (SELECT count(*) FROM piner_post_attachments WHERE post_id=NEW.post_id AND state<>'REVOKED')>=5
BEGIN SELECT RAISE(ABORT,'PINER_POST_ATTACHMENT_RESERVATION_INVALID'); END;
CREATE TRIGGER piner_post_attachment_transition BEFORE UPDATE ON piner_post_attachments
WHEN NEW.id<>OLD.id OR NEW.post_id<>OLD.post_id OR NEW.student_id IS NOT OLD.student_id OR NEW.center_id<>OLD.center_id
 OR NEW.bucket<>OLD.bucket OR NEW.object_key<>OLD.object_key OR NEW.mime_type<>OLD.mime_type
 OR NEW.byte_size<>OLD.byte_size OR NEW.checksum_sha256<>OLD.checksum_sha256
 OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at OR NEW.created_by_user_id<>OLD.created_by_user_id
 OR NEW.version<>OLD.version+1 OR NEW.post_version<=OLD.post_version OR NEW.last_audit_event_id=OLD.last_audit_event_id
 OR NOT ((OLD.state='RESERVED' AND NEW.state IN ('READY','REVOKED')) OR (OLD.state='READY' AND NEW.state='REVOKED'))
 OR (NEW.state='REVOKED' AND (NEW.media_asset_id IS NOT OLD.media_asset_id OR NEW.storage_etag IS NOT OLD.storage_etag OR NEW.storage_version IS NOT OLD.storage_version))
 OR NOT EXISTS(SELECT 1 FROM piner_post_drafts p WHERE p.id=NEW.post_id AND p.status='DRAFT' AND p.student_id IS NEW.student_id
 AND p.center_id=NEW.center_id AND p.version=NEW.post_version AND p.last_audit_event_id=NEW.last_audit_event_id
 AND p.updated_by_user_id=NEW.updated_by_user_id)
 OR (NEW.state='READY' AND (NEW.updated_at>=NEW.expires_at OR NOT EXISTS(
 SELECT 1 FROM piner_post_drafts p LEFT JOIN student_profiles s ON s.id=p.student_id AND s.status='ACTIVE'
 LEFT JOIN student_center_affiliations a ON a.student_profile_id=p.student_id AND a.center_id=p.center_id
 JOIN centers c ON c.id=p.center_id AND c.status='active' AND ((p.program_key='MYTIME' AND EXISTS(SELECT 1 FROM mytime_guest_profiles g WHERE g.person_id=p.subject_person_id AND g.center_id=p.center_id)) OR (p.program_key='AFTERSCHOOL' AND s.id IS NOT NULL AND a.student_profile_id IS NOT NULL)) WHERE p.id=NEW.post_id)
 OR NOT EXISTS(SELECT 1 FROM media_assets m WHERE m.id=NEW.media_asset_id AND m.provider='r2'
 AND m.delivery_class='PROTECTED_MEMBER' AND m.status='ready' AND m.bucket=NEW.bucket
 AND m.object_key=NEW.object_key AND m.mime_type=NEW.mime_type AND m.byte_size=NEW.byte_size
 AND m.checksum_sha256=NEW.checksum_sha256)))
BEGIN SELECT RAISE(ABORT,'PINER_POST_ATTACHMENT_TRANSITION_INVALID'); END;
CREATE TRIGGER piner_post_attachment_no_delete BEFORE DELETE ON piner_post_attachments
BEGIN SELECT RAISE(ABORT,'PINER_POST_ATTACHMENT_REVOKE_REQUIRED'); END;
CREATE TRIGGER piner_post_attachment_receipt_scope BEFORE INSERT ON piner_post_attachment_receipts
WHEN NOT EXISTS(SELECT 1 FROM piner_post_attachments a WHERE a.id=NEW.attachment_id AND a.post_id=NEW.post_id
 AND a.center_id=NEW.center_id AND a.updated_by_user_id=NEW.actor_id AND a.post_version=NEW.committed_post_version
 AND a.version=NEW.committed_attachment_version AND ((NEW.action='RESERVE' AND a.state='RESERVED')
 OR (NEW.action='CONFIRM' AND a.state='READY') OR (NEW.action='REVOKE' AND a.state='REVOKED')))
BEGIN SELECT RAISE(ABORT,'PINER_POST_ATTACHMENT_RECEIPT_SCOPE'); END;
CREATE TRIGGER piner_post_media_namespace_insert BEFORE INSERT ON media_assets
WHEN substr(NEW.object_key,1,12)='piner/posts/' AND NOT EXISTS(
 SELECT 1 FROM piner_post_attachments a JOIN piner_post_drafts p ON p.id=a.post_id
 WHERE a.object_key=NEW.object_key AND a.bucket=NEW.bucket AND a.state='RESERVED' AND p.status='DRAFT'
 AND a.media_asset_id IS NULL AND NEW.provider='r2' AND NEW.status='ready'
 AND NEW.delivery_class='PROTECTED_MEMBER' AND NEW.mime_type=a.mime_type
 AND NEW.byte_size=a.byte_size AND NEW.checksum_sha256=a.checksum_sha256
 AND NEW.created_at<a.expires_at AND p.version>a.post_version
)
BEGIN SELECT RAISE(ABORT,'PINER_POST_MEDIA_NAMESPACE_INVALID'); END;
CREATE TRIGGER piner_post_media_namespace_update BEFORE UPDATE ON media_assets
WHEN (substr(OLD.object_key,1,12)='piner/posts/' OR substr(NEW.object_key,1,12)='piner/posts/')
 AND (substr(OLD.object_key,1,12)<>'piner/posts/' OR NEW.id<>OLD.id OR NEW.provider<>OLD.provider
 OR NEW.bucket<>OLD.bucket OR NEW.object_key<>OLD.object_key OR NEW.mime_type<>OLD.mime_type
 OR NEW.byte_size IS NOT OLD.byte_size OR NEW.checksum_sha256 IS NOT OLD.checksum_sha256
 OR NEW.delivery_class<>OLD.delivery_class OR NEW.created_at<>OLD.created_at
 OR (OLD.status='archived' AND NEW.status<>'archived'))
BEGIN SELECT RAISE(ABORT,'PINER_POST_MEDIA_NAMESPACE_IMMUTABLE'); END;
CREATE TABLE piner_post_submissions (
 post_id TEXT PRIMARY KEY REFERENCES piner_post_drafts(id) ON DELETE RESTRICT,
 submitted_version INTEGER NOT NULL CHECK(submitted_version>=2),
 caption TEXT NOT NULL CHECK(length(trim(caption))>0 AND length(caption)<=2000),
 submitted_at TEXT NOT NULL,
 submitted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 audit_event_id TEXT NOT NULL UNIQUE
);
CREATE TABLE piner_post_submission_media (
 post_id TEXT NOT NULL REFERENCES piner_post_submissions(post_id) ON DELETE RESTRICT,
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 5),
 attachment_id TEXT NOT NULL REFERENCES piner_post_attachments(id) ON DELETE RESTRICT,
 attachment_version INTEGER NOT NULL CHECK(attachment_version>=2),
 media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
 PRIMARY KEY(post_id,position), UNIQUE(post_id,attachment_id)
);
CREATE TRIGGER piner_post_submit_guard BEFORE UPDATE OF status ON piner_post_drafts
WHEN NEW.status='PENDING_APPROVAL' AND (
 OLD.status<>'DRAFT' OR OLD.subject_person_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM centers c WHERE c.id=OLD.center_id AND c.status='active')
 OR (OLD.program_key='AFTERSCHOOL' AND NOT EXISTS(
  SELECT 1 FROM student_profiles s JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=OLD.center_id
  WHERE s.id=OLD.student_id AND s.status='ACTIVE'
  AND (EXISTS(SELECT 1 FROM person_student_profile_links l WHERE l.student_profile_id=s.id AND l.person_id=OLD.subject_person_id)
   OR EXISTS(SELECT 1 FROM person_student_profile_explicit_links l WHERE l.student_profile_id=s.id AND l.person_id=OLD.subject_person_id))))
 OR (OLD.program_key='MYTIME' AND NOT EXISTS(SELECT 1 FROM mytime_guest_profiles g WHERE g.person_id=OLD.subject_person_id AND g.center_id=OLD.center_id))
 OR length(trim(OLD.caption))=0
 OR NEW.submission_order_json IS NULL
 OR json_type(NEW.submission_order_json)<>'array'
 OR json_array_length(NEW.submission_order_json) NOT BETWEEN 1 AND 5
 OR json_array_length(NEW.submission_order_json)<>(SELECT count(*) FROM piner_post_attachments a WHERE a.post_id=OLD.id AND a.state='READY')
 OR (SELECT count(DISTINCT value) FROM json_each(NEW.submission_order_json))<>json_array_length(NEW.submission_order_json)
 OR EXISTS(SELECT 1 FROM json_each(NEW.submission_order_json) j WHERE j.type<>'text'
  OR NOT EXISTS(SELECT 1 FROM piner_post_attachments a WHERE a.id=j.value AND a.post_id=OLD.id AND a.state='READY'))
 OR EXISTS(SELECT 1 FROM piner_post_attachments a WHERE a.post_id=OLD.id AND a.state='RESERVED')
 OR NOT EXISTS(SELECT 1 FROM piner_post_attachments a WHERE a.post_id=OLD.id AND a.state='READY')
 OR EXISTS(SELECT 1 FROM piner_post_attachments a LEFT JOIN media_assets m ON m.id=a.media_asset_id
  WHERE a.post_id=OLD.id AND a.state='READY' AND (m.id IS NULL OR m.status<>'ready'
   OR m.delivery_class<>'PROTECTED_MEMBER' OR m.bucket<>a.bucket OR m.object_key<>a.object_key
   OR m.mime_type IS NOT a.mime_type OR m.byte_size IS NOT a.byte_size OR m.checksum_sha256 IS NOT a.checksum_sha256))
)
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_INVALID'); END;
-- Exact author-supplied complete READY attachment order; no HO/member route admission.
CREATE TRIGGER piner_post_submit_snapshot AFTER UPDATE OF status ON piner_post_drafts
WHEN OLD.status='DRAFT' AND NEW.status='PENDING_APPROVAL'
BEGIN
 INSERT INTO piner_post_submissions VALUES(NEW.id,NEW.version,NEW.caption,NEW.updated_at,NEW.updated_by_user_id,NEW.last_audit_event_id);
 INSERT INTO piner_post_submission_media
 SELECT NEW.id,CAST(j.key AS INTEGER)+1,a.id,a.version,a.media_asset_id
 FROM json_each(NEW.submission_order_json) j JOIN piner_post_attachments a ON a.id=j.value
 WHERE a.post_id=NEW.id AND a.state='READY';
END;
CREATE TRIGGER piner_post_submission_no_update BEFORE UPDATE ON piner_post_submissions
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_no_delete BEFORE DELETE ON piner_post_submissions
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_media_no_update BEFORE UPDATE ON piner_post_submission_media
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_media_no_delete BEFORE DELETE ON piner_post_submission_media
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_IMMUTABLE'); END;
CREATE TRIGGER piner_post_submission_insert_guard BEFORE INSERT ON piner_post_submissions
WHEN NOT EXISTS(SELECT 1 FROM piner_post_drafts p WHERE p.id=NEW.post_id AND p.status='PENDING_APPROVAL'
 AND p.version=NEW.submitted_version AND p.caption=NEW.caption AND p.updated_at=NEW.submitted_at
 AND p.updated_by_user_id=NEW.submitted_by_user_id AND p.last_audit_event_id=NEW.audit_event_id)
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_INVALID'); END;
CREATE TRIGGER piner_post_submission_media_insert_guard BEFORE INSERT ON piner_post_submission_media
WHEN NOT EXISTS(SELECT 1 FROM piner_post_submissions s JOIN piner_post_attachments a ON a.post_id=s.post_id
 WHERE s.post_id=NEW.post_id AND a.id=NEW.attachment_id AND a.state='READY'
 AND a.version=NEW.attachment_version AND a.media_asset_id=NEW.media_asset_id
 AND EXISTS(SELECT 1 FROM piner_post_drafts p JOIN json_each(p.submission_order_json) j
  WHERE p.id=s.post_id AND j.value=a.id AND CAST(j.key AS INTEGER)+1=NEW.position))
BEGIN SELECT RAISE(ABORT,'PINER_POST_SUBMISSION_MEDIA_INVALID'); END;

-- PAP-2382 / PNR-APP-HUB. UNNUMBERED rehearsal after PAP-2380; not deployable.
-- Claim lifecycle: explicit reserve/release on DRAFT. Future HO consumption is separately gated.
CREATE TABLE piner_post_diary_claims (
 id TEXT PRIMARY KEY,
 diary_id TEXT NOT NULL REFERENCES learning_path_diaries(id) ON DELETE RESTRICT,
 post_id TEXT NOT NULL REFERENCES piner_post_drafts(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 student_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
 person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
 state TEXT NOT NULL CHECK(state IN ('ACTIVE','RELEASED')),
 claimed_at TEXT NOT NULL,
 claimed_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 claimed_post_version INTEGER NOT NULL CHECK(claimed_post_version>=2),
 claimed_event_id TEXT NOT NULL,
 released_at TEXT,
 released_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
 released_post_version INTEGER,
 released_event_id TEXT,
 CHECK((state='ACTIVE' AND released_at IS NULL AND released_by_user_id IS NULL AND released_post_version IS NULL AND released_event_id IS NULL)
 OR (state='RELEASED' AND released_at IS NOT NULL AND released_by_user_id IS NOT NULL AND released_post_version>claimed_post_version AND released_event_id IS NOT NULL))
);
CREATE UNIQUE INDEX idx_piner_post_diary_active_claim ON piner_post_diary_claims(diary_id) WHERE state='ACTIVE';
CREATE INDEX idx_piner_post_diary_post ON piner_post_diary_claims(post_id,state);
CREATE TRIGGER piner_post_diary_claim_insert BEFORE INSERT ON piner_post_diary_claims
WHEN NEW.state<>'ACTIVE' OR NOT EXISTS(
 SELECT 1 FROM piner_post_drafts p JOIN learning_path_diaries d ON d.id=NEW.diary_id
 JOIN centers c ON c.id=p.center_id AND c.status='active'
 JOIN student_profile_identity_view s ON s.id=p.student_id AND s.status='ACTIVE' AND s.person_id=p.subject_person_id
 JOIN student_center_affiliations a ON a.student_profile_id=p.student_id AND a.center_id=p.center_id
 WHERE p.id=NEW.post_id AND p.status='DRAFT' AND p.program_key='AFTERSCHOOL'
 AND p.center_id=NEW.center_id AND p.student_id=NEW.student_id AND p.subject_person_id=NEW.person_id
 AND d.center_id=p.center_id AND d.student_id=p.student_id
 AND p.version=NEW.claimed_post_version AND p.updated_by_user_id=NEW.claimed_by_user_id
 AND p.last_audit_event_id=NEW.claimed_event_id
 AND EXISTS(SELECT 1 FROM learning_path_diary_private_evidence e WHERE e.diary_id=d.id AND e.center_id=d.center_id))
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_CLAIM_SCOPE'); END;
CREATE TABLE piner_post_attachment_diary_provenance (
 attachment_id TEXT PRIMARY KEY REFERENCES piner_post_attachments(id) ON DELETE RESTRICT,
 claim_id TEXT NOT NULL REFERENCES piner_post_diary_claims(id) ON DELETE RESTRICT,
 evidence_id TEXT NOT NULL REFERENCES learning_path_diary_private_evidence(id) ON DELETE RESTRICT,
 transform TEXT NOT NULL CHECK(transform IN ('RAW','RETOUCHED')),
 source_checksum_sha256 TEXT NOT NULL CHECK(length(source_checksum_sha256)=64),
 linked_at TEXT NOT NULL,
 linked_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 linked_post_version INTEGER NOT NULL CHECK(linked_post_version>=2),
 linked_event_id TEXT NOT NULL
);
CREATE INDEX idx_piner_post_attachment_provenance_claim ON piner_post_attachment_diary_provenance(claim_id);
CREATE TRIGGER piner_post_diary_provenance_insert BEFORE INSERT ON piner_post_attachment_diary_provenance
WHEN NOT EXISTS(
 SELECT 1 FROM piner_post_diary_claims c JOIN piner_post_drafts p ON p.id=c.post_id
 JOIN piner_post_attachments a ON a.id=NEW.attachment_id AND a.post_id=p.id
 JOIN learning_path_diary_private_evidence e ON e.id=NEW.evidence_id AND e.diary_id=c.diary_id AND e.center_id=c.center_id
 WHERE c.id=NEW.claim_id AND c.state='ACTIVE' AND p.status='DRAFT' AND a.state='READY'
 AND a.center_id=c.center_id AND a.student_id=c.student_id AND p.subject_person_id=c.person_id AND p.program_key='AFTERSCHOOL' AND p.center_id=c.center_id AND p.student_id=c.student_id
 AND p.version=NEW.linked_post_version AND p.updated_by_user_id=NEW.linked_by_user_id AND p.last_audit_event_id=NEW.linked_event_id
 AND NEW.source_checksum_sha256=e.checksum_sha256 AND (NEW.transform='RETOUCHED' OR a.checksum_sha256=e.checksum_sha256))
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_PROVENANCE_SCOPE'); END;
CREATE TRIGGER piner_post_diary_claim_release BEFORE UPDATE ON piner_post_diary_claims
WHEN OLD.state<>'ACTIVE' OR NEW.state<>'RELEASED'
 OR NEW.id<>OLD.id OR NEW.diary_id<>OLD.diary_id OR NEW.post_id<>OLD.post_id
 OR NEW.center_id<>OLD.center_id OR NEW.student_id<>OLD.student_id OR NEW.person_id<>OLD.person_id
 OR NEW.claimed_at<>OLD.claimed_at OR NEW.claimed_by_user_id<>OLD.claimed_by_user_id
 OR NEW.claimed_post_version<>OLD.claimed_post_version OR NEW.claimed_event_id<>OLD.claimed_event_id
 OR NOT EXISTS(SELECT 1 FROM piner_post_drafts p WHERE p.id=OLD.post_id AND p.status='DRAFT'
  AND p.version=NEW.released_post_version AND p.updated_by_user_id=NEW.released_by_user_id AND p.last_audit_event_id=NEW.released_event_id)
 OR EXISTS(SELECT 1 FROM piner_post_attachment_diary_provenance l JOIN piner_post_attachments a ON a.id=l.attachment_id
  WHERE l.claim_id=OLD.id AND a.state<>'REVOKED')
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_RELEASE_DENIED'); END;
CREATE TRIGGER piner_post_diary_claim_no_delete BEFORE DELETE ON piner_post_diary_claims
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_CLAIM_IMMUTABLE'); END;
CREATE TRIGGER piner_post_diary_provenance_no_update BEFORE UPDATE ON piner_post_attachment_diary_provenance
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_PROVENANCE_IMMUTABLE'); END;
CREATE TRIGGER piner_post_diary_provenance_no_delete BEFORE DELETE ON piner_post_attachment_diary_provenance
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_PROVENANCE_IMMUTABLE'); END;

-- Atomic selection command receipt; no successful receipt without exact current CAS and audit.
CREATE TABLE piner_post_diary_selection_receipts (
 actor_id TEXT NOT NULL REFERENCES access_users(id),
 center_id TEXT NOT NULL REFERENCES centers(id),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 post_id TEXT NOT NULL REFERENCES piner_post_drafts(id),
 committed_version INTEGER NOT NULL CHECK(committed_version>=2),
 selection_json TEXT NOT NULL CHECK(json_valid(selection_json) AND json_type(selection_json)='array' AND json_array_length(selection_json)<=20),
 affected_json TEXT NOT NULL CHECK(json_valid(affected_json) AND json_type(affected_json)='array' AND json_array_length(affected_json)<=40),
 audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id),
 PRIMARY KEY(actor_id,center_id,key_hash)
);
CREATE TRIGGER piner_post_diary_selection_receipt_guard BEFORE INSERT ON piner_post_diary_selection_receipts
WHEN NOT EXISTS(SELECT 1 FROM piner_post_drafts p JOIN audit_events e ON e.id=NEW.audit_event_id
 WHERE p.id=NEW.post_id AND p.center_id=NEW.center_id AND p.status='DRAFT' AND p.version=NEW.committed_version
 AND p.last_audit_event_id=e.id AND p.updated_by_user_id=NEW.actor_id AND e.actor_id=NEW.actor_id
 AND e.subject_id=p.id AND e.action='piner.post.diary_selection_saved')
 OR json_array_length(NEW.selection_json)<>(SELECT count(*) FROM piner_post_diary_claims WHERE post_id=NEW.post_id AND state='ACTIVE')
 OR EXISTS(SELECT 1 FROM json_each(NEW.selection_json) j WHERE j.type<>'text' OR NOT EXISTS(
 SELECT 1 FROM piner_post_diary_claims c WHERE c.post_id=NEW.post_id AND c.diary_id=j.value AND c.state='ACTIVE'))
 OR (SELECT count(DISTINCT value) FROM json_each(NEW.selection_json))<>json_array_length(NEW.selection_json)
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SELECTION_RECEIPT_INVALID'); END;
CREATE TRIGGER piner_post_diary_selection_receipt_no_update BEFORE UPDATE ON piner_post_diary_selection_receipts
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SELECTION_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER piner_post_diary_selection_receipt_no_delete BEFORE DELETE ON piner_post_diary_selection_receipts
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SELECTION_RECEIPT_IMMUTABLE'); END;

CREATE TABLE piner_post_diary_provenance_receipts(
 actor_id TEXT NOT NULL REFERENCES access_users(id),
 center_id TEXT NOT NULL REFERENCES centers(id),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 attachment_id TEXT NOT NULL REFERENCES piner_post_attachment_diary_provenance(attachment_id),
 committed_version INTEGER NOT NULL CHECK(committed_version>=2),
 audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id),
 PRIMARY KEY(actor_id,center_id,key_hash)
);
CREATE TRIGGER piner_post_diary_provenance_receipt_guard BEFORE INSERT ON piner_post_diary_provenance_receipts
WHEN NOT EXISTS(SELECT 1 FROM piner_post_attachment_diary_provenance l
 JOIN piner_post_diary_claims c ON c.id=l.claim_id
 JOIN piner_post_drafts p ON p.id=c.post_id JOIN audit_events e ON e.id=NEW.audit_event_id
 WHERE l.attachment_id=NEW.attachment_id AND p.center_id=NEW.center_id AND p.status='DRAFT'
 AND p.version=NEW.committed_version AND p.last_audit_event_id=e.id AND p.updated_by_user_id=NEW.actor_id
 AND l.linked_post_version=p.version AND l.linked_event_id=e.id AND l.linked_by_user_id=NEW.actor_id
 AND e.actor_id=NEW.actor_id AND e.subject_id=p.id AND e.action='piner.post.diary_provenance_linked')
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_PROVENANCE_RECEIPT_INVALID'); END;
CREATE TRIGGER piner_post_diary_provenance_receipt_no_update BEFORE UPDATE ON piner_post_diary_provenance_receipts
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_PROVENANCE_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER piner_post_diary_provenance_receipt_no_delete BEFORE DELETE ON piner_post_diary_provenance_receipts
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_PROVENANCE_RECEIPT_IMMUTABLE'); END;

-- Freeze Diary provenance at the existing ordered submission boundary.
CREATE TABLE piner_post_submission_diaries (
 post_id TEXT NOT NULL REFERENCES piner_post_submissions(post_id) ON DELETE RESTRICT,
 claim_id TEXT NOT NULL REFERENCES piner_post_diary_claims(id) ON DELETE RESTRICT,
 diary_id TEXT NOT NULL REFERENCES learning_path_diaries(id) ON DELETE RESTRICT,
 PRIMARY KEY(post_id,claim_id), UNIQUE(post_id,diary_id)
);
CREATE TABLE piner_post_submission_diary_media (
 post_id TEXT NOT NULL,
 position INTEGER NOT NULL,
 attachment_id TEXT NOT NULL REFERENCES piner_post_attachment_diary_provenance(attachment_id) ON DELETE RESTRICT,
 claim_id TEXT NOT NULL,
 evidence_id TEXT NOT NULL REFERENCES learning_path_diary_private_evidence(id) ON DELETE RESTRICT,
 transform TEXT NOT NULL CHECK(transform IN ('RAW','RETOUCHED')),
 source_checksum_sha256 TEXT NOT NULL CHECK(length(source_checksum_sha256)=64),
 PRIMARY KEY(post_id,position),
 FOREIGN KEY(post_id,position) REFERENCES piner_post_submission_media(post_id,position) ON DELETE RESTRICT,
 FOREIGN KEY(post_id,claim_id) REFERENCES piner_post_submission_diaries(post_id,claim_id) ON DELETE RESTRICT
);
CREATE TRIGGER piner_post_submit_diary_guard BEFORE UPDATE OF status ON piner_post_drafts
WHEN NEW.status='PENDING_APPROVAL' AND EXISTS(
 SELECT 1 FROM piner_post_attachments a JOIN piner_post_attachment_diary_provenance l ON l.attachment_id=a.id
 JOIN piner_post_diary_claims c ON c.id=l.claim_id
 WHERE a.post_id=OLD.id AND a.state='READY' AND (c.post_id<>OLD.id OR c.state<>'ACTIVE'))
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_INVALID'); END;
CREATE TRIGGER piner_post_submit_diary_claim_snapshot AFTER INSERT ON piner_post_submissions
BEGIN
 INSERT INTO piner_post_submission_diaries SELECT NEW.post_id,c.id,c.diary_id
 FROM piner_post_diary_claims c WHERE c.post_id=NEW.post_id AND c.state='ACTIVE';
END;
CREATE TRIGGER piner_post_submit_diary_media_snapshot AFTER INSERT ON piner_post_submission_media
BEGIN
 INSERT INTO piner_post_submission_diary_media SELECT NEW.post_id,NEW.position,l.attachment_id,l.claim_id,l.evidence_id,l.transform,l.source_checksum_sha256
 FROM piner_post_attachment_diary_provenance l WHERE l.attachment_id=NEW.attachment_id;
END;
CREATE TRIGGER piner_post_submission_diaries_insert_guard BEFORE INSERT ON piner_post_submission_diaries
WHEN NOT EXISTS(SELECT 1 FROM piner_post_submissions s JOIN piner_post_drafts p ON p.id=s.post_id
 JOIN piner_post_diary_claims c ON c.post_id=p.id AND c.id=NEW.claim_id
 WHERE p.id=NEW.post_id AND p.status='PENDING_APPROVAL' AND p.version=s.submitted_version AND c.state='ACTIVE' AND c.diary_id=NEW.diary_id)
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_INVALID'); END;
CREATE TRIGGER piner_post_submission_diary_media_insert_guard BEFORE INSERT ON piner_post_submission_diary_media
WHEN NOT EXISTS(SELECT 1 FROM piner_post_submission_media m
 JOIN piner_post_attachment_diary_provenance l ON l.attachment_id=m.attachment_id
 WHERE m.post_id=NEW.post_id AND m.position=NEW.position AND m.attachment_id=NEW.attachment_id
 AND l.claim_id=NEW.claim_id AND l.evidence_id=NEW.evidence_id AND l.transform=NEW.transform AND l.source_checksum_sha256=NEW.source_checksum_sha256)
BEGIN SELECT RAISE(ABORT,'PINER_POST_DIARY_SUBMISSION_INVALID'); END;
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
 JOIN piner_post_drafts p ON p.id=m.post_id WHERE m.media_asset_id=OLD.id AND p.status='PENDING_APPROVAL')
BEGIN SELECT RAISE(ABORT,'PINER_POST_PENDING_MEDIA_IMMUTABLE'); END;
