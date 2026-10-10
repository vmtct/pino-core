-- PAP-436: make archived Path a statement-time fence for Specialty descendant writes.
-- Trigger checks run inside the mutating SQLite/D1 transaction, closing preflight TOCTOU races.
PRAGMA foreign_keys = ON;

CREATE TRIGGER specialty_family_active_path_insert BEFORE INSERT ON specialty_families
WHEN NOT EXISTS(SELECT 1 FROM path_programs p WHERE p.id=NEW.path_program_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_family_active_path_update BEFORE UPDATE ON specialty_families
WHEN NOT EXISTS(SELECT 1 FROM path_programs p WHERE p.id=NEW.path_program_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;

CREATE TRIGGER specialty_module_active_path_insert BEFORE INSERT ON specialty_modules
WHEN NOT EXISTS(SELECT 1 FROM specialty_families f JOIN path_programs p ON p.id=f.path_program_id WHERE f.id=NEW.family_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_module_active_path_update BEFORE UPDATE ON specialty_modules
WHEN NOT EXISTS(SELECT 1 FROM specialty_families f JOIN path_programs p ON p.id=f.path_program_id WHERE f.id=NEW.family_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;

CREATE TRIGGER specialty_prerequisite_active_path_insert BEFORE INSERT ON specialty_prerequisites
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=NEW.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_prerequisite_active_path_delete BEFORE DELETE ON specialty_prerequisites
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=OLD.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;

CREATE TRIGGER specialty_offer_active_path_insert BEFORE INSERT ON specialty_offers
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=NEW.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_offer_active_path_update BEFORE UPDATE ON specialty_offers
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=NEW.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;

CREATE TRIGGER specialty_reward_active_path_insert BEFORE INSERT ON specialty_reward_definitions
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=NEW.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_reward_active_path_update BEFORE UPDATE ON specialty_reward_definitions
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=NEW.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;

CREATE TRIGGER specialty_purchase_active_path_insert BEFORE INSERT ON specialty_purchases
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=NEW.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_entitlement_active_path_insert BEFORE INSERT ON specialty_entitlements
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=NEW.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_entitlement_active_path_update BEFORE UPDATE ON specialty_entitlements
WHEN NOT EXISTS(SELECT 1 FROM specialty_modules m JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE m.id=NEW.specialty_module_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;

CREATE TRIGGER specialty_claim_active_path_insert BEFORE INSERT ON specialty_unit_claims
WHEN NOT EXISTS(SELECT 1 FROM specialty_allocations a JOIN specialty_modules m ON m.id=a.specialty_module_id JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE a.id=NEW.specialty_allocation_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_completion_active_path_insert BEFORE INSERT ON specialty_completions
WHEN NOT EXISTS(SELECT 1 FROM specialty_allocations a JOIN specialty_modules m ON m.id=a.specialty_module_id JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE a.id=NEW.specialty_allocation_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;

CREATE TRIGGER specialty_physical_reward_active_path_insert BEFORE INSERT ON specialty_physical_reward_grants
WHEN NOT EXISTS(SELECT 1 FROM specialty_completions c JOIN specialty_allocations a ON a.id=c.specialty_allocation_id JOIN specialty_modules m ON m.id=a.specialty_module_id JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE c.id=NEW.specialty_completion_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER specialty_physical_reward_active_path_update BEFORE UPDATE ON specialty_physical_reward_grants
WHEN NOT EXISTS(SELECT 1 FROM specialty_completions c JOIN specialty_allocations a ON a.id=c.specialty_allocation_id JOIN specialty_modules m ON m.id=a.specialty_module_id JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE c.id=NEW.specialty_completion_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
CREATE TRIGGER pinoria_student_relic_active_path_insert BEFORE INSERT ON pinoria_student_relic_grants
WHEN NOT EXISTS(SELECT 1 FROM specialty_completions c JOIN specialty_allocations a ON a.id=c.specialty_allocation_id JOIN specialty_modules m ON m.id=a.specialty_module_id JOIN specialty_families f ON f.id=m.family_id JOIN path_programs p ON p.id=f.path_program_id WHERE c.id=NEW.specialty_completion_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END;
