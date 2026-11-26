-- PAP-2400 HO Editorial versioned submission history.
-- No authorization or permission grants.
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

-- PAP2400_SECTION_RETURN
-- PAP-2400 HO Editorial Return.
-- Requires exact submission revision history. Not runtime admission or ACL.
CREATE TABLE piner_post_editorial_returns (
 post_id TEXT NOT NULL,
 submitted_version INTEGER NOT NULL CHECK(typeof(submitted_version)='integer' AND submitted_version>=2),
 committed_version INTEGER NOT NULL CHECK(committed_version=submitted_version+1),
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 returned_at TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 2000 AND length(reason)<=2000),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64 AND key_hash NOT GLOB '*[^0-9a-f]*'),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
 audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT,
 PRIMARY KEY(post_id,submitted_version),
 UNIQUE(actor_id,center_id,key_hash),
 FOREIGN KEY(post_id,submitted_version) REFERENCES piner_post_submissions(post_id,submitted_version) ON DELETE RESTRICT
);
CREATE TRIGGER piner_post_editorial_return_guard BEFORE INSERT ON piner_post_editorial_returns
WHEN NOT EXISTS(
 SELECT 1 FROM piner_post_drafts p JOIN piner_post_submissions s ON s.post_id=p.id AND s.submitted_version=p.version
 JOIN audit_events e ON e.id=NEW.audit_event_id
 WHERE p.id=NEW.post_id AND p.center_id=NEW.center_id AND p.status='PENDING_APPROVAL'
 AND p.version=NEW.submitted_version
 AND e.actor_type='user' AND e.actor_id=NEW.actor_id AND e.action='piner.post.returned'
 AND e.subject_type='piner_post_draft' AND e.subject_id=p.id AND e.outcome='succeeded'
 AND e.occurred_at=NEW.returned_at
 AND json_extract(e.payload_json,'$.centerId')=p.center_id
 AND json_extract(e.payload_json,'$.fromVersion')=p.version
 AND json_extract(e.payload_json,'$.toVersion')=NEW.committed_version
 AND json_extract(e.payload_json,'$.reason')=NEW.reason
)
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_RETURN_INVALID'); END;
CREATE TRIGGER piner_post_editorial_returns_no_update BEFORE UPDATE ON piner_post_editorial_returns
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_RETURN_IMMUTABLE'); END;
CREATE TRIGGER piner_post_editorial_returns_no_delete BEFORE DELETE ON piner_post_editorial_returns
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_RETURN_IMMUTABLE'); END;
DROP TRIGGER piner_post_draft_immutable_scope;
CREATE TRIGGER piner_post_draft_immutable_scope
BEFORE UPDATE ON piner_post_drafts
WHEN NEW.id<>OLD.id OR NEW.student_id IS NOT OLD.student_id OR NEW.center_id<>OLD.center_id
 OR NEW.subject_person_id IS NOT OLD.subject_person_id OR NEW.program_key<>OLD.program_key OR NEW.publisher<>OLD.publisher
 OR (OLD.status<>'DRAFT' AND NOT (
   OLD.status='PENDING_APPROVAL' AND NEW.status='DRAFT' AND NEW.caption=OLD.caption
   AND NEW.submission_order_json IS NULL
   AND EXISTS(SELECT 1 FROM piner_post_editorial_returns r WHERE r.post_id=OLD.id
      AND r.submitted_version=OLD.version AND r.committed_version=NEW.version
      AND r.center_id=OLD.center_id AND r.actor_id=NEW.updated_by_user_id
      AND r.returned_at=NEW.updated_at AND r.audit_event_id=NEW.last_audit_event_id)
 ))
 OR (NEW.status='PENDING_APPROVAL' AND NEW.caption<>OLD.caption)
 OR NEW.created_at<>OLD.created_at OR NEW.created_by_user_id<>OLD.created_by_user_id
 OR NEW.version<>OLD.version+1 OR NEW.last_audit_event_id=OLD.last_audit_event_id
