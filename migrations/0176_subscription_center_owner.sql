-- PAP-1350 / Epic PAP-1100; downstream PAP-1518 / PAP-1491 SPEC-UNLOCK.
-- Additive, legacy NULL=unknown, no inferred backfill. LF only.
PRAGMA foreign_keys = ON;
ALTER TABLE subscriptions ADD COLUMN center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT;
CREATE INDEX idx_subscriptions_center_student_path ON subscriptions(center_id,student_profile_id,path_program_id,lifecycle) WHERE center_id IS NOT NULL;
CREATE TRIGGER subscription_sale_center_required BEFORE INSERT ON subscriptions
WHEN NEW.commercial_reference LIKE 'bill:%' AND NEW.center_id IS NULL
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SALE_CENTER_REQUIRED'); END;
CREATE TRIGGER subscription_center_valid_insert BEFORE INSERT ON subscriptions
WHEN NEW.center_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_CENTER_INVALID'); END;
CREATE TRIGGER subscription_center_immutable BEFORE UPDATE OF center_id ON subscriptions
WHEN NEW.center_id IS NOT OLD.center_id
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_CENTER_IMMUTABLE'); END;

-- PAP-1350: prove Student owning Center again inside the atomic Sale INSERT.
-- Preflight alone is TOCTOU; this trigger refuses revocation/transfer races.
CREATE TRIGGER subscription_sale_center_student_proof_insert
BEFORE INSERT ON subscriptions
WHEN NEW.commercial_reference LIKE 'bill:%'
  AND NOT EXISTS (SELECT 1 FROM student_center_affiliations a
                  WHERE a.student_profile_id=NEW.student_profile_id
                    AND a.center_id=NEW.center_id)
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SALE_CENTER_STUDENT_PROOF_REQUIRED'); END;
