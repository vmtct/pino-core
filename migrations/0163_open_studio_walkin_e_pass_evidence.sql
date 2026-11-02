-- PAP-1313: mandatory privately stored image of PH-presented PINO e-pass before consume.
-- Historical Passes remain untouched. No fabricated backfill.
PRAGMA foreign_keys=ON;
CREATE TABLE open_studio_walkin_e_pass_evidence(
 id TEXT PRIMARY KEY NOT NULL,
 pass_id TEXT NOT NULL REFERENCES open_studio_walkin_passes(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 staff_member_id TEXT NOT NULL,
 object_key TEXT NOT NULL UNIQUE,
 mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp')),
 byte_size INTEGER NOT NULL CHECK(byte_size BETWEEN 1 AND 8388608),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 captured_with_consent INTEGER NOT NULL CHECK(captured_with_consent=1),
 status TEXT NOT NULL DEFAULT 'STORED' CHECK(status IN ('STORED','CONSUMED')),
 created_at TEXT NOT NULL,
 consumed_at TEXT,
 CHECK ((status='STORED' AND consumed_at IS NULL) OR (status='CONSUMED' AND consumed_at IS NOT NULL))
);
CREATE INDEX idx_os_e_pass_evidence_pass ON open_studio_walkin_e_pass_evidence(pass_id,center_id,created_at);
CREATE TRIGGER os_e_pass_evidence_no_delete BEFORE DELETE ON open_studio_walkin_e_pass_evidence
BEGIN SELECT RAISE(ABORT,'OS_E_PASS_EVIDENCE_IMMUTABLE'); END;
CREATE TRIGGER os_e_pass_evidence_identity_immutable BEFORE UPDATE ON open_studio_walkin_e_pass_evidence
WHEN NEW.id<>OLD.id OR NEW.pass_id<>OLD.pass_id OR NEW.center_id<>OLD.center_id
 OR NEW.actor_user_id<>OLD.actor_user_id OR NEW.staff_member_id<>OLD.staff_member_id
 OR NEW.object_key<>OLD.object_key OR NEW.sha256<>OLD.sha256
 OR NEW.mime_type<>OLD.mime_type OR NEW.byte_size<>OLD.byte_size
 OR NEW.created_at<>OLD.created_at OR NEW.captured_with_consent<>OLD.captured_with_consent
 OR OLD.status='CONSUMED' OR (OLD.status='STORED' AND NEW.status<>'CONSUMED')
BEGIN SELECT RAISE(ABORT,'OS_E_PASS_EVIDENCE_IMMUTABLE'); END;
CREATE TRIGGER os_e_pass_required_before_consume BEFORE UPDATE OF status ON open_studio_walkin_passes
WHEN NEW.status='CONSUMED' AND NOT EXISTS (
 SELECT 1 FROM open_studio_walkin_e_pass_evidence ev
 WHERE ev.pass_id=OLD.id AND ev.center_id=OLD.center_id
 AND ev.actor_user_id=NEW.consumed_by_user_id AND ev.status='STORED'
)
BEGIN SELECT RAISE(ABORT,'OS_E_PASS_EVIDENCE_REQUIRED'); END;
