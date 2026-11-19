-- PAP-2202 PLT-GUEST SQL rehearsal only; NOT a numbered migration.
-- Cutover fence: deploy only with compatible BO writes. Existing UNKNOWN rows remain readable.
ALTER TABLE mytime_guest_profiles ADD COLUMN category TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK(category IN ('ADULT','MINOR','UNKNOWN'));
ALTER TABLE mytime_guest_profiles ADD COLUMN guardian_parent_user_id TEXT REFERENCES parent_users(id) ON DELETE RESTRICT;
ALTER TABLE mytime_guest_profiles ADD COLUMN guardian_relationship TEXT CHECK(guardian_relationship IS NULL OR guardian_relationship IN ('PARENT','GUARDIAN','OTHER'));
CREATE INDEX idx_guest_guardian_parent ON mytime_guest_profiles(guardian_parent_user_id) WHERE guardian_parent_user_id IS NOT NULL;
CREATE TRIGGER guest_intake_insert_guard BEFORE INSERT ON mytime_guest_profiles WHEN NEW.category NOT IN ('ADULT','MINOR')
 OR NEW.name IS NULL OR NEW.gender IS NULL
 OR (NEW.category='ADULT' AND (NEW.phone IS NULL OR NEW.guardian_parent_user_id IS NOT NULL OR NEW.guardian_relationship IS NOT NULL))
 OR (NEW.category='MINOR' AND (NEW.guardian_parent_user_id IS NULL OR NEW.guardian_relationship IS NULL OR NOT EXISTS (
 SELECT 1 FROM parent_users p JOIN centers c ON c.id=NEW.center_id AND c.status='active'
 WHERE p.id=NEW.guardian_parent_user_id AND p.status='ACTIVE'
 AND EXISTS(SELECT 1 FROM parent_contact_identifiers i WHERE i.parent_user_id=p.id AND i.identifier_type='PHONE' AND i.retired_at IS NULL)
 AND (EXISTS(SELECT 1 FROM parent_center_affiliations pa WHERE pa.parent_user_id=p.id AND pa.center_id=c.id AND pa.status='ACTIVE')
 OR EXISTS(SELECT 1 FROM guardian_relationships gr JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
 WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=NEW.updated_at AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>NEW.updated_at)
 AND (EXISTS(SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=c.id)
 OR EXISTS(SELECT 1 FROM subscriptions su JOIN enrollments en ON en.subscription_id=su.id JOIN running_classes rc ON rc.id=en.running_class_id
 WHERE su.student_profile_id=sp.id AND su.lifecycle='ACTIVE' AND rc.center_id=c.id
 AND en.effective_from_local_date<=date(NEW.updated_at,'+7 hours')
 AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>date(NEW.updated_at,'+7 hours'))))))
)))
BEGIN SELECT RAISE(ABORT,'GUEST_INTAKE_INVALID'); END;
CREATE TRIGGER guest_intake_update_guard BEFORE UPDATE ON mytime_guest_profiles WHEN NEW.category NOT IN ('ADULT','MINOR')
 OR NEW.name IS NULL OR NEW.gender IS NULL
 OR (NEW.category='ADULT' AND (NEW.phone IS NULL OR NEW.guardian_parent_user_id IS NOT NULL OR NEW.guardian_relationship IS NOT NULL))
 OR (NEW.category='MINOR' AND (NEW.guardian_parent_user_id IS NULL OR NEW.guardian_relationship IS NULL OR NOT EXISTS (
 SELECT 1 FROM parent_users p JOIN centers c ON c.id=NEW.center_id AND c.status='active'
 WHERE p.id=NEW.guardian_parent_user_id AND p.status='ACTIVE'
 AND EXISTS(SELECT 1 FROM parent_contact_identifiers i WHERE i.parent_user_id=p.id AND i.identifier_type='PHONE' AND i.retired_at IS NULL)
 AND (EXISTS(SELECT 1 FROM parent_center_affiliations pa WHERE pa.parent_user_id=p.id AND pa.center_id=c.id AND pa.status='ACTIVE')
 OR EXISTS(SELECT 1 FROM guardian_relationships gr JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
 WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=NEW.updated_at AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>NEW.updated_at)
 AND (EXISTS(SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=c.id)
 OR EXISTS(SELECT 1 FROM subscriptions su JOIN enrollments en ON en.subscription_id=su.id JOIN running_classes rc ON rc.id=en.running_class_id
 WHERE su.student_profile_id=sp.id AND su.lifecycle='ACTIVE' AND rc.center_id=c.id
 AND en.effective_from_local_date<=date(NEW.updated_at,'+7 hours')
 AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>date(NEW.updated_at,'+7 hours'))))))
)))
BEGIN SELECT RAISE(ABORT,'GUEST_INTAKE_INVALID'); END;
