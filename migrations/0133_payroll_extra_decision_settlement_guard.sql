-- PAP-805: preserve PAP-806 adjustment error contract while adding PAP-803 decision guards.
-- A new migration replaces the amount equation and adds an independent decision trigger.
DROP TRIGGER IF EXISTS payroll_settlement_adjustment_snapshot_guard;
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
         AND a.staff_member_id=NEW.staff_member_id),0)
    + COALESCE((SELECT sum(d.amount_minor) FROM payroll_extra_time_decisions d
       WHERE d.center_id=NEW.center_id AND d.staff_member_id=NEW.staff_member_id
         AND d.work_date BETWEEN NEW.period_start_date AND NEW.period_end_date
         AND d.decision='APPROVED'),0))
  OR NEW.amount_minor<>COALESCE(json_extract(NEW.snapshot_json,'$.amountMinor'),-1)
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

-- Independently protect the exact immutable approved/rejected decision ledger.
CREATE TRIGGER payroll_settlement_extra_decision_snapshot_guard
BEFORE INSERT ON payroll_staff_settlements
WHEN
  COALESCE(json_type(NEW.snapshot_json,'$.extraTimeDecisions'),'array')<>'array'
  OR COALESCE(json_extract(NEW.snapshot_json,'$.extraTimeMinor'),0)
     <> COALESCE((SELECT sum(d.amount_minor) FROM payroll_extra_time_decisions d
          WHERE d.center_id=NEW.center_id AND d.staff_member_id=NEW.staff_member_id
            AND d.work_date BETWEEN NEW.period_start_date AND NEW.period_end_date
            AND d.decision='APPROVED'),0)
  OR (SELECT count(*) FROM json_each(NEW.snapshot_json,'$.extraTimeDecisions'))
     <> (SELECT count(*) FROM payroll_extra_time_decisions d
          WHERE d.center_id=NEW.center_id AND d.staff_member_id=NEW.staff_member_id
            AND d.work_date BETWEEN NEW.period_start_date AND NEW.period_end_date)
  OR (SELECT count(DISTINCT json_extract(value,'$.id'))
      FROM json_each(NEW.snapshot_json,'$.extraTimeDecisions'))
     <> (SELECT count(*) FROM json_each(NEW.snapshot_json,'$.extraTimeDecisions'))
  OR EXISTS(
      SELECT 1 FROM json_each(NEW.snapshot_json,'$.extraTimeDecisions') entry
      WHERE NOT EXISTS(
        SELECT 1 FROM payroll_extra_time_decisions d
        WHERE d.center_id=NEW.center_id AND d.staff_member_id=NEW.staff_member_id
          AND d.work_date BETWEEN NEW.period_start_date AND NEW.period_end_date
          AND d.id=json_extract(entry.value,'$.id')
          AND d.request_id=json_extract(entry.value,'$.requestId')
          AND d.work_date=json_extract(entry.value,'$.workDate')
          AND d.decision=json_extract(entry.value,'$.decision')
          AND d.approved_start_at IS json_extract(entry.value,'$.approvedStartAt')
          AND d.approved_end_at IS json_extract(entry.value,'$.approvedEndAt')
          AND d.approved_minutes IS json_extract(entry.value,'$.approvedMinutes')
          AND d.hourly_rate_minor IS json_extract(entry.value,'$.hourlyRateMinor')
          AND d.rate_entry_id IS json_extract(entry.value,'$.rateEntryId')
          AND d.rate_version IS json_extract(entry.value,'$.rateVersion')
          AND d.amount_minor IS json_extract(entry.value,'$.amountMinor')
          AND d.source_fingerprint IS json_extract(entry.value,'$.sourceFingerprint')
          AND d.reviewed_at=json_extract(entry.value,'$.reviewedAt')
      )
  )
BEGIN SELECT RAISE(ABORT,'PAYROLL_EXTRA_DECISION_STALE_AT_FINALIZE'); END;
