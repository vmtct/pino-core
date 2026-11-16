-- PAP-1956 / PAP-1955: a settlement and an undecided extra-time request
-- cannot be created in either transaction order within the same Center/Staff/day.
-- Existing immutable historical rows are not rewritten. Exact API retries are
-- resolved before INSERT. Both triggers execute inside the D1 write transaction.
CREATE TRIGGER payroll_settlement_pending_extra_guard
BEFORE INSERT ON payroll_staff_settlements
WHEN EXISTS (
  SELECT 1 FROM payroll_extra_time_requests r
  WHERE r.center_id=NEW.center_id AND r.staff_member_id=NEW.staff_member_id
    AND r.work_date BETWEEN NEW.period_start_date AND NEW.period_end_date
    AND r.status='PENDING'
    AND NOT EXISTS (SELECT 1 FROM payroll_extra_time_decisions d WHERE d.request_id=r.id)
)
BEGIN
  SELECT RAISE(ABORT,'PAYROLL_SETTLEMENT_EXTRA_TIME_PENDING');
END;

CREATE TRIGGER payroll_extra_request_finalized_guard
BEFORE INSERT ON payroll_extra_time_requests
WHEN EXISTS (
  SELECT 1 FROM payroll_staff_settlements s
  WHERE s.center_id=NEW.center_id AND s.staff_member_id=NEW.staff_member_id
    AND NEW.work_date BETWEEN s.period_start_date AND s.period_end_date
)
BEGIN
  SELECT RAISE(ABORT,'PAYROLL_EXTRA_REQUEST_FINALIZED_LOCK');
END;
