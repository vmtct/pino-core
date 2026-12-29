-- PAP-2718 disposable qualification schema; NOT a production migration.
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
 SELECT CASE WHEN OLD.locked_json IS NOT NULL OR json_array_length(OLD.reports_json) != 0 OR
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
   json_type(NEW.draft_json,'$._createIntent.id')!='text'))
 THEN RAISE(ABORT,'invalid retention tombstone') END;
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
