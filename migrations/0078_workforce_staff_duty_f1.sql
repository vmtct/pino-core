CREATE TABLE workforce_staff_duty_acknowledgements (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(work_date)=work_date),
  briefing_ref TEXT NOT NULL CHECK (length(trim(briefing_ref)) BETWEEN 1 AND 256),
  briefing_revision TEXT NOT NULL CHECK (length(briefing_revision)=64),
  acknowledged_at TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(staff_member_id,center_id,work_date,briefing_ref,briefing_revision)
);

CREATE TRIGGER workforce_staff_duty_ack_immutable_update
BEFORE UPDATE ON workforce_staff_duty_acknowledgements
BEGIN SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_ACK_IMMUTABLE'); END;

CREATE TRIGGER workforce_staff_duty_ack_immutable_delete
BEFORE DELETE ON workforce_staff_duty_acknowledgements
BEGIN SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_ACK_IMMUTABLE'); END;

CREATE INDEX idx_workforce_staff_duty_ack_lookup
ON workforce_staff_duty_acknowledgements(staff_member_id,center_id,work_date);

CREATE TABLE workforce_staff_duty_checkout_exceptions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  timekeeping_session_id TEXT NOT NULL REFERENCES workforce_timekeeping_sessions(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  obligation_refs_json TEXT NOT NULL CHECK (json_valid(obligation_refs_json) AND json_type(obligation_refs_json)='array'),
  obligation_set_hash TEXT NOT NULL CHECK (length(obligation_set_hash)=64),
  status TEXT NOT NULL CHECK (status IN ('REQUESTED','APPROVED')),
  requested_at TEXT NOT NULL,
  requested_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  approved_at TEXT,
  approved_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  approval_proof_ref TEXT CHECK (approval_proof_ref IS NULL OR length(trim(approval_proof_ref)) BETWEEN 1 AND 256),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(timekeeping_session_id,obligation_set_hash),
  CHECK ((status='REQUESTED' AND approved_at IS NULL AND approved_by_user_id IS NULL AND approval_proof_ref IS NULL)
    OR (status='APPROVED' AND approved_at IS NOT NULL AND approved_by_user_id IS NOT NULL AND approval_proof_ref IS NOT NULL))
);

CREATE INDEX idx_workforce_staff_duty_exception_session
ON workforce_staff_duty_checkout_exceptions(timekeeping_session_id,requested_at DESC);

CREATE TRIGGER workforce_staff_duty_exception_update_guard
BEFORE UPDATE ON workforce_staff_duty_checkout_exceptions
WHEN NOT (
  OLD.status='REQUESTED' AND NEW.status='APPROVED'
  AND NEW.id=OLD.id AND NEW.timekeeping_session_id=OLD.timekeeping_session_id
  AND NEW.staff_member_id=OLD.staff_member_id AND NEW.center_id=OLD.center_id
  AND NEW.reason=OLD.reason AND NEW.obligation_refs_json=OLD.obligation_refs_json
  AND NEW.obligation_set_hash=OLD.obligation_set_hash
  AND NEW.requested_at=OLD.requested_at AND NEW.requested_by_user_id=OLD.requested_by_user_id
  AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
  AND NEW.approved_at IS NOT NULL AND NEW.approved_by_user_id IS NOT NULL
  AND NEW.approval_proof_ref IS NOT NULL
)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_EXCEPTION_IMMUTABLE'); END;

CREATE TRIGGER workforce_staff_duty_exception_delete_guard
BEFORE DELETE ON workforce_staff_duty_checkout_exceptions
BEGIN SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_EXCEPTION_IMMUTABLE'); END;
