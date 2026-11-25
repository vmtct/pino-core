-- PAP-2375 / PAP-2358 / WFM-STAFF. MIG-0204: immutable manual Staff creation receipt.
-- Receipt only; never grants Access or creates credentials.
CREATE TABLE workforce_manual_staff_creation_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  key_hash TEXT NOT NULL CHECK(length(key_hash)=64 AND key_hash NOT GLOB '*[^0-9a-f]*'),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND request_fingerprint NOT GLOB '*[^0-9a-f]*'),
  fingerprint_scheme TEXT NOT NULL CHECK(fingerprint_scheme IN ('PROFILE_SHA256_V1','LOGIN_HMAC_SHA256_V1')),
  staff_member_id TEXT NOT NULL UNIQUE REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
  membership_id TEXT NOT NULL UNIQUE REFERENCES workforce_staff_center_memberships(id) ON DELETE RESTRICT,
  access_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  assignment_id TEXT REFERENCES access_role_assignments(id) ON DELETE RESTRICT,
  committed_at TEXT NOT NULL CHECK(julianday(committed_at) IS NOT NULL),
  UNIQUE(actor_user_id,center_id,key_hash),
  CHECK((fingerprint_scheme='PROFILE_SHA256_V1' AND access_user_id IS NULL AND assignment_id IS NULL)
    OR (fingerprint_scheme='LOGIN_HMAC_SHA256_V1' AND access_user_id IS NOT NULL AND assignment_id IS NOT NULL))
);
CREATE TRIGGER workforce_manual_staff_receipt_insert_guard
BEFORE INSERT ON workforce_manual_staff_creation_receipts
BEGIN
  SELECT RAISE(ABORT,'MANUAL_STAFF_RECEIPT_DUPLICATE')
  WHERE EXISTS(SELECT 1 FROM workforce_manual_staff_creation_receipts r
    WHERE r.id=NEW.id OR r.staff_member_id=NEW.staff_member_id OR r.membership_id=NEW.membership_id
      OR (r.actor_user_id=NEW.actor_user_id AND r.center_id=NEW.center_id AND r.key_hash=NEW.key_hash));
  SELECT RAISE(ABORT,'MANUAL_STAFF_RECEIPT_IDENTITY_MISMATCH')
  WHERE NOT EXISTS(SELECT 1 FROM person_staff_member_links l
    WHERE l.staff_member_id=NEW.staff_member_id AND l.person_id=NEW.person_id)
  OR NOT EXISTS(SELECT 1 FROM workforce_staff_center_memberships m
    WHERE m.id=NEW.membership_id AND m.staff_member_id=NEW.staff_member_id AND m.center_id=NEW.center_id
      AND m.source='HO_MANUAL_CREATE' AND m.source_reference=NEW.id AND m.status='ACTIVE'
      AND m.created_by_user_id=NEW.actor_user_id AND m.created_at=NEW.committed_at AND m.version=1);
  SELECT RAISE(ABORT,'MANUAL_STAFF_RECEIPT_ACCOUNT_MISMATCH')
  WHERE (NEW.access_user_id IS NULL AND EXISTS(SELECT 1 FROM access_users u WHERE u.staff_member_id=NEW.staff_member_id))
    OR (NEW.access_user_id IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM access_users u JOIN access_role_assignments a ON a.user_id=u.id
      JOIN access_roles r ON r.id=a.role_id
      JOIN access_staff_password_credentials c ON c.user_id=u.id
      WHERE u.id=NEW.access_user_id AND u.staff_member_id=NEW.staff_member_id AND u.status='active'
      AND a.id=NEW.assignment_id AND a.scope_type='CENTER' AND a.scope_id=NEW.center_id AND a.status='active'
      AND r.status='active' AND r.role_key<>'founder'));
END;
CREATE TRIGGER workforce_manual_staff_receipt_update_guard
BEFORE UPDATE ON workforce_manual_staff_creation_receipts
BEGIN SELECT RAISE(ABORT,'MANUAL_STAFF_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER workforce_manual_staff_receipt_delete_guard
BEFORE DELETE ON workforce_manual_staff_creation_receipts
BEGIN SELECT RAISE(ABORT,'MANUAL_STAFF_RECEIPT_IMMUTABLE'); END;
