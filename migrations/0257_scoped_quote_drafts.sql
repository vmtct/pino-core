-- PAP-2733 / PAP-3153. Empty Core schema only. No import, grants or public writer.
-- Reject collisions with any existing quote store.
CREATE TABLE quotes (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 draft_version INTEGER NOT NULL DEFAULT 1 CHECK(draft_version>=1),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 status TEXT NOT NULL CHECK(status IN ('draft','issued','revoked','archived')),
 draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),
 snapshot_json TEXT CHECK(snapshot_json IS NULL OR json_valid(snapshot_json)),
 token_hash TEXT UNIQUE CHECK(token_hash IS NULL OR length(token_hash)=64),
 slug_hash TEXT UNIQUE CHECK(slug_hash IS NULL OR length(slug_hash)=64),
 issued_at INTEGER, expires_at INTEGER,
 locked_json TEXT CHECK(locked_json IS NULL OR json_valid(locked_json)),
 reports_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(reports_json)),
 updated_at INTEGER NOT NULL,
 event TEXT NOT NULL CHECK(event IN ('CREATE','UPDATE','ISSUE','REVOKE','ARCHIVE','REPORT')),
 CHECK(status!='issued' OR (token_hash IS NOT NULL AND slug_hash IS NOT NULL AND issued_at IS NOT NULL AND expires_at=issued_at+604800 AND snapshot_json IS NOT NULL)),
 CHECK(status='issued' OR (token_hash IS NULL AND slug_hash IS NULL))
);
CREATE TABLE quote_audit (
 quote_id INTEGER NOT NULL REFERENCES quotes(id),
 revision INTEGER NOT NULL, event TEXT NOT NULL, event_at INTEGER NOT NULL,
 issued_slug_hash TEXT UNIQUE CHECK(issued_slug_hash IS NULL OR length(issued_slug_hash)=64),
 PRIMARY KEY(quote_id,revision)
);
CREATE TRIGGER quote_audit_create AFTER INSERT ON quotes BEGIN
 INSERT INTO quote_audit(quote_id,revision,event,event_at) VALUES(NEW.id,NEW.revision,NEW.event,NEW.updated_at);
END;
CREATE TRIGGER quote_audit_change AFTER UPDATE ON quotes BEGIN
 INSERT INTO quote_audit(quote_id,revision,event,event_at,issued_slug_hash) VALUES(NEW.id,NEW.revision,NEW.event,NEW.updated_at,CASE WHEN NEW.event='ISSUE' THEN NEW.slug_hash ELSE NULL END);
