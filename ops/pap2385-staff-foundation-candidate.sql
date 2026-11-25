-- PAP-2385 candidate only. Not a numbered migration or deployment artifact.
-- Reject legacy collisions; never silently promote a custom role.
CREATE TABLE pap2385_staff_collision_guard (valid INTEGER NOT NULL CHECK(valid=1));
INSERT INTO pap2385_staff_collision_guard
SELECT 0 FROM access_roles WHERE lower(trim(role_key))='staff';
DROP TABLE pap2385_staff_collision_guard;

CREATE TRIGGER access_staff_foundation_role_insert
BEFORE INSERT ON access_roles
WHEN EXISTS (SELECT 1 FROM access_roles WHERE id=NEW.id AND lower(trim(role_key))='staff')
 OR (lower(trim(NEW.role_key))='staff'
 AND (NEW.role_key<>'staff' OR NEW.role_type<>'system' OR NEW.status<>'active'
 OR NEW.display_name<>'Staff' OR NEW.archived_at IS NOT NULL
 OR EXISTS (SELECT 1 FROM access_roles WHERE lower(trim(role_key))='staff')))
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_RESERVED');
END;
CREATE TRIGGER access_staff_foundation_role_update
BEFORE UPDATE ON access_roles
WHEN lower(trim(OLD.role_key))='staff' OR lower(trim(NEW.role_key))='staff'
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_IMMUTABLE');
END;
CREATE TRIGGER access_staff_foundation_role_delete
BEFORE DELETE ON access_roles
WHEN lower(trim(OLD.role_key))='staff'
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_IMMUTABLE');
END;
CREATE TRIGGER access_staff_foundation_permission_insert
BEFORE INSERT ON access_role_permissions
WHEN EXISTS(SELECT 1 FROM access_roles WHERE id=NEW.role_id AND role_key='staff')
 AND (NOT EXISTS(SELECT 1 FROM access_permissions WHERE id=NEW.permission_id
 AND permission_key IN ('staff.profile.view_self','staff.schedule.view_self')
 AND access_kind='read' AND surface_applicability='TOS' AND contextual_policy='SELF_STAFF_ONLY'
 AND EXISTS(SELECT 1 FROM json_each(allowed_scopes_json) WHERE value='CENTER'))
 OR EXISTS(SELECT 1 FROM access_role_permissions WHERE role_id=NEW.role_id AND permission_id=NEW.permission_id))
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_GRANTS');
END;
CREATE TRIGGER access_staff_foundation_permission_update
BEFORE UPDATE ON access_role_permissions
WHEN EXISTS(SELECT 1 FROM access_roles WHERE id IN (OLD.role_id,NEW.role_id) AND role_key='staff')
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_GRANTS');
END;
CREATE TRIGGER access_staff_foundation_permission_delete
BEFORE DELETE ON access_role_permissions
WHEN EXISTS(SELECT 1 FROM access_roles WHERE id=OLD.role_id AND role_key='staff')
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_GRANTS');
END;
CREATE TRIGGER access_staff_foundation_assignment_insert
BEFORE INSERT ON access_role_assignments
WHEN EXISTS(SELECT 1 FROM access_roles WHERE id=NEW.role_id AND role_key='staff')
 AND (NEW.scope_type<>'CENTER' OR NEW.scope_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM centers WHERE id=NEW.scope_id AND status='active')
 OR (SELECT COUNT(*) FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
 WHERE rp.role_id=NEW.role_id AND p.permission_key IN ('staff.profile.view_self','staff.schedule.view_self')
 AND p.access_kind='read' AND p.surface_applicability='TOS' AND p.contextual_policy='SELF_STAFF_ONLY'
 AND EXISTS(SELECT 1 FROM json_each(p.allowed_scopes_json) WHERE value='CENTER'))<>2)
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_CENTER_SCOPE');
END;
CREATE TRIGGER access_staff_foundation_assignment_update
BEFORE UPDATE OF user_id,role_id,scope_type,scope_id ON access_role_assignments
WHEN EXISTS(SELECT 1 FROM access_roles WHERE id IN (OLD.role_id,NEW.role_id) AND role_key='staff')
 AND (NEW.user_id<>OLD.user_id OR NEW.role_id<>OLD.role_id OR NEW.scope_type<>OLD.scope_type
 OR NEW.scope_id IS NOT OLD.scope_id)
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_CENTER_SCOPE');
END;
CREATE TRIGGER access_staff_foundation_assignment_reactivation
BEFORE UPDATE OF status ON access_role_assignments
WHEN OLD.status='removed' AND NEW.status='active'
 AND EXISTS(SELECT 1 FROM access_roles WHERE id=OLD.role_id AND role_key='staff')
BEGIN
 SELECT RAISE(ABORT,'STAFF_FOUNDATION_CENTER_SCOPE');
END;
