-- PAP-621 additive shift leader responsibility; preserve historical role checks.
PRAGMA foreign_keys = ON;
CREATE TABLE workforce_shift_leader_responsibilities (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
 shift_assignment_id TEXT NOT NULL REFERENCES workforce_shift_assignments(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL,
 shift_template_id TEXT NOT NULL REFERENCES workforce_shift_templates(id) ON DELETE RESTRICT,
 work_date TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('ACTIVE','CANCELLED')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 assigned_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 assigned_at TEXT NOT NULL,
 cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
 cancelled_at TEXT,
 cancellation_reason TEXT CHECK(cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 240),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 CHECK((status='ACTIVE' AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL) OR (status='CANCELLED' AND cancelled_by_user_id IS NOT NULL AND cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL))
);
CREATE UNIQUE INDEX idx_workforce_shift_leader_active_singleton ON workforce_shift_leader_responsibilities(center_id,shift_template_id,work_date) WHERE status='ACTIVE';
CREATE UNIQUE INDEX idx_workforce_shift_leader_assignment_active ON workforce_shift_leader_responsibilities(shift_assignment_id) WHERE status='ACTIVE';
CREATE TRIGGER workforce_shift_leader_context_insert BEFORE INSERT ON workforce_shift_leader_responsibilities BEGIN
 SELECT RAISE(ABORT,'WORKFORCE_SHIFT_LEADER_CONTEXT_INVALID') WHERE NOT EXISTS (SELECT 1 FROM workforce_shift_assignments a WHERE a.id=NEW.shift_assignment_id AND a.status='ACTIVE' AND a.center_id=NEW.center_id AND a.shift_template_id=NEW.shift_template_id AND a.work_date=NEW.work_date);
END;
CREATE TRIGGER workforce_shift_leader_cancel_only BEFORE UPDATE ON workforce_shift_leader_responsibilities BEGIN
 SELECT RAISE(ABORT,'WORKFORCE_SHIFT_LEADER_IMMUTABLE') WHERE NEW.id<>OLD.id OR NEW.shift_assignment_id<>OLD.shift_assignment_id OR NEW.center_id<>OLD.center_id OR NEW.shift_template_id<>OLD.shift_template_id OR NEW.work_date<>OLD.work_date OR NEW.assigned_by_user_id<>OLD.assigned_by_user_id OR NEW.assigned_at<>OLD.assigned_at OR NEW.created_at<>OLD.created_at;
 SELECT RAISE(ABORT,'WORKFORCE_SHIFT_LEADER_INVALID_TRANSITION') WHERE NOT(OLD.status='ACTIVE' AND NEW.status='CANCELLED');
END;
CREATE TRIGGER workforce_shift_leader_no_delete BEFORE DELETE ON workforce_shift_leader_responsibilities BEGIN SELECT RAISE(ABORT,'WORKFORCE_SHIFT_LEADER_DELETE_FORBIDDEN'); END;