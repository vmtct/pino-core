-- PAP-1537 | PAP-220 Staff (WFM-STAFF) | PAP-2358 Manual Staff Creation M2.
-- Additive Workforce affiliation only: never an Access role assignment.
-- Predecessor 0202_person_canonical_demographics.sql
-- SHA256 c2c3a82cd6cf1f7f302f3558e5d50b3dd566b2c364745dec041355eb872b1eab
CREATE TABLE workforce_staff_center_memberships (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','ENDED')),
  source TEXT NOT NULL CHECK(source IN ('HO_MANUAL_CREATE','AUTHORIZED_ASSIGNMENT')),
  source_reference TEXT NOT NULL CHECK(length(trim(source_reference)) BETWEEN 1 AND 200),
  created_at TEXT NOT NULL CHECK(julianday(created_at) IS NOT NULL),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL CHECK(julianday(updated_at) IS NOT NULL AND julianday(updated_at)>=julianday(created_at)),
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  ended_at TEXT,
  ended_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version>0),
  UNIQUE(source,source_reference,staff_member_id,center_id),
  CHECK((status='ACTIVE' AND ended_at IS NULL AND ended_by_user_id IS NULL)
    OR (status='ENDED' AND ended_at IS NOT NULL AND julianday(ended_at) IS NOT NULL
      AND julianday(ended_at)>=julianday(created_at) AND ended_by_user_id IS NOT NULL
      AND ended_at=updated_at AND ended_by_user_id=updated_by_user_id))
);
CREATE UNIQUE INDEX idx_workforce_staff_center_memberships_active_pair
  ON workforce_staff_center_memberships(staff_member_id,center_id) WHERE status='ACTIVE';
CREATE INDEX idx_workforce_staff_center_memberships_active_center
  ON workforce_staff_center_memberships(center_id,staff_member_id) WHERE status='ACTIVE';

CREATE TRIGGER workforce_staff_center_membership_insert_guard
BEFORE INSERT ON workforce_staff_center_memberships
BEGIN
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_INVALID_INITIAL_STATE')
  WHERE NEW.status<>'ACTIVE' OR NEW.version<>1 OR NEW.updated_at<>NEW.created_at OR NEW.updated_by_user_id<>NEW.created_by_user_id;
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_INACTIVE_PARTY')
  WHERE NOT EXISTS(SELECT 1 FROM workforce_staff_members WHERE id=NEW.staff_member_id AND status='active')
     OR NOT EXISTS(SELECT 1 FROM centers WHERE id=NEW.center_id AND status='active');
  -- Do not let INSERT OR REPLACE erase either active or historical provenance.
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_DUPLICATE')
  WHERE EXISTS(SELECT 1 FROM workforce_staff_center_memberships m
    WHERE m.id=NEW.id
       OR (m.staff_member_id=NEW.staff_member_id AND m.center_id=NEW.center_id
         AND (m.status='ACTIVE' OR (m.source=NEW.source AND m.source_reference=NEW.source_reference))));
END;

CREATE TRIGGER workforce_staff_center_membership_end_only
BEFORE UPDATE ON workforce_staff_center_memberships
BEGIN
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_IMMUTABLE')
  WHERE NEW.id<>OLD.id OR NEW.staff_member_id<>OLD.staff_member_id OR NEW.center_id<>OLD.center_id
     OR NEW.source<>OLD.source OR NEW.source_reference<>OLD.source_reference
     OR NEW.created_at<>OLD.created_at OR NEW.created_by_user_id<>OLD.created_by_user_id;
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_END_ONLY')
  WHERE OLD.status<>'ACTIVE' OR NEW.status<>'ENDED' OR NEW.version<>OLD.version+1
     OR julianday(NEW.updated_at)<julianday(OLD.updated_at);
END;

CREATE TRIGGER workforce_staff_center_membership_no_delete
BEFORE DELETE ON workforce_staff_center_memberships
BEGIN
  SELECT RAISE(ABORT,'STAFF_CENTER_MEMBERSHIP_NO_DELETE');
END;
