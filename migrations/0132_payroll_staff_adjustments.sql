-- PAP-806 immutable staff/period adjustment ledger. Source only; no remote D1 writes.
PRAGMA foreign_keys = ON;
CREATE TABLE payroll_period_staff_adjustments (
  id TEXT PRIMARY KEY NOT NULL,
  period_id TEXT NOT NULL REFERENCES payroll_periods(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN -1000000000000 AND 1000000000000 AND amount_minor<>0),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 500),
  category TEXT CHECK(category IS NULL OR length(trim(category)) BETWEEN 1 AND 80),
  reverses_adjustment_id TEXT UNIQUE REFERENCES payroll_period_staff_adjustments(id) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 8 AND 160),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(center_id,idempotency_key)
);
CREATE INDEX idx_payroll_adjustment_staff_period
  ON payroll_period_staff_adjustments(center_id,period_id,staff_member_id,created_at,id);
CREATE TRIGGER payroll_adjustment_requires_editable_scope
BEFORE INSERT ON payroll_period_staff_adjustments
WHEN NOT EXISTS(SELECT 1 FROM payroll_periods p JOIN workforce_staff_members s
  ON s.id=NEW.staff_member_id WHERE p.id=NEW.period_id AND p.center_id=NEW.center_id
  AND p.status='ACTIVE' AND s.status='active')
  OR EXISTS(SELECT 1 FROM payroll_staff_settlements finalized
    WHERE finalized.period_id=NEW.period_id AND finalized.center_id=NEW.center_id
    AND finalized.staff_member_id=NEW.staff_member_id)
BEGIN SELECT RAISE(ABORT,'PAYROLL_ADJUSTMENT_SCOPE_LOCKED'); END;
CREATE TRIGGER payroll_adjustment_reversal_matches_original
BEFORE INSERT ON payroll_period_staff_adjustments
WHEN NEW.reverses_adjustment_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM payroll_period_staff_adjustments original
  WHERE original.id=NEW.reverses_adjustment_id AND original.period_id=NEW.period_id
  AND original.center_id=NEW.center_id AND original.staff_member_id=NEW.staff_member_id
  AND NEW.amount_minor=-original.amount_minor AND original.reverses_adjustment_id IS NULL)
BEGIN SELECT RAISE(ABORT,'PAYROLL_ADJUSTMENT_INVALID_REVERSAL'); END;
CREATE TRIGGER payroll_adjustment_no_update BEFORE UPDATE ON payroll_period_staff_adjustments
BEGIN SELECT RAISE(ABORT,'PAYROLL_ADJUSTMENT_IMMUTABLE'); END;
CREATE TRIGGER payroll_adjustment_no_delete BEFORE DELETE ON payroll_period_staff_adjustments
BEGIN SELECT RAISE(ABORT,'PAYROLL_ADJUSTMENT_IMMUTABLE'); END;

-- Finalize and adjustment inserts serialize in D1. Fail closed if the DB truth
-- changed after application preview; no stale amount/snapshot may be committed.
CREATE TRIGGER payroll_settlement_adjustment_snapshot_guard
BEFORE INSERT ON payroll_staff_settlements
WHEN
  COALESCE(json_type(NEW.snapshot_json,'$.adjustments'),'null')<>'array'
  OR COALESCE(json_extract(NEW.snapshot_json,'$.adjustmentsMinor'),0)
     <> COALESCE((SELECT sum(a.amount_minor) FROM payroll_period_staff_adjustments a
           WHERE a.center_id=NEW.center_id AND a.period_id=NEW.period_id
             AND a.staff_member_id=NEW.staff_member_id),0)
  OR (SELECT count(*) FROM json_each(NEW.snapshot_json,'$.adjustments'))
     <> (SELECT count(*) FROM payroll_period_staff_adjustments a
          WHERE a.center_id=NEW.center_id AND a.period_id=NEW.period_id
            AND a.staff_member_id=NEW.staff_member_id)
  OR NEW.amount_minor<>(
    COALESCE((SELECT sum(CASE WHEN json_extract(value,'$.status')='READY'
       THEN CAST(json_extract(value,'$.amountMinor') AS INTEGER) ELSE 0 END)
       FROM json_each(NEW.snapshot_json,'$.days')),0)
    + COALESCE((SELECT sum(a.amount_minor) FROM payroll_period_staff_adjustments a
       WHERE a.center_id=NEW.center_id AND a.period_id=NEW.period_id
         AND a.staff_member_id=NEW.staff_member_id),0))  OR NEW.amount_minor<>COALESCE(json_extract(NEW.snapshot_json,'$.amountMinor'),-1)
  OR (SELECT count(DISTINCT json_extract(value,'$.id'))
      FROM json_each(NEW.snapshot_json,'$.adjustments'))
     <> (SELECT count(*) FROM json_each(NEW.snapshot_json,'$.adjustments'))
  OR EXISTS(
      SELECT 1 FROM json_each(NEW.snapshot_json,'$.adjustments') entry
      WHERE NOT EXISTS(
        SELECT 1 FROM payroll_period_staff_adjustments a
        WHERE a.center_id=NEW.center_id AND a.period_id=NEW.period_id
          AND a.staff_member_id=NEW.staff_member_id
          AND a.id=json_extract(entry.value,'$.id')
          AND a.amount_minor=json_extract(entry.value,'$.amountMinor')
          AND a.reason=json_extract(entry.value,'$.reason')
          AND a.created_at=json_extract(entry.value,'$.createdAt')
          AND a.created_by_user_id=json_extract(entry.value,'$.createdByUserId')
          AND a.category IS json_extract(entry.value,'$.category')
          AND a.reverses_adjustment_id IS json_extract(entry.value,'$.reversesAdjustmentId')
      )
  )
BEGIN SELECT RAISE(ABORT,'PAYROLL_ADJUSTMENT_STALE_AT_FINALIZE'); END;