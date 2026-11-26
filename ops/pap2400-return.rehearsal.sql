-- PAP-2400 HO Editorial Return — UNNUMBERED isolated rehearsal.
-- Requires the submission revision rehearsal. Not runtime admission or ACL.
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
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'PINER_POST_EDITORIAL_RETURN_CONFLICT') END;
END;
