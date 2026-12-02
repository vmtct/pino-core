/** PAP-2512 SQL rehearsal only; not a numbered or deployable migration. */
export const historical=[
 "access_staff_foundation_role_insert","access_staff_foundation_role_update","access_staff_foundation_role_delete",
 "access_staff_foundation_permission_insert","access_staff_foundation_permission_update","access_staff_foundation_permission_delete",
 "access_staff_foundation_assignment_insert"
];
export const successor=[
 "CREATE TABLE pap2409_staff_retirement_guard(valid INTEGER NOT NULL CHECK(valid=1));",
 "INSERT INTO pap2409_staff_retirement_guard SELECT 0 FROM access_roles WHERE lower(trim(role_key))='staff';",
 "DROP TABLE pap2409_staff_retirement_guard;",
 ...historical.map(name=>"DROP TRIGGER "+name+";"),
 "CREATE TRIGGER access_staff_custom_key_insert BEFORE INSERT ON access_roles WHEN "+
 "(EXISTS(SELECT 1 FROM access_roles WHERE id=NEW.id AND lower(trim(role_key))='staff')) OR "+
 "(lower(trim(NEW.role_key))='staff' AND (NEW.role_key<>'staff' OR NEW.role_type<>'custom' OR NEW.status<>'active' OR NEW.archived_at IS NOT NULL OR "+
 "EXISTS(SELECT 1 FROM access_roles WHERE id=NEW.id OR lower(trim(role_key))='staff'))) "+
 "BEGIN SELECT RAISE(ABORT,'STAFF_CUSTOM_IDENTITY'); END;",
 "CREATE TRIGGER access_staff_custom_key_update BEFORE UPDATE ON access_roles WHEN "+
 "(lower(trim(OLD.role_key))='staff' OR lower(trim(NEW.role_key))='staff') AND "+
 "(OLD.role_key<>'staff' OR NEW.role_key<>OLD.role_key OR OLD.role_type<>'custom' OR NEW.role_type<>OLD.role_type OR NEW.id<>OLD.id OR NEW.created_at<>OLD.created_at OR OLD.status<>'active' OR "+
 "(NEW.status='active' AND NEW.archived_at IS NOT NULL) OR "+
 "(NEW.status='archived' AND (NEW.archived_at IS NULL OR EXISTS(SELECT 1 FROM access_role_assignments WHERE role_id=OLD.id AND status='active')))) "+
 "BEGIN SELECT RAISE(ABORT,'STAFF_CUSTOM_IDENTITY'); END;",
 "CREATE TRIGGER access_staff_custom_key_delete BEFORE DELETE ON access_roles WHEN lower(trim(OLD.role_key))='staff' "+
 "BEGIN SELECT RAISE(ABORT,'STAFF_CUSTOM_ARCHIVE_ONLY'); END;",
 "CREATE TRIGGER access_staff_custom_assignment_insert BEFORE INSERT ON access_role_assignments WHEN "+
 "EXISTS(SELECT 1 FROM access_roles WHERE id=NEW.role_id AND role_key='staff') AND "+
 "(NEW.scope_type<>'CENTER' OR NEW.scope_id IS NULL OR NOT EXISTS(SELECT 1 FROM centers WHERE id=NEW.scope_id AND status='active') OR "+
 "NOT EXISTS(SELECT 1 FROM access_roles WHERE id=NEW.role_id AND role_type='custom' AND status='active')) "+
 "BEGIN SELECT RAISE(ABORT,'STAFF_CUSTOM_CENTER_SCOPE'); END;"
].join("\n");
