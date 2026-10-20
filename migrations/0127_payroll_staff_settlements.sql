-- PAP-807: immutable per-Staff Pay Period settlement snapshot and separate paid receipt.
-- Source-only migration. No remote D1 execution. Finalize service must batch snapshot,
-- period date-lock and every Staff x work_date edit-lock atomically.
PRAGMA foreign_keys = ON;

CREATE TABLE payroll_staff_settlements (
  id TEXT PRIMARY KEY NOT NULL,
  period_id TEXT NOT NULL REFERENCES payroll_periods(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  period_version INTEGER NOT NULL CHECK(period_version>=1),
  period_start_date TEXT NOT NULL CHECK(date(period_start_date,'+0 days')=period_start_date),
  period_end_date TEXT NOT NULL CHECK(date(period_end_date,'+0 days')=period_end_date),
  status TEXT NOT NULL DEFAULT 'FINALIZED' CHECK(status='FINALIZED'),
  -- Exact source references, effective rate inputs, daily outputs and acknowledged warnings;
  -- immutable once FINALIZED. No generic Staff-list projection may expose this blob.
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json)='object'),
  amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN 0 AND 1000000000000),
  source_fingerprint TEXT NOT NULL CHECK(length(source_fingerprint)=64),
  acknowledged_warnings_json TEXT NOT NULL CHECK(json_valid(acknowledged_warnings_json)
    AND json_type(acknowledged_warnings_json)='array'),
  finalize_idempotency_key TEXT NOT NULL CHECK(length(finalize_idempotency_key) BETWEEN 8 AND 160),
  finalized_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  finalized_at TEXT NOT NULL,
  UNIQUE(period_id,staff_member_id),
  UNIQUE(center_id,finalize_idempotency_key)
);

CREATE INDEX idx_payroll_staff_settlements_center_period ON payroll_staff_settlements
  (center_id,period_id,staff_member_id);

CREATE TABLE payroll_staff_payment_events (
  id TEXT PRIMARY KEY NOT NULL,
  settlement_id TEXT NOT NULL REFERENCES payroll_staff_settlements(id) ON DELETE RESTRICT,
  payment_date TEXT NOT NULL CHECK(date(payment_date,'+0 days')=payment_date),
  payment_reference TEXT NOT NULL CHECK(length(trim(payment_reference)) BETWEEN 3 AND 160),
  paid_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  paid_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 8 AND 160),
  UNIQUE(settlement_id),
  UNIQUE(idempotency_key)
);

-- The paid event is a ledger receipt, NOT an instruction to transfer money.
-- The version and boundaries used to calculate the immutable snapshot must still
-- match the period inside the same D1 write transaction; a concurrent edit aborts.
CREATE TRIGGER payroll_staff_settlement_period_center
BEFORE INSERT ON payroll_staff_settlements
WHEN NOT EXISTS(SELECT 1 FROM payroll_periods p WHERE p.id=NEW.period_id
  AND p.center_id=NEW.center_id AND p.status='ACTIVE'
  AND p.version=NEW.period_version
  AND p.start_date=NEW.period_start_date AND p.end_date=NEW.period_end_date
  AND NEW.period_start_date<=NEW.period_end_date)
BEGIN SELECT RAISE(ABORT,'PAYROLL_SETTLEMENT_PERIOD_STALE'); END;

-- Preexisting period/day lock tables were provisioned by PAP-804/PAP-801.
-- A settlement transaction may only create locks referencing an actual, same-scope
-- immutable settlement. This forbids orphan locks when a guarded insert skips.
CREATE TRIGGER payroll_period_lock_requires_settlement
BEFORE INSERT ON payroll_period_date_locks
WHEN NOT EXISTS(SELECT 1 FROM payroll_staff_settlements s
  WHERE s.id=NEW.first_settlement_id AND s.period_id=NEW.period_id)
BEGIN SELECT RAISE(ABORT,'PAYROLL_PERIOD_LOCK_ORPHAN'); END;

CREATE TRIGGER payroll_daily_lock_requires_settlement
BEFORE INSERT ON payroll_daily_edit_locks
WHEN NOT EXISTS(SELECT 1 FROM payroll_staff_settlements s
  WHERE s.id=NEW.settlement_id AND s.center_id=NEW.center_id
  AND s.staff_member_id=NEW.staff_member_id
  AND NEW.work_date BETWEEN s.period_start_date AND s.period_end_date)
BEGIN SELECT RAISE(ABORT,'PAYROLL_DAILY_LOCK_ORPHAN'); END;

CREATE TRIGGER payroll_staff_settlement_no_update
BEFORE UPDATE ON payroll_staff_settlements
BEGIN SELECT RAISE(ABORT,'PAYROLL_SETTLEMENT_IMMUTABLE'); END;
CREATE TRIGGER payroll_staff_settlement_no_delete
BEFORE DELETE ON payroll_staff_settlements
BEGIN SELECT RAISE(ABORT,'PAYROLL_SETTLEMENT_IMMUTABLE'); END;
CREATE TRIGGER payroll_staff_payment_no_update
BEFORE UPDATE ON payroll_staff_payment_events
BEGIN SELECT RAISE(ABORT,'PAYROLL_PAYMENT_IMMUTABLE'); END;
CREATE TRIGGER payroll_staff_payment_no_delete
BEFORE DELETE ON payroll_staff_payment_events
BEGIN SELECT RAISE(ABORT,'PAYROLL_PAYMENT_IMMUTABLE'); END;
