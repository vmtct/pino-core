-- PAP-2495 MIG-TBD candidate only; not an allocated or deployable migration.
-- Additive CHECK_OUT storage; preserve applied CHECK_IN schema and canonical timekeeping writer.
PRAGMA foreign_keys = ON;
CREATE TABLE workforce_checkout_photo_evidence (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 timekeeping_session_id TEXT NOT NULL UNIQUE REFERENCES workforce_timekeeping_sessions(id) ON DELETE RESTRICT,
 staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 client_upload_key TEXT NOT NULL CHECK(length(client_upload_key) BETWEEN 16 AND 128 AND client_upload_key NOT GLOB '*[^a-zA-Z0-9_-]*'),
 object_key TEXT NOT NULL UNIQUE CHECK(length(object_key)>0),
 mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/webp')),
 byte_size INTEGER NOT NULL CHECK(typeof(byte_size)='integer' AND byte_size BETWEEN 128 AND 358400),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 bound_at TEXT NOT NULL,
 delete_after TEXT,
 deleted_at TEXT,
 status TEXT NOT NULL DEFAULT 'BOUND' CHECK(status IN ('BOUND','DELETE_PENDING','DELETED')),
 UNIQUE(staff_member_id,client_upload_key),
 CHECK((status='DELETED' AND deleted_at IS NOT NULL AND delete_after IS NOT NULL AND deleted_at>=delete_after) OR (status<>'DELETED' AND deleted_at IS NULL)),
 CHECK(delete_after IS NULL OR delete_after>=bound_at)
);
CREATE INDEX idx_workforce_checkout_photo_center_staff ON workforce_checkout_photo_evidence(center_id,staff_member_id,bound_at);
CREATE INDEX idx_workforce_checkout_photo_retention ON workforce_checkout_photo_evidence(status,delete_after);
CREATE TRIGGER workforce_checkout_photo_insert_scope
BEFORE INSERT ON workforce_checkout_photo_evidence
WHEN NEW.status<>'BOUND' OR NOT EXISTS(SELECT 1 FROM workforce_timekeeping_sessions s WHERE s.id=NEW.timekeeping_session_id AND s.staff_member_id=NEW.staff_member_id AND s.center_id=NEW.center_id AND s.status='CLOSED' AND s.check_out_at IS NOT NULL AND NEW.bound_at>=s.check_out_at) OR NEW.object_key NOT IN ('timekeeping-checkout/'||NEW.center_id||'/'||NEW.staff_member_id||'/'||NEW.timekeeping_session_id||'/'||NEW.id||CASE NEW.mime_type WHEN 'image/jpeg' THEN '.jpg' WHEN 'image/webp' THEN '.webp' END)
BEGIN SELECT RAISE(ABORT,'PHOTO_SESSION_SCOPE'); END;
CREATE TRIGGER workforce_checkout_photo_update_guard
BEFORE UPDATE ON workforce_checkout_photo_evidence
WHEN NEW.id<>OLD.id OR NEW.timekeeping_session_id<>OLD.timekeeping_session_id OR NEW.staff_member_id<>OLD.staff_member_id OR NEW.center_id<>OLD.center_id OR NEW.client_upload_key<>OLD.client_upload_key OR NEW.object_key<>OLD.object_key OR NEW.mime_type<>OLD.mime_type OR NEW.byte_size<>OLD.byte_size OR NEW.sha256<>OLD.sha256 OR NEW.bound_at<>OLD.bound_at OR (OLD.delete_after IS NOT NULL AND NEW.delete_after IS NOT OLD.delete_after) OR NOT ((OLD.status='BOUND' AND NEW.status='BOUND') OR (OLD.status='BOUND' AND NEW.status='DELETE_PENDING' AND NEW.delete_after IS NOT NULL) OR (OLD.status='DELETE_PENDING' AND NEW.status='DELETED'))
BEGIN SELECT RAISE(ABORT,'PHOTO_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER workforce_checkout_photo_no_delete BEFORE DELETE ON workforce_checkout_photo_evidence
BEGIN SELECT RAISE(ABORT,'PHOTO_RECEIPT_DELETE_FORBIDDEN'); END;
CREATE TABLE workforce_checkout_photo_missing_events (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 session_id TEXT NOT NULL REFERENCES workforce_timekeeping_sessions(id) ON DELETE RESTRICT,
 staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 client_event_key TEXT NOT NULL CHECK(length(client_event_key) BETWEEN 16 AND 128 AND client_event_key NOT GLOB '*[^a-zA-Z0-9_-]*'),
 reason TEXT NOT NULL CHECK(reason IN ('CAMERA_DENIED','CAMERA_UNAVAILABLE','CAPTURE_CANCELLED','UPLOAD_FAILED')),
 recorded_at TEXT NOT NULL,
 UNIQUE(staff_member_id,client_event_key)
);
CREATE INDEX idx_workforce_checkout_photo_missing_session ON workforce_checkout_photo_missing_events(session_id,recorded_at,id);
CREATE TRIGGER workforce_checkout_photo_missing_scope
BEFORE INSERT ON workforce_checkout_photo_missing_events
WHEN NOT EXISTS(SELECT 1 FROM workforce_timekeeping_sessions s WHERE s.id=NEW.session_id AND s.staff_member_id=NEW.staff_member_id AND s.center_id=NEW.center_id AND s.status='CLOSED' AND s.check_out_at IS NOT NULL AND NEW.recorded_at>=s.check_out_at)
BEGIN SELECT RAISE(ABORT,'PHOTO_MISSING_SCOPE'); END;
CREATE TRIGGER workforce_checkout_photo_missing_no_update BEFORE UPDATE ON workforce_checkout_photo_missing_events
BEGIN SELECT RAISE(ABORT,'PHOTO_MISSING_IMMUTABLE'); END;
CREATE TRIGGER workforce_checkout_photo_missing_no_delete BEFORE DELETE ON workforce_checkout_photo_missing_events
BEGIN SELECT RAISE(ABORT,'PHOTO_MISSING_IMMUTABLE'); END;
CREATE TABLE workforce_checkout_photo_orphan_claims (
 object_key TEXT PRIMARY KEY NOT NULL,
 photo_id TEXT NOT NULL UNIQUE,
 session_id TEXT NOT NULL REFERENCES workforce_timekeeping_sessions(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
 etag TEXT NOT NULL,
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 uploaded_at TEXT NOT NULL,
 claimed_at TEXT NOT NULL,
 deleted_at TEXT,
 CHECK(claimed_at>=strftime('%Y-%m-%dT%H:%M:%fZ',uploaded_at,'+1 day')),
 CHECK(deleted_at IS NULL OR deleted_at>=claimed_at)
);
CREATE TRIGGER workforce_checkout_photo_orphan_claim_guard BEFORE INSERT ON workforce_checkout_photo_orphan_claims
WHEN EXISTS(SELECT 1 FROM workforce_checkout_photo_evidence p WHERE p.object_key=NEW.object_key OR p.id=NEW.photo_id)
 OR NOT EXISTS(SELECT 1 FROM workforce_timekeeping_sessions s WHERE s.id=NEW.session_id AND s.center_id=NEW.center_id AND s.staff_member_id=NEW.staff_member_id AND s.status='CLOSED' AND s.check_out_at IS NOT NULL AND NEW.uploaded_at>=s.check_out_at)
 OR NEW.object_key NOT IN ('timekeeping-checkout/'||NEW.center_id||'/'||NEW.staff_member_id||'/'||NEW.session_id||'/'||NEW.photo_id||'.jpg','timekeeping-checkout/'||NEW.center_id||'/'||NEW.staff_member_id||'/'||NEW.session_id||'/'||NEW.photo_id||'.webp')
BEGIN SELECT RAISE(ABORT,'PHOTO_ORPHAN_SCOPE'); END;
CREATE TRIGGER workforce_checkout_photo_orphan_fence BEFORE INSERT ON workforce_checkout_photo_evidence
WHEN EXISTS(SELECT 1 FROM workforce_checkout_photo_orphan_claims o WHERE o.object_key=NEW.object_key OR o.photo_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'PHOTO_ORPHAN_FENCED'); END;
CREATE TRIGGER workforce_checkout_photo_orphan_update_guard BEFORE UPDATE ON workforce_checkout_photo_orphan_claims
WHEN NEW.object_key<>OLD.object_key OR NEW.photo_id<>OLD.photo_id OR NEW.session_id<>OLD.session_id OR NEW.center_id<>OLD.center_id OR NEW.staff_member_id<>OLD.staff_member_id OR NEW.etag<>OLD.etag OR NEW.sha256<>OLD.sha256 OR NEW.uploaded_at<>OLD.uploaded_at OR NEW.claimed_at<>OLD.claimed_at OR OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL
BEGIN SELECT RAISE(ABORT,'PHOTO_ORPHAN_IMMUTABLE'); END;
CREATE TRIGGER workforce_checkout_photo_orphan_no_delete BEFORE DELETE ON workforce_checkout_photo_orphan_claims
BEGIN SELECT RAISE(ABORT,'PHOTO_ORPHAN_IMMUTABLE'); END;
CREATE TRIGGER workforce_checkout_photo_retention_insert_guard BEFORE INSERT ON workforce_checkout_photo_evidence
WHEN (SELECT COUNT(*) FROM payroll_staff_settlements f JOIN workforce_timekeeping_sessions s ON s.id=NEW.timekeeping_session_id AND f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id AND s.work_date BETWEEN f.period_start_date AND f.period_end_date WHERE f.status='FINALIZED')>1
 OR NEW.delete_after IS NOT (SELECT strftime('%Y-%m-%dT%H:%M:%fZ',f.finalized_at,'+15 days') FROM payroll_staff_settlements f JOIN workforce_timekeeping_sessions s ON s.id=NEW.timekeeping_session_id AND f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id AND s.work_date BETWEEN f.period_start_date AND f.period_end_date WHERE f.status='FINALIZED' LIMIT 1)
 OR EXISTS(SELECT 1 FROM payroll_staff_settlements f JOIN workforce_timekeeping_sessions s ON s.id=NEW.timekeeping_session_id AND f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id AND s.work_date BETWEEN f.period_start_date AND f.period_end_date WHERE f.status='FINALIZED' AND (strftime('%Y-%m-%dT%H:%M:%fZ',f.finalized_at,'+15 days') IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ',f.finalized_at,'+15 days')<=NEW.bound_at))
BEGIN SELECT RAISE(ABORT,'PHOTO_RETENTION_STALE'); END;

CREATE TABLE workforce_photo_lifecycle_cursor (
 phase TEXT PRIMARY KEY NOT NULL CHECK(phase IN ('CHECK_IN','CHECK_OUT')),
 pending_after TEXT CHECK(pending_after IS NULL OR length(pending_after) BETWEEN 1 AND 512),
 object_cursor TEXT CHECK(object_cursor IS NULL OR length(object_cursor) BETWEEN 1 AND 4096),
 retention_due_after TEXT CHECK(retention_due_after IS NULL OR length(retention_due_after)=24),
 retention_id_after TEXT CHECK(retention_id_after IS NULL OR (length(retention_id_after)=36 AND lower(retention_id_after)=retention_id_after AND substr(retention_id_after,15,1)='7')),
 lease_token TEXT,
 lease_until TEXT,
 CHECK((retention_due_after IS NULL AND retention_id_after IS NULL) OR (retention_due_after IS NOT NULL AND retention_id_after IS NOT NULL)),
 CHECK((lease_token IS NULL AND lease_until IS NULL) OR (lease_token IS NOT NULL AND lease_until IS NOT NULL))
);