END;
CREATE TRIGGER quote_audit_no_update BEFORE UPDATE ON quote_audit BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER quote_audit_no_delete BEFORE DELETE ON quote_audit BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TABLE quote_retention_receipts (
 quote_id INTEGER PRIMARY KEY REFERENCES quotes(id),
 prior_revision INTEGER NOT NULL,
 revision INTEGER NOT NULL CHECK(revision=prior_revision+1),
 policy_sha256 TEXT NOT NULL CHECK(length(policy_sha256)=64),
 reason TEXT NOT NULL CHECK(reason IN ('DRAFT_IDLE','ISSUE_EXPIRED','REVOKED_IDLE','ARCHIVED_IDLE')),
 decision_ref TEXT NOT NULL,
 redacted_at INTEGER NOT NULL
);
CREATE TRIGGER quote_retention_guard BEFORE UPDATE ON quotes
WHEN json_type(OLD.draft_json,'$._retention')='object'
BEGIN SELECT RAISE(ABORT,'retention tombstone immutable'); END;
CREATE TRIGGER quote_retention_no_delete BEFORE DELETE ON quotes
WHEN json_type(OLD.draft_json,'$._retention')='object'
BEGIN SELECT RAISE(ABORT,'retention tombstone immutable'); END;
CREATE TRIGGER quote_retention_admit BEFORE UPDATE ON quotes
WHEN json_type(NEW.draft_json,'$._retention')='object' AND json_type(OLD.draft_json,'$._retention') IS NULL
BEGIN
 SELECT RAISE(ABORT,'invalid retention tombstone') WHERE OLD.locked_json IS NOT NULL OR json_array_length(OLD.reports_json) != 0 OR
 NEW.id!=OLD.id OR NEW.revision!=OLD.revision+1 OR NEW.draft_version!=OLD.draft_version OR
 NEW.event!='ARCHIVE' OR NEW.status!='archived' OR NEW.snapshot_json IS NOT NULL OR
 NEW.token_hash IS NOT NULL OR NEW.slug_hash IS NOT NULL OR NEW.issued_at IS NOT NULL OR
 NEW.expires_at IS NOT NULL OR NEW.locked_json IS NOT NULL OR NEW.reports_json!='[]' OR
 (OLD.status='issued' AND OLD.expires_at>NEW.updated_at) OR
 NEW.updated_at<OLD.updated_at OR
 EXISTS(SELECT 1 FROM json_each(NEW.draft_json) WHERE key NOT IN ('_retention','_createIntent')) OR
 (SELECT count(*) FROM json_each(NEW.draft_json,'$._retention'))!=4 OR
 EXISTS(SELECT 1 FROM json_each(NEW.draft_json,'$._retention') WHERE key NOT IN ('policySha256','reason','decisionRef','priorRevision')) OR
 json_extract(NEW.draft_json,'$._retention.priorRevision') IS NOT OLD.revision OR
 json_extract(NEW.draft_json,'$._createIntent.id') IS NOT json_extract(OLD.draft_json,'$._createIntent.id') OR
 (json_type(NEW.draft_json,'$._createIntent') IS NOT NULL AND
  (json_type(NEW.draft_json,'$._createIntent')!='object' OR (SELECT count(*) FROM json_each(NEW.draft_json,'$._createIntent'))!=1 OR
   json_type(NEW.draft_json,'$._createIntent.id')!='text'));
END;
CREATE TRIGGER quote_retention_receipt AFTER UPDATE ON quotes
WHEN json_type(NEW.draft_json,'$._retention')='object' AND json_type(OLD.draft_json,'$._retention') IS NULL
BEGIN
 INSERT INTO quote_retention_receipts(quote_id,prior_revision,revision,policy_sha256,reason,decision_ref,redacted_at)
 VALUES(NEW.id,OLD.revision,NEW.revision,json_extract(NEW.draft_json,'$._retention.policySha256'),
 json_extract(NEW.draft_json,'$._retention.reason'),json_extract(NEW.draft_json,'$._retention.decisionRef'),NEW.updated_at);
