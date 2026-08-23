-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE open_studio_member_path_center_assignments (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  house_membership_id TEXT NOT NULL REFERENCES house_memberships(id) ON DELETE RESTRICT,
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  effective_from TEXT NOT NULL,
  effective_until_exclusive TEXT CHECK(effective_until_exclusive IS NULL OR effective_until_exclusive>effective_from),
  assigned_at TEXT NOT NULL,
  assigned_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  assignment_reason TEXT CHECK(assignment_reason IS NULL OR length(trim(assignment_reason)) BETWEEN 1 AND 500),
  ended_at TEXT,
  ended_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  end_reason TEXT CHECK(end_reason IS NULL OR length(trim(end_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK((effective_until_exclusive IS NULL AND ended_at IS NULL AND ended_by_user_id IS NULL AND end_reason IS NULL) OR (effective_until_exclusive IS NOT NULL AND ended_at IS NOT NULL AND ended_by_user_id IS NOT NULL AND end_reason IS NOT NULL))
);
CREATE INDEX idx_open_studio_member_path_center_effective ON open_studio_member_path_center_assignments(house_membership_id,path_program_id,effective_from,effective_until_exclusive);
CREATE TRIGGER open_studio_member_path_center_overlap_insert BEFORE INSERT ON open_studio_member_path_center_assignments WHEN EXISTS(
  SELECT 1 FROM open_studio_member_path_center_assignments a WHERE a.house_membership_id=NEW.house_membership_id AND a.path_program_id=NEW.path_program_id AND NEW.effective_from<COALESCE(a.effective_until_exclusive,'9999-12-31T23:59:59.999Z') AND a.effective_from<COALESCE(NEW.effective_until_exclusive,'9999-12-31T23:59:59.999Z')
) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CENTER_ASSIGNMENT_CONFLICT'); END;
CREATE TRIGGER open_studio_member_path_center_update_guard BEFORE UPDATE ON open_studio_member_path_center_assignments WHEN NOT(
  OLD.effective_until_exclusive IS NULL AND NEW.effective_until_exclusive IS NOT NULL AND NEW.effective_until_exclusive>OLD.effective_from
  AND NEW.id=OLD.id AND NEW.house_membership_id=OLD.house_membership_id AND NEW.path_program_id=OLD.path_program_id AND NEW.center_id=OLD.center_id
  AND NEW.effective_from=OLD.effective_from AND NEW.assigned_at=OLD.assigned_at AND NEW.assigned_by_user_id IS OLD.assigned_by_user_id
  AND NEW.assignment_reason IS OLD.assignment_reason AND NEW.ended_at IS NOT NULL AND NEW.ended_by_user_id IS NOT NULL AND NEW.end_reason IS NOT NULL AND NEW.created_at=OLD.created_at
) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CENTER_ASSIGNMENT_IMMUTABLE'); END;
CREATE TRIGGER open_studio_member_path_center_delete_guard BEFORE DELETE ON open_studio_member_path_center_assignments BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CENTER_ASSIGNMENT_IMMUTABLE'); END;

CREATE TABLE open_studio_member_center_assignments (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  house_membership_id TEXT NOT NULL REFERENCES house_memberships(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  effective_from TEXT NOT NULL,
  effective_until_exclusive TEXT CHECK(effective_until_exclusive IS NULL OR effective_until_exclusive>effective_from),
  assigned_at TEXT NOT NULL,
  assigned_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  assignment_reason TEXT CHECK(assignment_reason IS NULL OR length(trim(assignment_reason)) BETWEEN 1 AND 500),
  ended_at TEXT,
  ended_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  end_reason TEXT CHECK(end_reason IS NULL OR length(trim(end_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK((effective_until_exclusive IS NULL AND ended_at IS NULL AND ended_by_user_id IS NULL AND end_reason IS NULL) OR (effective_until_exclusive IS NOT NULL AND ended_at IS NOT NULL AND ended_by_user_id IS NOT NULL AND end_reason IS NOT NULL))
);
CREATE INDEX idx_open_studio_member_center_effective ON open_studio_member_center_assignments(house_membership_id,effective_from,effective_until_exclusive);
CREATE TRIGGER open_studio_member_center_overlap_insert BEFORE INSERT ON open_studio_member_center_assignments WHEN EXISTS(
  SELECT 1 FROM open_studio_member_center_assignments a WHERE a.house_membership_id=NEW.house_membership_id AND NEW.effective_from<COALESCE(a.effective_until_exclusive,'9999-12-31T23:59:59.999Z') AND a.effective_from<COALESCE(NEW.effective_until_exclusive,'9999-12-31T23:59:59.999Z')
) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CENTER_ASSIGNMENT_CONFLICT'); END;
CREATE TRIGGER open_studio_member_center_update_guard BEFORE UPDATE ON open_studio_member_center_assignments WHEN NOT(
  OLD.effective_until_exclusive IS NULL AND NEW.effective_until_exclusive IS NOT NULL AND NEW.effective_until_exclusive>OLD.effective_from
  AND NEW.id=OLD.id AND NEW.house_membership_id=OLD.house_membership_id AND NEW.center_id=OLD.center_id AND NEW.effective_from=OLD.effective_from
  AND NEW.assigned_at=OLD.assigned_at AND NEW.assigned_by_user_id IS OLD.assigned_by_user_id AND NEW.assignment_reason IS OLD.assignment_reason
  AND NEW.ended_at IS NOT NULL AND NEW.ended_by_user_id IS NOT NULL AND NEW.end_reason IS NOT NULL AND NEW.created_at=OLD.created_at
) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CENTER_ASSIGNMENT_IMMUTABLE'); END;
CREATE TRIGGER open_studio_member_center_delete_guard BEFORE DELETE ON open_studio_member_center_assignments BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_CENTER_ASSIGNMENT_IMMUTABLE'); END;

CREATE TABLE open_studio_listings (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE RESTRICT,
  syllabus_id TEXT NOT NULL REFERENCES syllabi(id) ON DELETE RESTRICT,
  experience_type TEXT NOT NULL CHECK(experience_type IN ('KHAM_PHA','CAO_CAP','CHUYEN_DE')),
  booking_opens_at TEXT,
  booking_closes_at TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','PUBLISHED','CLOSED','CANCELLED')),
  published_at TEXT,
  closed_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(booking_opens_at IS NULL OR booking_closes_at IS NULL OR booking_closes_at>booking_opens_at),
  CHECK((status='DRAFT' AND published_at IS NULL AND closed_at IS NULL AND cancelled_at IS NULL) OR (status='PUBLISHED' AND published_at IS NOT NULL AND closed_at IS NULL AND cancelled_at IS NULL) OR (status='CLOSED' AND published_at IS NOT NULL AND closed_at IS NOT NULL AND cancelled_at IS NULL) OR (status='CANCELLED' AND closed_at IS NULL AND cancelled_at IS NOT NULL))
);
CREATE INDEX idx_open_studio_listings_discovery ON open_studio_listings(status,booking_opens_at,booking_closes_at,session_id);
CREATE TRIGGER open_studio_listing_catalog_insert BEFORE INSERT ON open_studio_listings WHEN NOT EXISTS(
  SELECT 1 FROM sessions x JOIN syllabi s ON s.id=NEW.syllabus_id WHERE x.id=NEW.session_id AND x.path_program_id=s.path_program_id
) OR (NEW.experience_type='CHUYEN_DE' AND NOT EXISTS(
  SELECT 1 FROM syllabi s LEFT JOIN piano_repertoire_items p ON p.id=s.piano_repertoire_item_id WHERE s.id=NEW.syllabus_id AND COALESCE(s.specialty_module_id,p.specialty_module_id) IS NOT NULL AND NOT(s.specialty_module_id IS NOT NULL AND p.specialty_module_id IS NOT NULL AND s.specialty_module_id<>p.specialty_module_id)
)) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_LISTING_INVALID'); END;
CREATE TRIGGER open_studio_listing_catalog_update BEFORE UPDATE OF syllabus_id,experience_type ON open_studio_listings WHEN NOT EXISTS(
  SELECT 1 FROM sessions x JOIN syllabi s ON s.id=NEW.syllabus_id WHERE x.id=NEW.session_id AND x.path_program_id=s.path_program_id
) OR (NEW.experience_type='CHUYEN_DE' AND NOT EXISTS(
  SELECT 1 FROM syllabi s LEFT JOIN piano_repertoire_items p ON p.id=s.piano_repertoire_item_id WHERE s.id=NEW.syllabus_id AND COALESCE(s.specialty_module_id,p.specialty_module_id) IS NOT NULL AND NOT(s.specialty_module_id IS NOT NULL AND p.specialty_module_id IS NOT NULL AND s.specialty_module_id<>p.specialty_module_id)
)) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_LISTING_INVALID'); END;
CREATE TRIGGER open_studio_listing_publish_guard BEFORE UPDATE OF status ON open_studio_listings WHEN NEW.status='PUBLISHED' AND NOT EXISTS(
  SELECT 1 FROM sessions x JOIN syllabi s ON s.id=OLD.syllabus_id WHERE x.id=OLD.session_id AND x.status='SCHEDULED' AND s.path_program_id=x.path_program_id AND s.publication_status='PUBLISHED'
) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_LISTING_INVALID'); END;
CREATE TRIGGER open_studio_listing_update_guard BEFORE UPDATE ON open_studio_listings WHEN NOT(
  NEW.id=OLD.id AND NEW.session_id=OLD.session_id AND NEW.version=OLD.version+1 AND (
    (OLD.status='DRAFT' AND NEW.status='DRAFT' AND NEW.published_at IS NULL AND NEW.closed_at IS NULL AND NEW.cancelled_at IS NULL)
    OR (OLD.status='DRAFT' AND NEW.status='PUBLISHED' AND NEW.syllabus_id=OLD.syllabus_id AND NEW.experience_type=OLD.experience_type AND NEW.booking_opens_at IS OLD.booking_opens_at AND NEW.booking_closes_at IS OLD.booking_closes_at AND NEW.published_at IS NOT NULL AND NEW.closed_at IS NULL AND NEW.cancelled_at IS NULL)
    OR (OLD.status='DRAFT' AND NEW.status='CANCELLED' AND NEW.syllabus_id=OLD.syllabus_id AND NEW.experience_type=OLD.experience_type AND NEW.booking_opens_at IS OLD.booking_opens_at AND NEW.booking_closes_at IS OLD.booking_closes_at AND NEW.cancelled_at IS NOT NULL)
    OR (OLD.status='PUBLISHED' AND NEW.status='CLOSED' AND NEW.syllabus_id=OLD.syllabus_id AND NEW.experience_type=OLD.experience_type AND NEW.booking_opens_at IS OLD.booking_opens_at AND NEW.booking_closes_at IS OLD.booking_closes_at AND NEW.published_at=OLD.published_at AND NEW.closed_at IS NOT NULL)
    OR (OLD.status='PUBLISHED' AND NEW.status='CANCELLED' AND NEW.syllabus_id=OLD.syllabus_id AND NEW.experience_type=OLD.experience_type AND NEW.booking_opens_at IS OLD.booking_opens_at AND NEW.booking_closes_at IS OLD.booking_closes_at AND NEW.published_at=OLD.published_at AND NEW.cancelled_at IS NOT NULL)
  )
) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_LISTING_INVALID'); END;
CREATE TRIGGER open_studio_listing_delete_guard BEFORE DELETE ON open_studio_listings BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_LISTING_HISTORY_IMMUTABLE'); END;

CREATE TABLE open_studio_passes (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  pass_class TEXT NOT NULL CHECK(pass_class IN ('MONTHLY_PATH','BRING_A_FRIEND')),
  house_membership_id TEXT NOT NULL REFERENCES house_memberships(id) ON DELETE RESTRICT,
  owner_student_profile_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
  path_program_id TEXT REFERENCES path_programs(id) ON DELETE RESTRICT,
  issuance_center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  issuance_period_key TEXT NOT NULL CHECK(
    issuance_period_key GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
    AND substr(issuance_period_key, 6, 2) BETWEEN '01' AND '12'
  ),
  issuance_ordinal INTEGER NOT NULL CHECK(issuance_ordinal>0),
  issued_at TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_until_exclusive TEXT NOT NULL CHECK(valid_until_exclusive>valid_from),
  issuance_policy_version_id TEXT NOT NULL REFERENCES policy_versions(id) ON DELETE RESTRICT,
  revoked_at TEXT,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  revoke_reason TEXT CHECK(revoke_reason IS NULL OR length(trim(revoke_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  CHECK((pass_class='MONTHLY_PATH' AND owner_student_profile_id IS NOT NULL AND path_program_id IS NOT NULL) OR (pass_class='BRING_A_FRIEND' AND owner_student_profile_id IS NULL AND path_program_id IS NULL)),
  CHECK((revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL AND revoke_reason IS NOT NULL))
);
CREATE UNIQUE INDEX idx_open_studio_monthly_path_issue ON open_studio_passes(house_membership_id,path_program_id,pass_class,issuance_period_key,issuance_ordinal) WHERE pass_class='MONTHLY_PATH';
CREATE UNIQUE INDEX idx_open_studio_baf_issue ON open_studio_passes(house_membership_id,pass_class,issuance_period_key,issuance_ordinal) WHERE pass_class='BRING_A_FRIEND';
CREATE INDEX idx_open_studio_pass_effective ON open_studio_passes(house_membership_id,valid_from,valid_until_exclusive,revoked_at);
CREATE TRIGGER open_studio_pass_owner_insert BEFORE INSERT ON open_studio_passes WHEN NOT EXISTS(
  SELECT 1 FROM house_memberships h WHERE h.id=NEW.house_membership_id AND (NEW.pass_class='BRING_A_FRIEND' OR h.student_id=NEW.owner_student_profile_id)
) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_PASS_INVALID'); END;
CREATE TRIGGER open_studio_pass_update_guard BEFORE UPDATE ON open_studio_passes WHEN NOT(
  OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.revoked_by_user_id IS NOT NULL AND NEW.revoke_reason IS NOT NULL
  AND NEW.id=OLD.id AND NEW.pass_class=OLD.pass_class AND NEW.house_membership_id=OLD.house_membership_id AND NEW.owner_student_profile_id IS OLD.owner_student_profile_id
  AND NEW.path_program_id IS OLD.path_program_id AND NEW.issuance_center_id=OLD.issuance_center_id AND NEW.issuance_period_key=OLD.issuance_period_key
  AND NEW.issuance_ordinal=OLD.issuance_ordinal AND NEW.issued_at=OLD.issued_at AND NEW.valid_from=OLD.valid_from AND NEW.valid_until_exclusive=OLD.valid_until_exclusive
  AND NEW.issuance_policy_version_id=OLD.issuance_policy_version_id AND NEW.created_at=OLD.created_at
) BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_PASS_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER open_studio_pass_delete_guard BEFORE DELETE ON open_studio_passes BEGIN SELECT RAISE(ABORT,'OPEN_STUDIO_PASS_HISTORY_IMMUTABLE'); END;