BEGIN SELECT RAISE(ABORT,'PINER_POST_DRAFT_IMMUTABLE_SCOPE'); END;
CREATE TRIGGER piner_post_editorial_return_apply AFTER INSERT ON piner_post_editorial_returns
BEGIN
 UPDATE piner_post_drafts SET status='DRAFT',submission_order_json=NULL,version=NEW.committed_version,
 updated_at=NEW.returned_at,updated_by_user_id=NEW.actor_id,last_audit_event_id=NEW.audit_event_id
 WHERE id=NEW.post_id AND center_id=NEW.center_id AND status='PENDING_APPROVAL' AND version=NEW.submitted_version;
 SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_RETURN_CONFLICT') WHERE changes()<>1;
END;

-- PAP2400_SECTION_PUBLICATION
-- PAP-2400 HO Editorial publication/revocation.
-- Producer remains locked on exact PENDING_APPROVAL submission; editorial revision
-- is monotonic independently of the immutable producer version. No member ACL.
CREATE TABLE piner_post_editorial_events (
 post_id TEXT NOT NULL,
 submitted_version INTEGER NOT NULL,
 editorial_version INTEGER NOT NULL CHECK(typeof(editorial_version)='integer' AND editorial_version>submitted_version),
 action TEXT NOT NULL CHECK(action IN ('PUBLISH','HIDE','REPUBLISH')),
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 occurred_at TEXT NOT NULL,
 caption TEXT,
 media_order_json TEXT,
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64 AND key_hash NOT GLOB '*[^0-9a-f]*'),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
 audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT,
 PRIMARY KEY(post_id,editorial_version),
 UNIQUE(actor_id,center_id,key_hash),
 FOREIGN KEY(post_id,submitted_version) REFERENCES piner_post_submissions(post_id,submitted_version) ON DELETE RESTRICT,
 CHECK((action='HIDE' AND caption IS NULL AND media_order_json IS NULL) OR
  (action IN ('PUBLISH','REPUBLISH') AND caption IS NOT NULL AND length(trim(caption))>0 AND length(caption)<=2000
  AND media_order_json IS NOT NULL AND json_valid(media_order_json) AND json_type(media_order_json)='array'
  AND json_array_length(media_order_json) BETWEEN 1 AND 5))
);
CREATE TABLE piner_post_publication_media (
 post_id TEXT NOT NULL,
 editorial_version INTEGER NOT NULL,
 submitted_version INTEGER NOT NULL,
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 5),
 source_position INTEGER NOT NULL CHECK(source_position BETWEEN 1 AND 5),
 attachment_id TEXT NOT NULL REFERENCES piner_post_attachments(id) ON DELETE RESTRICT,
 attachment_version INTEGER NOT NULL,
 media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
 PRIMARY KEY(post_id,editorial_version,position),
 UNIQUE(post_id,editorial_version,attachment_id),
 FOREIGN KEY(post_id,editorial_version) REFERENCES piner_post_editorial_events(post_id,editorial_version) ON DELETE RESTRICT,
 FOREIGN KEY(post_id,submitted_version,source_position) REFERENCES piner_post_submission_media(post_id,submitted_version,position) ON DELETE RESTRICT
);
CREATE TRIGGER piner_post_editorial_event_guard BEFORE INSERT ON piner_post_editorial_events
WHEN NOT EXISTS(
 SELECT 1 FROM piner_post_drafts p JOIN piner_post_submissions s ON s.post_id=p.id AND s.submitted_version=p.version
 JOIN audit_events e ON e.id=NEW.audit_event_id
 WHERE p.id=NEW.post_id AND p.center_id=NEW.center_id AND p.status='PENDING_APPROVAL'
 AND p.version=NEW.submitted_version AND p.subject_person_id IS NOT NULL
 AND e.actor_type='user' AND e.actor_id=NEW.actor_id
 AND e.action=CASE NEW.action WHEN 'PUBLISH' THEN 'piner.post.published' WHEN 'HIDE' THEN 'piner.post.hidden' ELSE 'piner.post.republished' END
 AND e.subject_type='piner_post_draft' AND e.subject_id=p.id AND e.outcome='succeeded'
 AND e.occurred_at=NEW.occurred_at
 AND json_extract(e.payload_json,'$.centerId')=p.center_id
 AND json_extract(e.payload_json,'$.submittedVersion')=p.version
 AND json_extract(e.payload_json,'$.fromVersion')=NEW.editorial_version-1
 AND json_extract(e.payload_json,'$.toVersion')=NEW.editorial_version
)
 OR NOT (
   (NEW.action='PUBLISH' AND NEW.editorial_version=NEW.submitted_version+1
     AND NOT EXISTS(SELECT 1 FROM piner_post_editorial_events x WHERE x.post_id=NEW.post_id))
   OR (NEW.action IN ('HIDE','REPUBLISH') AND EXISTS(
     SELECT 1 FROM piner_post_editorial_events x WHERE x.post_id=NEW.post_id
     AND x.submitted_version=NEW.submitted_version AND x.editorial_version=NEW.editorial_version-1
     AND x.editorial_version=(SELECT MAX(y.editorial_version) FROM piner_post_editorial_events y WHERE y.post_id=x.post_id)
     AND ((NEW.action='HIDE' AND x.action IN ('PUBLISH','REPUBLISH')) OR (NEW.action='REPUBLISH' AND x.action='HIDE'))
   ))
 )
 OR (NEW.action IN ('PUBLISH','REPUBLISH') AND (
   NOT EXISTS(SELECT 1 FROM piner_post_drafts p JOIN centers c ON c.id=p.center_id AND c.status='active'
    WHERE p.id=NEW.post_id AND (
      (p.program_key='AFTERSCHOOL' AND EXISTS(SELECT 1 FROM student_profiles st JOIN student_center_affiliations a ON a.student_profile_id=st.id AND a.center_id=p.center_id
        WHERE st.id=p.student_id AND st.status='ACTIVE'
        AND (EXISTS(SELECT 1 FROM person_student_profile_links l WHERE l.student_profile_id=st.id AND l.person_id=p.subject_person_id)
          OR EXISTS(SELECT 1 FROM person_student_profile_explicit_links l WHERE l.student_profile_id=st.id AND l.person_id=p.subject_person_id))))
      OR (p.program_key='MYTIME' AND p.student_id IS NULL AND EXISTS(SELECT 1 FROM mytime_guest_profiles g WHERE g.person_id=p.subject_person_id AND g.center_id=p.center_id))
    ))
   OR (SELECT COUNT(DISTINCT value) FROM json_each(NEW.media_order_json))<>json_array_length(NEW.media_order_json)
   OR EXISTS(SELECT 1 FROM json_each(NEW.media_order_json) j WHERE j.type<>'text' OR NOT EXISTS(
     SELECT 1 FROM piner_post_submission_media m JOIN piner_post_attachments a ON a.id=m.attachment_id
     JOIN media_assets z ON z.id=m.media_asset_id
     JOIN piner_post_drafts p ON p.id=m.post_id
     WHERE m.post_id=NEW.post_id AND m.submitted_version=NEW.submitted_version AND m.attachment_id=j.value
      AND a.post_id=m.post_id AND a.center_id=p.center_id AND a.student_id IS p.student_id
      AND a.state='READY' AND a.version=m.attachment_version AND a.media_asset_id=m.media_asset_id
      AND z.status='ready' AND z.provider='r2' AND z.delivery_class='PROTECTED_MEMBER'
      AND z.bucket=a.bucket AND z.object_key=a.object_key AND z.mime_type=a.mime_type
      AND z.byte_size=a.byte_size AND z.checksum_sha256=a.checksum_sha256
      AND length(a.storage_etag)>0 AND length(a.storage_version)>0
   ))
 ))
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_EVENT_INVALID'); END;
CREATE TRIGGER piner_post_publication_media_guard BEFORE INSERT ON piner_post_publication_media
WHEN NOT EXISTS(
 SELECT 1 FROM piner_post_editorial_events e
 JOIN piner_post_submission_media m ON m.post_id=e.post_id AND m.submitted_version=e.submitted_version
 JOIN json_each(e.media_order_json) j ON j.value=m.attachment_id
 WHERE e.post_id=NEW.post_id AND e.editorial_version=NEW.editorial_version AND e.submitted_version=NEW.submitted_version
 AND e.action IN ('PUBLISH','REPUBLISH') AND CAST(j.key AS INTEGER)+1=NEW.position
 AND m.position=NEW.source_position AND m.attachment_id=NEW.attachment_id
 AND m.attachment_version=NEW.attachment_version AND m.media_asset_id=NEW.media_asset_id
)
BEGIN SELECT RAISE(ABORT,'PINER_POST_PUBLICATION_MEDIA_INVALID'); END;
CREATE TRIGGER piner_post_publication_snapshot AFTER INSERT ON piner_post_editorial_events
WHEN NEW.action IN ('PUBLISH','REPUBLISH')
BEGIN
 INSERT INTO piner_post_publication_media
 SELECT NEW.post_id,NEW.editorial_version,NEW.submitted_version,CAST(j.key AS INTEGER)+1,m.position,m.attachment_id,m.attachment_version,m.media_asset_id
 FROM json_each(NEW.media_order_json) j JOIN piner_post_submission_media m
 ON m.post_id=NEW.post_id AND m.submitted_version=NEW.submitted_version AND m.attachment_id=j.value;
 SELECT RAISE(ABORT,'PINER_POST_PUBLICATION_MEDIA_INVALID') WHERE changes()<>json_array_length(NEW.media_order_json);
