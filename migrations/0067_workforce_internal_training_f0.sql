-- WFM-TRAIN F0: Staff internal training and qualification authority.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_training_modules (
  id TEXT PRIMARY KEY NOT NULL,
  module_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','RETIRED')) DEFAULT 'DRAFT',
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE workforce_training_module_versions (
  id TEXT PRIMARY KEY NOT NULL,
  module_id TEXT NOT NULL REFERENCES workforce_training_modules(id),
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  status TEXT NOT NULL CHECK (status IN ('DRAFT','PUBLISHED')) DEFAULT 'DRAFT',
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  summary TEXT,
  track TEXT,
  lessons_json TEXT NOT NULL CHECK (json_valid(lessons_json) AND json_type(lessons_json) = 'array'),
  assessment_threshold INTEGER CHECK (assessment_threshold IS NULL OR assessment_threshold BETWEEN 0 AND 100),
  requires_signoff INTEGER NOT NULL CHECK (requires_signoff IN (0,1)) DEFAULT 0,
  qualification_code TEXT,
  policy_reference TEXT,
  revision INTEGER NOT NULL CHECK (revision >= 1) DEFAULT 1,
  published_at TEXT,
  published_by_user_id TEXT REFERENCES access_users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(module_id, version_number)
);

CREATE TRIGGER workforce_training_published_version_immutable
BEFORE UPDATE ON workforce_training_module_versions
WHEN OLD.status = 'PUBLISHED'
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_TRAINING_PUBLISHED_VERSION_IMMUTABLE');
END;

CREATE TRIGGER workforce_training_published_version_delete_immutable
BEFORE DELETE ON workforce_training_module_versions
WHEN OLD.status = 'PUBLISHED'
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_TRAINING_PUBLISHED_VERSION_IMMUTABLE');
END;

CREATE TABLE workforce_training_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id),
  module_version_id TEXT NOT NULL REFERENCES workforce_training_module_versions(id),
  status TEXT NOT NULL CHECK (status IN ('ASSIGNED','IN_PROGRESS','COMPLETION_PENDING','COMPLETED')) DEFAULT 'ASSIGNED',
  due_date TEXT,
  assignment_reason TEXT NOT NULL,
  assigned_by_user_id TEXT NOT NULL REFERENCES access_users(id),
  assigned_at TEXT NOT NULL,
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(staff_member_id, module_version_id)
);

CREATE INDEX idx_workforce_training_assignments_staff_status
ON workforce_training_assignments(staff_member_id, status, due_date);

CREATE TABLE workforce_training_lesson_completions (
  assignment_id TEXT NOT NULL REFERENCES workforce_training_assignments(id),
  lesson_key TEXT NOT NULL,
  completed_by_user_id TEXT NOT NULL REFERENCES access_users(id),
  completed_at TEXT NOT NULL,
  PRIMARY KEY (assignment_id, lesson_key)
);

CREATE TABLE workforce_training_assessment_results (
  id TEXT PRIMARY KEY NOT NULL,
  assignment_id TEXT NOT NULL REFERENCES workforce_training_assignments(id),
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  passed INTEGER NOT NULL CHECK (passed IN (0,1)),
  attempted_by_user_id TEXT NOT NULL REFERENCES access_users(id),
  attempted_at TEXT NOT NULL
);

CREATE INDEX idx_workforce_training_assessments_assignment
ON workforce_training_assessment_results(assignment_id, attempted_at DESC);

CREATE TABLE workforce_training_signoffs (
  id TEXT PRIMARY KEY NOT NULL,
  assignment_id TEXT NOT NULL UNIQUE REFERENCES workforce_training_assignments(id),
  signed_off_by_user_id TEXT NOT NULL REFERENCES access_users(id),
  note TEXT,
  signed_off_at TEXT NOT NULL
);

CREATE TABLE workforce_staff_qualifications (
  id TEXT PRIMARY KEY NOT NULL,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id),
  qualification_code TEXT NOT NULL,
  source_assignment_id TEXT NOT NULL UNIQUE REFERENCES workforce_training_assignments(id),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','EXPIRED','REVOKED')) DEFAULT 'ACTIVE',
  granted_by_user_id TEXT NOT NULL REFERENCES access_users(id),
  granted_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  revoked_by_user_id TEXT REFERENCES access_users(id),
  revocation_reason TEXT
);

CREATE UNIQUE INDEX idx_workforce_staff_qualification_active
ON workforce_staff_qualifications(staff_member_id, qualification_code)
WHERE status = 'ACTIVE';

CREATE INDEX idx_workforce_staff_qualifications_staff
ON workforce_staff_qualifications(staff_member_id, status, qualification_code);

CREATE INDEX idx_workforce_training_versions_module_status
ON workforce_training_module_versions(module_id, status, version_number DESC);

CREATE TRIGGER workforce_training_assignment_requires_published_version
BEFORE INSERT ON workforce_training_assignments
WHEN NOT EXISTS (
  SELECT 1 FROM workforce_training_module_versions v
  JOIN workforce_training_modules m ON m.id = v.module_id
  WHERE v.id = NEW.module_version_id AND v.status = 'PUBLISHED' AND m.status = 'PUBLISHED'
)
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_TRAINING_ASSIGNMENT_VERSION_NOT_PUBLISHED');
END;
