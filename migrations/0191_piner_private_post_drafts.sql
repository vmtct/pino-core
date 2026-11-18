-- PAP-2133 / PNR-APP-HUB: additive private Draft schema; no grants or runtime media admission.
-- Draft-only; no public, member or media access.
CREATE TABLE piner_post_drafts (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 student_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 caption TEXT NOT NULL DEFAULT '' CHECK(length(caption)<=2000),
 status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status='DRAFT'),
 publisher TEXT NOT NULL DEFAULT 'PINO Afterschool' CHECK(publisher='PINO Afterschool'),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at TEXT NOT NULL,
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 updated_at TEXT NOT NULL,
 updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 last_audit_event_id TEXT NOT NULL UNIQUE
);
CREATE INDEX idx_piner_post_drafts_center_id ON piner_post_drafts(center_id,id DESC);
CREATE TABLE piner_post_draft_receipts (
 actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('CREATE','EDIT')),
 key_hash TEXT NOT NULL CHECK(length(key_hash)=64),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 post_id TEXT NOT NULL REFERENCES piner_post_drafts(id) ON DELETE RESTRICT,
 committed_version INTEGER NOT NULL CHECK(committed_version>=1),
 PRIMARY KEY(actor_id,center_id,action,key_hash)
);
CREATE TRIGGER piner_post_draft_immutable_scope
BEFORE UPDATE ON piner_post_drafts
WHEN NEW.id<>OLD.id OR NEW.student_id<>OLD.student_id OR NEW.center_id<>OLD.center_id
 OR NEW.publisher<>OLD.publisher OR NEW.status<>OLD.status OR NEW.created_at<>OLD.created_at
 OR NEW.created_by_user_id<>OLD.created_by_user_id OR NEW.version<>OLD.version+1
 OR NEW.last_audit_event_id=OLD.last_audit_event_id
BEGIN
 SELECT RAISE(ABORT,'PINER_POST_DRAFT_IMMUTABLE_SCOPE');
END;
