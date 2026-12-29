-- Isolated IAP Quote database. No Core tables, IDs or bindings.
CREATE TABLE IF NOT EXISTS quotes (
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
CREATE TABLE IF NOT EXISTS quote_audit (
 quote_id INTEGER NOT NULL REFERENCES quotes(id),
 revision INTEGER NOT NULL, event TEXT NOT NULL, event_at INTEGER NOT NULL,
 issued_slug_hash TEXT UNIQUE CHECK(issued_slug_hash IS NULL OR length(issued_slug_hash)=64),
 PRIMARY KEY(quote_id,revision)
);
CREATE TRIGGER IF NOT EXISTS quote_audit_create AFTER INSERT ON quotes BEGIN
 INSERT INTO quote_audit(quote_id,revision,event,event_at) VALUES(NEW.id,NEW.revision,NEW.event,NEW.updated_at);
END;
CREATE TRIGGER IF NOT EXISTS quote_audit_change AFTER UPDATE ON quotes BEGIN
 INSERT INTO quote_audit(quote_id,revision,event,event_at,issued_slug_hash) VALUES(NEW.id,NEW.revision,NEW.event,NEW.updated_at,CASE WHEN NEW.event='ISSUE' THEN NEW.slug_hash ELSE NULL END);
END;
CREATE TRIGGER IF NOT EXISTS quote_audit_no_update BEFORE UPDATE ON quote_audit BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER IF NOT EXISTS quote_audit_no_delete BEFORE DELETE ON quote_audit BEGIN SELECT RAISE(ABORT,'append only'); END;
