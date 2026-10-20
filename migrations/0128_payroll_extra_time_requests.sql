-- PAP-802 Staff-authored paid-time exception REQUEST ledger. This table cannot pay wages.
-- PAP-803 will add a separate approval/decision ledger after BO review.
PRAGMA foreign_keys = ON;
CREATE TABLE payroll_extra_time_requests (
  id TEXT PRIMARY KEY NOT NULL,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  assignment_id TEXT NOT NULL REFERENCES workforce_shift_assignments(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK(date(work_date,'+0 days')=work_date),
  requested_start_at TEXT NOT NULL CHECK(requested_start_at GLOB '????-??-??T??:??:??.???Z'),
  requested_end_at TEXT NOT NULL CHECK(requested_end_at GLOB '????-??-??T??:??:??.???Z'),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 10 AND 1000),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','WITHDRAWN')),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 8 AND 160),
  CHECK(requested_end_at>requested_start_at),
  UNIQUE(staff_member_id,idempotency_key)
);
CREATE INDEX idx_payroll_extra_requests_center_date ON payroll_extra_time_requests(center_id,work_date,staff_member_id,status);
CREATE INDEX idx_payroll_extra_requests_staff ON payroll_extra_time_requests(staff_member_id,work_date,id);
CREATE TRIGGER payroll_extra_request_scope_guard BEFORE INSERT ON payroll_extra_time_requests
BEGIN
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_SHIFT_MISMATCH') WHERE NOT EXISTS(
  SELECT 1 FROM workforce_shift_assignments a WHERE a.id=NEW.assignment_id
    AND a.staff_member_id=NEW.staff_member_id AND a.center_id=NEW.center_id
    AND a.work_date=NEW.work_date AND a.status='ACTIVE');
 -- The requested interval must be covered by one CLOSED effective attendance interval.
 -- Latest append-only correction is authoritative; do not require an uncorrected timestamp.
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_OUTSIDE_TIMEKEEPING') WHERE NOT EXISTS(
  SELECT 1 FROM workforce_timekeeping_sessions t
  LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=t.id
    AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n
      WHERE n.supersedes_correction_id=c.id)
  WHERE t.staff_member_id=NEW.staff_member_id
    AND t.center_id=NEW.center_id AND t.work_date=NEW.work_date
    AND t.assignment_id=NEW.assignment_id AND t.status='CLOSED'
    AND julianday(coalesce(c.corrected_check_in_at,t.check_in_at)) <= julianday(NEW.requested_start_at)
    AND julianday(coalesce(c.corrected_check_out_at,t.check_out_at)) >= julianday(NEW.requested_end_at)
 );
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_REQUEST_OVERLAP') WHERE EXISTS(
  SELECT 1 FROM payroll_extra_time_requests r WHERE r.staff_member_id=NEW.staff_member_id
    AND r.center_id=NEW.center_id AND r.work_date=NEW.work_date AND r.status='PENDING'
    AND r.requested_start_at<NEW.requested_end_at AND r.requested_end_at>NEW.requested_start_at
 );
END;
CREATE TRIGGER payroll_extra_request_no_update BEFORE UPDATE ON payroll_extra_time_requests
WHEN OLD.id<>NEW.id OR OLD.center_id<>NEW.center_id OR OLD.staff_member_id<>NEW.staff_member_id
 OR OLD.assignment_id<>NEW.assignment_id OR OLD.work_date<>NEW.work_date
 OR OLD.requested_start_at<>NEW.requested_start_at OR OLD.requested_end_at<>NEW.requested_end_at
 OR OLD.reason<>NEW.reason OR OLD.created_by_user_id<>NEW.created_by_user_id
 OR OLD.created_at<>NEW.created_at OR OLD.idempotency_key<>NEW.idempotency_key
 OR NOT(OLD.status='PENDING' AND NEW.status='WITHDRAWN')
BEGIN SELECT RAISE(ABORT,'PAYROLL_EXTRA_REQUEST_IMMUTABLE'); END;
CREATE TRIGGER payroll_extra_request_no_delete BEFORE DELETE ON payroll_extra_time_requests
BEGIN SELECT RAISE(ABORT,'PAYROLL_EXTRA_REQUEST_DELETE_FORBIDDEN'); END;
