-- PAP-801 Private per-staff Daily Payroll override ledger (amount VND minor = integer VND).
-- Raw Timekeeping, Coverage and Compensation remain independent sources of truth.
PRAGMA foreign_keys = ON;

CREATE TABLE payroll_daily_override_events (
  id TEXT PRIMARY KEY NOT NULL,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK (date(work_date,'+0 days')=work_date),
  version INTEGER NOT NULL CHECK (version>=1),
  paid_minutes INTEGER NOT NULL CHECK (paid_minutes BETWEEN 0 AND 1440),
  amount_minor INTEGER NOT NULL CHECK (amount_minor BETWEEN 0 AND 1000000000000),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 10 AND 1000),
  base_calculation_version TEXT NOT NULL,
  base_fingerprint TEXT NOT NULL CHECK(length(base_fingerprint) BETWEEN 8 AND 256),
  idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 8 AND 160),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(center_id,staff_member_id,work_date,version),
  UNIQUE(center_id,idempotency_key)
);
CREATE INDEX idx_payroll_daily_override_staff_date ON payroll_daily_override_events
(center_id,staff_member_id,work_date,version DESC);
-- PAP-807 must insert lock proofs atomically with first FINALIZED Staff settlement.
-- The lock is staff×day, not the entire period, preserving editable Draft employees.
CREATE TABLE payroll_daily_edit_locks (
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK (date(work_date,'+0 days')=work_date),
  settlement_id TEXT NOT NULL,
  locked_at TEXT NOT NULL,
  PRIMARY KEY(center_id,staff_member_id,work_date)
);
CREATE TRIGGER payroll_daily_override_block_locked
BEFORE INSERT ON payroll_daily_override_events
WHEN EXISTS (
 SELECT 1 FROM payroll_daily_edit_locks l WHERE l.center_id=NEW.center_id
 AND l.staff_member_id=NEW.staff_member_id AND l.work_date=NEW.work_date
)
BEGIN SELECT RAISE(ABORT,'PAYROLL_DAILY_FINALIZED_LOCK'); END;
CREATE TRIGGER payroll_daily_override_next_version
BEFORE INSERT ON payroll_daily_override_events
WHEN NEW.version<>(SELECT coalesce(max(o.version),0)+1 FROM payroll_daily_override_events o
 WHERE o.center_id=NEW.center_id AND o.staff_member_id=NEW.staff_member_id AND o.work_date=NEW.work_date)
BEGIN SELECT RAISE(ABORT,'PAYROLL_DAILY_STALE_VERSION'); END;
CREATE TRIGGER payroll_daily_override_no_update
BEFORE UPDATE ON payroll_daily_override_events
BEGIN SELECT RAISE(ABORT,'PAYROLL_DAILY_OVERRIDE_IMMUTABLE'); END;
CREATE TRIGGER payroll_daily_override_no_delete
BEFORE DELETE ON payroll_daily_override_events
BEGIN SELECT RAISE(ABORT,'PAYROLL_DAILY_OVERRIDE_IMMUTABLE'); END;
CREATE TRIGGER payroll_daily_lock_no_update
BEFORE UPDATE ON payroll_daily_edit_locks
BEGIN SELECT RAISE(ABORT,'PAYROLL_DAILY_LOCK_IMMUTABLE'); END;
CREATE TRIGGER payroll_daily_lock_no_delete
BEFORE DELETE ON payroll_daily_edit_locks
BEGIN SELECT RAISE(ABORT,'PAYROLL_DAILY_LOCK_IMMUTABLE'); END;