END;
CREATE TRIGGER piner_post_editorial_event_no_update BEFORE UPDATE ON piner_post_editorial_events
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_EVENT_IMMUTABLE'); END;
CREATE TRIGGER piner_post_editorial_event_no_delete BEFORE DELETE ON piner_post_editorial_events
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_EVENT_IMMUTABLE'); END;
CREATE TRIGGER piner_post_publication_media_no_update BEFORE UPDATE ON piner_post_publication_media
BEGIN SELECT RAISE(ABORT,'PINER_POST_PUBLICATION_MEDIA_IMMUTABLE'); END;
CREATE TRIGGER piner_post_publication_media_no_delete BEFORE DELETE ON piner_post_publication_media
BEGIN SELECT RAISE(ABORT,'PINER_POST_PUBLICATION_MEDIA_IMMUTABLE'); END;
CREATE TRIGGER piner_post_editorial_return_after_publish_guard BEFORE INSERT ON piner_post_editorial_returns
WHEN EXISTS(SELECT 1 FROM piner_post_editorial_events e WHERE e.post_id=NEW.post_id)
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_RETURN_PUBLISHED'); END;
-- This view is only the publication pointer, never an authorization/read decision.
CREATE VIEW piner_post_current_publication AS
 SELECT e.post_id,e.submitted_version,e.editorial_version,p.subject_person_id,p.student_id,p.center_id,p.program_key,e.caption,e.occurred_at
 FROM piner_post_editorial_events e JOIN piner_post_drafts p ON p.id=e.post_id
 WHERE p.status='PENDING_APPROVAL' AND p.version=e.submitted_version AND p.center_id=e.center_id
 AND e.action IN ('PUBLISH','REPUBLISH')
 AND e.editorial_version=(SELECT MAX(x.editorial_version) FROM piner_post_editorial_events x WHERE x.post_id=e.post_id);

-- Unified actor/Center key across Return and publication events; immutable receipts.
CREATE TRIGGER piner_post_editorial_event_key_guard BEFORE INSERT ON piner_post_editorial_events
WHEN EXISTS(SELECT 1 FROM piner_post_editorial_returns r WHERE r.actor_id=NEW.actor_id AND r.center_id=NEW.center_id AND r.key_hash=NEW.key_hash)
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_KEY_CONFLICT'); END;
CREATE TRIGGER piner_post_editorial_return_key_guard BEFORE INSERT ON piner_post_editorial_returns
WHEN EXISTS(SELECT 1 FROM piner_post_editorial_events e WHERE e.actor_id=NEW.actor_id AND e.center_id=NEW.center_id AND e.key_hash=NEW.key_hash)
BEGIN SELECT RAISE(ABORT,'PINER_POST_EDITORIAL_KEY_CONFLICT'); END;