END;
CREATE TRIGGER quote_retention_receipt_no_update BEFORE UPDATE ON quote_retention_receipts
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER quote_retention_receipt_no_delete BEFORE DELETE ON quote_retention_receipts
BEGIN SELECT RAISE(ABORT,'append only'); END;
ALTER TABLE quotes ADD COLUMN center_id TEXT;
ALTER TABLE quotes ADD COLUMN creator_actor_id TEXT;
ALTER TABLE quotes ADD COLUMN creator_session_id TEXT;
ALTER TABLE quotes ADD COLUMN last_actor_id TEXT;
ALTER TABLE quotes ADD COLUMN last_session_id TEXT;
ALTER TABLE quotes ADD COLUMN last_responsibility_id TEXT;
ALTER TABLE quotes ADD COLUMN recipient_json TEXT;
CREATE TRIGGER quote_scoped_scope_immutable BEFORE UPDATE ON quotes WHEN OLD.center_id IS NOT NEW.center_id OR OLD.creator_actor_id IS NOT NEW.creator_actor_id OR OLD.creator_session_id IS NOT NEW.creator_session_id BEGIN SELECT RAISE(ABORT,'immutable origin'); END;
CREATE TRIGGER quote_scoped_scoped_insert BEFORE INSERT ON quotes WHEN NEW.center_id IS NOT NULL AND (NEW.creator_actor_id IS NULL OR NEW.creator_session_id IS NULL OR NEW.last_actor_id IS NOT NEW.creator_actor_id OR NEW.last_session_id IS NOT NEW.creator_session_id OR NEW.last_responsibility_id IS NULL OR NEW.recipient_json IS NULL OR NOT json_valid(NEW.recipient_json) OR NEW.status!='draft' OR NEW.revision!=1 OR NEW.event!='CREATE') BEGIN SELECT RAISE(ABORT,'invalid scoped create'); END;
CREATE TRIGGER quote_scoped_scoped_update BEFORE UPDATE ON quotes WHEN OLD.center_id IS NOT NULL AND (OLD.status!='draft' OR NEW.status!='draft' OR OLD.locked_json IS NOT NULL OR NEW.locked_json IS NOT NULL OR NEW.event!='UPDATE' OR NEW.revision!=OLD.revision+1 OR NEW.draft_version!=OLD.draft_version+1 OR NEW.last_actor_id IS NULL OR NEW.last_session_id IS NULL OR NEW.last_responsibility_id IS NULL OR NEW.recipient_json IS NULL OR NOT json_valid(NEW.recipient_json) OR json_extract(OLD.draft_json,'$._createIntent.id') IS NOT json_extract(NEW.draft_json,'$._createIntent.id') OR json_extract(OLD.draft_json,'$._createIntent.fingerprint') IS NOT json_extract(NEW.draft_json,'$._createIntent.fingerprint')) BEGIN SELECT RAISE(ABORT,'draft only'); END;
CREATE UNIQUE INDEX quote_scoped_scoped_create_intent ON quotes(json_extract(draft_json,'$._createIntent.id')) WHERE center_id IS NOT NULL;
CREATE TABLE quote_scoped_operator_audit(quote_id INTEGER NOT NULL REFERENCES quotes(id),revision INTEGER NOT NULL,center_id TEXT NOT NULL,actor_id TEXT NOT NULL,session_id TEXT NOT NULL,responsibility_id TEXT NOT NULL,event TEXT NOT NULL,PRIMARY KEY(quote_id,revision));
CREATE TRIGGER quote_scoped_audit_create AFTER INSERT ON quotes WHEN NEW.center_id IS NOT NULL BEGIN INSERT INTO quote_scoped_operator_audit VALUES(NEW.id,NEW.revision,NEW.center_id,NEW.last_actor_id,NEW.last_session_id,NEW.last_responsibility_id,NEW.event); END;
CREATE TRIGGER quote_scoped_audit_update AFTER UPDATE ON quotes WHEN NEW.center_id IS NOT NULL BEGIN INSERT INTO quote_scoped_operator_audit VALUES(NEW.id,NEW.revision,NEW.center_id,NEW.last_actor_id,NEW.last_session_id,NEW.last_responsibility_id,NEW.event); END;
CREATE TRIGGER quote_scoped_audit_immutable_update BEFORE UPDATE ON quote_scoped_operator_audit BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER quote_scoped_audit_immutable_delete BEFORE DELETE ON quote_scoped_operator_audit BEGIN SELECT RAISE(ABORT,'append only'); END;
ALTER TABLE quotes ADD COLUMN core_id TEXT;
ALTER TABLE quotes ADD COLUMN created_at INTEGER;
ALTER TABLE quotes ADD COLUMN policy_version TEXT;
CREATE UNIQUE INDEX quote_scoped_core_quote_id ON quotes(core_id) WHERE core_id IS NOT NULL;
CREATE INDEX quote_scoped_core_quote_center_drafts ON quotes(center_id,status,updated_at,core_id);
CREATE TRIGGER quote_scoped_core_scope_insert BEFORE INSERT ON quotes WHEN NEW.center_id IS NOT NULL AND
 (NEW.core_id IS NULL OR NEW.created_at IS NULL OR NEW.policy_version IS NULL OR length(NEW.policy_version)=0)
 BEGIN SELECT RAISE(ABORT,'missing scoped identity or policy'); END;
CREATE TRIGGER quote_scoped_core_identity_immutable BEFORE UPDATE ON quotes WHEN OLD.center_id IS NOT NULL AND
 (OLD.core_id IS NOT NEW.core_id OR OLD.created_at IS NOT NEW.created_at)
 BEGIN SELECT RAISE(ABORT,'immutable canonical identity'); END;
