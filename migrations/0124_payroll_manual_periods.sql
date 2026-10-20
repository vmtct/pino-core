-- PAP-804. Manual Pay Period metadata only. Daily payroll and settlements are separate truths.
-- Dates are inclusive; no automatic monthly period generation.
PRAGMA foreign_keys = ON;

CREATE TABLE payroll_periods (
  id TEXT PRIMARY KEY NOT NULL,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
  start_date TEXT NOT NULL CHECK(start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(start_date,'+0 days')=start_date),
  end_date TEXT NOT NULL CHECK(end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(end_date,'+0 days')=end_date),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','ARCHIVED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_idempotency_key TEXT NOT NULL CHECK(length(created_idempotency_key) BETWEEN 8 AND 160),
  created_input_json TEXT NOT NULL CHECK(json_valid(created_input_json)),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT,
  last_edit_mutation_id TEXT,
  CHECK(start_date <= end_date),
  UNIQUE(center_id,created_idempotency_key)
);
CREATE INDEX idx_payroll_periods_center_range ON payroll_periods(center_id,start_date,end_date);

-- PAP-807 must append a row here in the SAME transaction as first Staff×Period Finalize.
-- This is a materialized immutable lock/proof; it does not substitute for settlement truth.
CREATE TABLE payroll_period_date_locks (
  period_id TEXT PRIMARY KEY REFERENCES payroll_periods(id) ON DELETE RESTRICT,
  first_settlement_id TEXT NOT NULL,
  locked_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  locked_at TEXT NOT NULL
);

-- D1/SQLite serialized writers: trigger evaluates against latest committed ranges at INSERT/UPDATE.
-- ALL historical rows, including ARCHIVED, reserve their date range.
CREATE TRIGGER payroll_period_insert_no_overlap
BEFORE INSERT ON payroll_periods
BEGIN
  SELECT RAISE(ABORT,'PAYROLL_PERIOD_OVERLAP') WHERE EXISTS (
    SELECT 1 FROM payroll_periods p WHERE p.center_id=NEW.center_id
      AND p.start_date<=NEW.end_date AND p.end_date>=NEW.start_date
  );
END;
CREATE TRIGGER payroll_period_update_no_overlap
BEFORE UPDATE OF center_id,start_date,end_date ON payroll_periods
BEGIN
  SELECT RAISE(ABORT,'PAYROLL_PERIOD_OVERLAP') WHERE EXISTS (
    SELECT 1 FROM payroll_periods p WHERE p.id<>OLD.id AND p.center_id=NEW.center_id
      AND p.start_date<=NEW.end_date AND p.end_date>=NEW.start_date
  );
END;
CREATE TRIGGER payroll_period_dates_locked
BEFORE UPDATE OF start_date,end_date,center_id ON payroll_periods
WHEN EXISTS(SELECT 1 FROM payroll_period_date_locks l WHERE l.period_id=OLD.id)
BEGIN
  SELECT RAISE(ABORT,'PAYROLL_PERIOD_DATES_LOCKED');
END;
CREATE TRIGGER payroll_period_immutable_identity
BEFORE UPDATE ON payroll_periods
WHEN OLD.id<>NEW.id OR OLD.center_id<>NEW.center_id OR OLD.created_at<>NEW.created_at
 OR OLD.created_by_user_id<>NEW.created_by_user_id OR OLD.created_idempotency_key<>NEW.created_idempotency_key
 OR OLD.created_input_json<>NEW.created_input_json
 OR OLD.status='ARCHIVED'
BEGIN
  SELECT RAISE(ABORT,'PAYROLL_PERIOD_IMMUTABLE');
END;
CREATE TRIGGER payroll_period_no_delete
BEFORE DELETE ON payroll_periods
BEGIN
  SELECT RAISE(ABORT,'PAYROLL_PERIOD_DELETE_FORBIDDEN');
END;
