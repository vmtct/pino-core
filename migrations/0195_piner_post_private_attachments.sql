-- PAP-2173 / PNR-APP-HUB. Private Post attachments and exclusive canonical media namespace.
CREATE TABLE piner_post_attachments (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 post_id TEXT NOT NULL REFERENCES piner_post_drafts(id) ON DELETE RESTRICT,
 student_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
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
CREATE TRIGGER piner_post_attachment_reserve BEFORE INSERT ON piner_post_attachments
WHEN NEW.state<>'RESERVED' OR NEW.version<>1 OR NEW.media_asset_id IS NOT NULL
 OR NOT EXISTS(SELECT 1 FROM piner_post_drafts p
 JOIN student_profiles s ON s.id=p.student_id AND s.status='ACTIVE'
 JOIN student_center_affiliations a ON a.student_profile_id=p.student_id AND a.center_id=p.center_id
 JOIN centers c ON c.id=p.center_id AND c.status='active'
 WHERE p.id=NEW.post_id AND p.student_id=NEW.student_id AND p.center_id=NEW.center_id
 AND p.version=NEW.post_version AND p.last_audit_event_id=NEW.last_audit_event_id
 AND p.updated_by_user_id=NEW.updated_by_user_id AND NEW.updated_by_user_id=NEW.created_by_user_id)
 OR (SELECT count(*) FROM piner_post_attachments WHERE post_id=NEW.post_id AND state<>'REVOKED')>=5
BEGIN SELECT RAISE(ABORT,'PINER_POST_ATTACHMENT_RESERVATION_INVALID'); END;
CREATE TRIGGER piner_post_attachment_transition BEFORE UPDATE ON piner_post_attachments
WHEN NEW.id<>OLD.id OR NEW.post_id<>OLD.post_id OR NEW.student_id<>OLD.student_id OR NEW.center_id<>OLD.center_id
 OR NEW.bucket<>OLD.bucket OR NEW.object_key<>OLD.object_key OR NEW.mime_type<>OLD.mime_type
 OR NEW.byte_size<>OLD.byte_size OR NEW.checksum_sha256<>OLD.checksum_sha256
 OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at OR NEW.created_by_user_id<>OLD.created_by_user_id
 OR NEW.version<>OLD.version+1 OR NEW.post_version<=OLD.post_version OR NEW.last_audit_event_id=OLD.last_audit_event_id
 OR NOT ((OLD.state='RESERVED' AND NEW.state IN ('READY','REVOKED')) OR (OLD.state='READY' AND NEW.state='REVOKED'))
 OR (NEW.state='REVOKED' AND (NEW.media_asset_id IS NOT OLD.media_asset_id OR NEW.storage_etag IS NOT OLD.storage_etag OR NEW.storage_version IS NOT OLD.storage_version))
 OR NOT EXISTS(SELECT 1 FROM piner_post_drafts p WHERE p.id=NEW.post_id AND p.student_id=NEW.student_id
 AND p.center_id=NEW.center_id AND p.version=NEW.post_version AND p.last_audit_event_id=NEW.last_audit_event_id
 AND p.updated_by_user_id=NEW.updated_by_user_id)
 OR (NEW.state='READY' AND (NEW.updated_at>=NEW.expires_at OR NOT EXISTS(
 SELECT 1 FROM piner_post_drafts p JOIN student_profiles s ON s.id=p.student_id AND s.status='ACTIVE'
 JOIN student_center_affiliations a ON a.student_profile_id=p.student_id AND a.center_id=p.center_id
 JOIN centers c ON c.id=p.center_id AND c.status='active' WHERE p.id=NEW.post_id)
 OR NOT EXISTS(SELECT 1 FROM media_assets m WHERE m.id=NEW.media_asset_id AND m.provider='r2'
 AND m.delivery_class='PROTECTED_MEMBER' AND m.status='ready' AND m.bucket=NEW.bucket
 AND m.object_key=NEW.object_key AND m.mime_type=NEW.mime_type AND m.byte_size=NEW.byte_size
 AND m.checksum_sha256=NEW.checksum_sha256)))
BEGIN SELECT RAISE(ABORT,'PINER_POST_ATTACHMENT_TRANSITION_INVALID'); END;
CREATE TRIGGER piner_post_attachment_no_delete BEFORE DELETE ON piner_post_attachments
BEGIN SELECT RAISE(ABORT,'PINER_POST_ATTACHMENT_REVOKE_REQUIRED'); END;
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
CREATE TRIGGER piner_post_attachment_receipt_scope BEFORE INSERT ON piner_post_attachment_receipts
WHEN NOT EXISTS(SELECT 1 FROM piner_post_attachments a WHERE a.id=NEW.attachment_id AND a.post_id=NEW.post_id
 AND a.center_id=NEW.center_id AND a.updated_by_user_id=NEW.actor_id AND a.post_version=NEW.committed_post_version
 AND a.version=NEW.committed_attachment_version AND ((NEW.action='RESERVE' AND a.state='RESERVED')
 OR (NEW.action='CONFIRM' AND a.state='READY') OR (NEW.action='REVOKE' AND a.state='REVOKED')))
BEGIN SELECT RAISE(ABORT,'PINER_POST_ATTACHMENT_RECEIPT_SCOPE'); END;

-- Post object namespace is permanently reserved to this lifecycle. A late put
-- cannot acquire canonical metadata after its reservation becomes terminal.
CREATE TRIGGER piner_post_media_namespace_insert BEFORE INSERT ON media_assets
WHEN substr(NEW.object_key,1,12)='piner/posts/' AND NOT EXISTS(
 SELECT 1 FROM piner_post_attachments a JOIN piner_post_drafts p ON p.id=a.post_id
 WHERE a.object_key=NEW.object_key AND a.bucket=NEW.bucket AND a.state='RESERVED'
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

-- Durable bounded internal sweep cursor; no user-facing route or production schedule.
CREATE TABLE piner_post_cleanup_cursor (
 bucket TEXT PRIMARY KEY NOT NULL CHECK(length(bucket) BETWEEN 3 AND 64),
 after_id TEXT CHECK(after_id IS NULL OR (length(after_id)=36 AND lower(after_id)=after_id AND substr(after_id,15,1)='7')),
 lease_token TEXT,
 lease_until TEXT,
 CHECK((lease_token IS NULL AND lease_until IS NULL) OR (lease_token IS NOT NULL AND lease_until IS NOT NULL))
);
