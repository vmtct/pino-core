-- PAP-803: immutable BO decisions for extra-time requests.
-- No decision updates original Timekeeping, Shift, Daily Payroll or request facts.
PRAGMA foreign_keys = ON;
CREATE TABLE payroll_extra_time_decisions (
  id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL REFERENCES payroll_extra_time_requests(id) ON DELETE RESTRICT UNIQUE,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK(date(work_date,'+0 days')=work_date),
  decision TEXT NOT NULL CHECK(decision IN ('APPROVED','REJECTED')),
  approved_start_at TEXT,
  approved_end_at TEXT,
  approved_minutes INTEGER,
  hourly_rate_minor INTEGER,
  rate_entry_id TEXT,
  rate_version INTEGER,
  amount_minor INTEGER,
  source_fingerprint TEXT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 10 AND 1000),
  idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 8 AND 160),
  reviewed_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  reviewed_at TEXT NOT NULL,
  CHECK(
    (decision='REJECTED' AND approved_start_at IS NULL AND approved_end_at IS NULL
       AND approved_minutes IS NULL AND hourly_rate_minor IS NULL
       AND rate_entry_id IS NULL AND rate_version IS NULL
       AND amount_minor IS NULL AND source_fingerprint IS NULL)
    OR
    (decision='APPROVED' AND approved_start_at IS NOT NULL
       AND approved_end_at IS NOT NULL AND approved_start_at < approved_end_at
       AND approved_minutes BETWEEN 1 AND 720
       AND hourly_rate_minor BETWEEN 1 AND 1000000000000
       AND rate_entry_id IS NOT NULL AND rate_version >= 1
       AND amount_minor BETWEEN 0 AND 1000000000000
       AND length(source_fingerprint)=64)
  ),
  UNIQUE(center_id,idempotency_key)
);
CREATE INDEX idx_payroll_extra_decisions_staff_day ON payroll_extra_time_decisions
  (center_id,staff_member_id,work_date,decision,approved_start_at);
CREATE TRIGGER payroll_extra_decision_source_guard BEFORE INSERT ON payroll_extra_time_decisions
BEGIN
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_SOURCE_MISMATCH') WHERE NOT EXISTS (
   SELECT 1 FROM payroll_extra_time_requests r
   WHERE r.id=NEW.request_id AND r.center_id=NEW.center_id
     AND r.staff_member_id=NEW.staff_member_id AND r.work_date=NEW.work_date
     AND r.status='PENDING'
 );
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_FINALIZED_LOCK') WHERE EXISTS(
   SELECT 1 FROM payroll_daily_edit_locks l
   WHERE l.center_id=NEW.center_id AND l.staff_member_id=NEW.staff_member_id
     AND l.work_date=NEW.work_date
 );
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_APPROVAL_OUTSIDE_REQUEST')
 WHERE NEW.decision='APPROVED' AND NOT EXISTS (
   SELECT 1 FROM payroll_extra_time_requests r WHERE r.id=NEW.request_id
     AND r.requested_start_at <= NEW.approved_start_at
     AND r.requested_end_at >= NEW.approved_end_at
 );
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_APPROVAL_OVERLAP')
 WHERE NEW.decision='APPROVED' AND EXISTS(
   SELECT 1 FROM payroll_extra_time_decisions d WHERE d.center_id=NEW.center_id
     AND d.staff_member_id=NEW.staff_member_id AND d.work_date=NEW.work_date
     AND d.decision='APPROVED' AND d.approved_start_at < NEW.approved_end_at
     AND d.approved_end_at > NEW.approved_start_at
 );
 -- Detect changed Timekeeping correction between request and approval.
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_APPROVAL_OUTSIDE_ATTENDANCE')
 WHERE NEW.decision='APPROVED' AND NOT EXISTS (
   SELECT 1 FROM payroll_extra_time_requests r
   JOIN workforce_timekeeping_sessions t ON t.assignment_id=r.assignment_id
     AND t.staff_member_id=r.staff_member_id AND t.center_id=r.center_id
     AND t.work_date=r.work_date AND t.status='CLOSED'
   LEFT JOIN workforce_timekeeping_corrections c
     ON c.timekeeping_session_id=t.id
     AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n
        WHERE n.supersedes_correction_id=c.id)
   WHERE r.id=NEW.request_id
     AND julianday(coalesce(c.corrected_check_in_at,t.check_in_at))
         <= julianday(NEW.approved_start_at)
     AND julianday(coalesce(c.corrected_check_out_at,t.check_out_at))
         >= julianday(NEW.approved_end_at)
 );
 SELECT RAISE(ABORT,'PAYROLL_EXTRA_RATE_CHANGED')
 WHERE NEW.decision='APPROVED' AND NOT EXISTS(
   SELECT 1 FROM workforce_staff_compensation_history rate
   WHERE rate.id=NEW.rate_entry_id AND rate.staff_member_id=NEW.staff_member_id
     AND rate.effective_from<=NEW.work_date
     AND rate.amount_minor=NEW.hourly_rate_minor AND rate.version=NEW.rate_version
     AND rate.id=(SELECT latest.id FROM workforce_staff_compensation_history latest
       WHERE latest.staff_member_id=NEW.staff_member_id AND latest.effective_from<=NEW.work_date
       ORDER BY latest.effective_from DESC,latest.id DESC LIMIT 1)
 );
END;
CREATE TRIGGER payroll_extra_decision_no_update BEFORE UPDATE ON payroll_extra_time_decisions
BEGIN SELECT RAISE(ABORT,'PAYROLL_EXTRA_DECISION_IMMUTABLE'); END;
CREATE TRIGGER payroll_extra_decision_no_delete BEFORE DELETE ON payroll_extra_time_decisions
BEGIN SELECT RAISE(ABORT,'PAYROLL_EXTRA_DECISION_IMMUTABLE'); END;
CREATE TRIGGER payroll_extra_request_no_withdraw_after_decision
BEFORE UPDATE OF status ON payroll_extra_time_requests
WHEN NEW.status='WITHDRAWN' AND EXISTS(
 SELECT 1 FROM payroll_extra_time_decisions d WHERE d.request_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'PAYROLL_EXTRA_REQUEST_ALREADY_REVIEWED'); END;
