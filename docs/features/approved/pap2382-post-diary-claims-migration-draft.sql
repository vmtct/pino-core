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
