-- PAP-2392 / PAP-2358 / WFM-STAFF. MIG-TBD, isolated draft only.
-- Narrow employment-independent initial HO manual affiliation; all other guards unchanged.
DROP TRIGGER workforce_staff_center_membership_insert_guard;
CREATE TRIGGER workforce_staff_center_membership_insert_guard
BEFORE INSERT ON workforce_staff_center_memberships
BEGIN
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_INVALID_INITIAL_STATE')
  WHERE NEW.status<>'ACTIVE' OR NEW.version<>1 OR NEW.updated_at<>NEW.created_at OR NEW.updated_by_user_id<>NEW.created_by_user_id;
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_INACTIVE_PARTY')
  WHERE NOT EXISTS(SELECT 1 FROM workforce_staff_members WHERE id=NEW.staff_member_id AND (status='active' OR (status='inactive' AND NEW.source='HO_MANUAL_CREATE')))
     OR NOT EXISTS(SELECT 1 FROM centers WHERE id=NEW.center_id AND status='active');
  -- Do not let INSERT OR REPLACE erase either active or historical provenance.
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_DUPLICATE')
  WHERE EXISTS(SELECT 1 FROM workforce_staff_center_memberships m
    WHERE m.id=NEW.id
       OR (m.staff_member_id=NEW.staff_member_id AND m.center_id=NEW.center_id
         AND (m.status='ACTIVE' OR (m.source=NEW.source AND m.source_reference=NEW.source_reference))));
END;

-- Preserve historical receipts; the new contract records only initial state.
ALTER TABLE workforce_manual_staff_creation_receipts ADD COLUMN initial_staff_status TEXT CHECK(initial_staff_status IS NULL OR initial_staff_status='inactive');
CREATE TRIGGER workforce_manual_staff_receipt_inactive_guard
BEFORE INSERT ON workforce_manual_staff_creation_receipts
BEGIN
  SELECT RAISE(ABORT,'MANUAL_STAFF_RECEIPT_INACTIVE_RECORD_ONLY')
  WHERE NEW.initial_staff_status IS NOT 'inactive'
    OR NEW.fingerprint_scheme<>'PROFILE_SHA256_V1'
    OR NEW.access_user_id IS NOT NULL OR NEW.assignment_id IS NOT NULL
    OR NOT EXISTS(SELECT 1 FROM workforce_staff_members WHERE id=NEW.staff_member_id AND status='inactive');
END;
