-- PAP-2422 / PAP-2409 PLT-ACCESS: Founder-approved schema successor.
-- No conversion, deletion, provisioning, grants or assignments.
-- Fail closed if the retired foundation identity exists at transition.
CREATE TABLE pap2409_staff_retirement_preflight (valid INTEGER NOT NULL CHECK(valid=1));
INSERT INTO pap2409_staff_retirement_preflight
SELECT 0 FROM access_roles WHERE lower(trim(role_key))='staff';
DROP TABLE pap2409_staff_retirement_preflight;

DROP TRIGGER access_staff_foundation_role_insert;
DROP TRIGGER access_staff_foundation_role_update;
DROP TRIGGER access_staff_foundation_role_delete;
DROP TRIGGER access_staff_foundation_permission_insert;
DROP TRIGGER access_staff_foundation_permission_update;
DROP TRIGGER access_staff_foundation_permission_delete;
DROP TRIGGER access_staff_foundation_assignment_insert;
DROP TRIGGER access_staff_foundation_assignment_update;
DROP TRIGGER access_staff_foundation_assignment_reactivation;

-- Retired system identity cannot be recreated; the canonical key belongs
-- to ordinary custom-role lifecycle only. Unrelated role policy is unchanged.
CREATE TRIGGER access_staff_custom_identity_insert
BEFORE INSERT ON access_roles
WHEN lower(trim(NEW.role_key))='staff' AND (NEW.role_key<>'staff' OR NEW.role_type<>'custom')
BEGIN
 SELECT RAISE(ABORT,'STAFF_CUSTOM_IDENTITY_REQUIRED');
END;
CREATE TRIGGER access_staff_custom_identity_update
BEFORE UPDATE OF role_key,role_type ON access_roles
WHEN (lower(trim(NEW.role_key))='staff' AND (NEW.role_key<>'staff' OR NEW.role_type<>'custom'))
 OR (OLD.role_key='staff' AND NEW.role_key<>OLD.role_key)
BEGIN
 SELECT RAISE(ABORT,'STAFF_CUSTOM_IDENTITY_REQUIRED');
END;
