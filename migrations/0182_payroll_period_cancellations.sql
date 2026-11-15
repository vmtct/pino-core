-- PAP-1990 / PAP-1956 / PAP-1063. MIG-0182: append-only safe cancellation.
-- Existing ARCHIVED rows retain range reservation. Only a proven canceled period frees its interval.
CREATE TABLE payroll_period_cancellations (
 period_id TEXT PRIMARY KEY NOT NULL REFERENCES payroll_periods(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 previous_version INTEGER NOT NULL CHECK(previous_version>=1),
 idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 8 AND 160),
 canceled_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 canceled_at TEXT NOT NULL,
 UNIQUE(center_id,idempotency_key)
);
CREATE TRIGGER payroll_period_cancel_guard
BEFORE INSERT ON payroll_period_cancellations
WHEN EXISTS (SELECT 1 FROM payroll_period_cancellations r WHERE r.period_id=NEW.period_id OR (r.center_id=NEW.center_id AND r.idempotency_key=NEW.idempotency_key)) OR NOT EXISTS (
 SELECT 1 FROM payroll_periods p JOIN centers c ON c.id=p.center_id
 WHERE p.id=NEW.period_id AND p.center_id=NEW.center_id AND p.status='ACTIVE'
 AND p.version=NEW.previous_version AND c.status='active'
 AND NOT EXISTS (SELECT 1 FROM payroll_period_date_locks l WHERE l.period_id=p.id)
 AND NOT EXISTS (SELECT 1 FROM payroll_staff_settlements s WHERE s.period_id=p.id)
 AND NOT EXISTS (SELECT 1 FROM payroll_period_staff_adjustments a WHERE a.period_id=p.id)
)
BEGIN SELECT RAISE(ABORT,'PAYROLL_PERIOD_CANCEL_CONFLICT'); END;
-- Single serialized statement: receipt and state transition cannot diverge.
CREATE TRIGGER payroll_period_cancel_archive
AFTER INSERT ON payroll_period_cancellations
BEGIN
 UPDATE payroll_periods SET status='ARCHIVED',version=version+1,
 updated_at=NEW.canceled_at,updated_by_user_id=NEW.canceled_by_user_id,
 last_edit_mutation_id=NULL
 WHERE id=NEW.period_id AND center_id=NEW.center_id AND status='ACTIVE' AND version=NEW.previous_version;
 SELECT RAISE(ABORT,'PAYROLL_PERIOD_CANCEL_CONFLICT') WHERE NOT EXISTS (
 SELECT 1 FROM payroll_periods p WHERE p.id=NEW.period_id AND p.center_id=NEW.center_id
 AND p.status='ARCHIVED' AND p.version=NEW.previous_version+1
 AND p.updated_by_user_id=NEW.canceled_by_user_id AND p.updated_at=NEW.canceled_at);
END;
CREATE TRIGGER payroll_period_cancel_no_update
BEFORE UPDATE ON payroll_period_cancellations
BEGIN SELECT RAISE(ABORT,'PAYROLL_PERIOD_CANCEL_IMMUTABLE'); END;
CREATE TRIGGER payroll_period_cancel_no_delete
BEFORE DELETE ON payroll_period_cancellations
BEGIN SELECT RAISE(ABORT,'PAYROLL_PERIOD_CANCEL_IMMUTABLE'); END;

DROP TRIGGER payroll_period_insert_no_overlap;
CREATE TRIGGER payroll_period_insert_no_overlap
BEFORE INSERT ON payroll_periods
BEGIN
 SELECT RAISE(ABORT,'PAYROLL_PERIOD_OVERLAP') WHERE EXISTS (
 SELECT 1 FROM payroll_periods p WHERE p.center_id=NEW.center_id
 AND p.start_date<=NEW.end_date AND p.end_date>=NEW.start_date
 AND NOT (p.status='ARCHIVED' AND EXISTS (
 SELECT 1 FROM payroll_period_cancellations c WHERE c.period_id=p.id AND c.center_id=p.center_id
 AND p.version=c.previous_version+1))
 );
END;
DROP TRIGGER payroll_period_update_no_overlap;
CREATE TRIGGER payroll_period_update_no_overlap
BEFORE UPDATE OF center_id,start_date,end_date ON payroll_periods
BEGIN
 SELECT RAISE(ABORT,'PAYROLL_PERIOD_OVERLAP') WHERE EXISTS (
 SELECT 1 FROM payroll_periods p WHERE p.id<>OLD.id AND p.center_id=NEW.center_id
 AND p.start_date<=NEW.end_date AND p.end_date>=NEW.start_date
 AND NOT (p.status='ARCHIVED' AND EXISTS(
 SELECT 1 FROM payroll_period_cancellations c WHERE c.period_id=p.id AND c.center_id=p.center_id
 AND p.version=c.previous_version+1))
 );
END;
