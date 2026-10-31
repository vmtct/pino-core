-- PAP-1231: Open Studio no-Pass 190000 VND commercial bill item.
-- Source of truth: existing bills, payment_transactions, command_receipts, audit_events.
-- Does not mint a Pass, subscription, Student, attendance or a fake payment receipt.
PRAGMA foreign_keys = ON;

CREATE TABLE open_studio_walkin_bill_items (
 id TEXT PRIMARY KEY NOT NULL,
 bill_id TEXT NOT NULL UNIQUE REFERENCES bills(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
 parent_center_proof_id TEXT NOT NULL REFERENCES open_studio_parent_center_proofs(id) ON DELETE RESTRICT,
 path_code TEXT NOT NULL CHECK(path_code IN ('AC','LPP','LPA','PH')),
 child_name TEXT CHECK(child_name IS NULL OR length(trim(child_name)) BETWEEN 1 AND 120),
 description_snapshot TEXT NOT NULL DEFAULT 'Open Studio walk-in · no Pass',
 quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity=1),
 unit_price_minor INTEGER NOT NULL DEFAULT 190000 CHECK(unit_price_minor=190000),
 created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL
);
CREATE INDEX idx_os_walkin_bill_center_created ON open_studio_walkin_bill_items(center_id,created_at,id);
CREATE INDEX idx_os_walkin_bill_parent_created ON open_studio_walkin_bill_items(parent_user_id,created_at,id);

CREATE TRIGGER os_walkin_bill_source_guard BEFORE INSERT ON open_studio_walkin_bill_items
BEGIN
 SELECT RAISE(ABORT,'OS_BILL_WRONG_PARENT_OR_CURRENCY') WHERE NOT EXISTS(
  SELECT 1 FROM bills b JOIN parent_users u ON u.id=b.payer_parent_user_id
  WHERE b.id=NEW.bill_id AND b.payer_parent_user_id=NEW.parent_user_id
    AND b.currency='VND' AND b.voided_at IS NULL AND u.status='ACTIVE'
    AND b.bill_discount_minor=0);
 SELECT RAISE(ABORT,'OS_BILL_UNVERIFIED_CENTER') WHERE NOT EXISTS(
  SELECT 1 FROM open_studio_parent_center_proofs p
    JOIN parent_contact_identifiers c ON c.id=p.verified_contact_id
  WHERE p.id=NEW.parent_center_proof_id AND p.center_id=NEW.center_id
    AND p.parent_user_id=NEW.parent_user_id AND p.revoked_at IS NULL
    AND p.verified_at<=NEW.created_at AND c.retired_at IS NULL
    AND c.parent_user_id=NEW.parent_user_id AND c.verified_at IS NOT NULL);
END;
CREATE TRIGGER os_walkin_bill_no_update BEFORE UPDATE ON open_studio_walkin_bill_items
BEGIN SELECT RAISE(ABORT,'OS_BILL_ITEM_IMMUTABLE'); END;
CREATE TRIGGER os_walkin_bill_no_delete BEFORE DELETE ON open_studio_walkin_bill_items
BEGIN SELECT RAISE(ABORT,'OS_BILL_ITEM_IMMUTABLE'); END;

-- Rebind the existing Billing payment/void guards to a single, reconciled
-- three-source balance. The old Membership and Specialty totals are unchanged.
DROP TRIGGER payment_transaction_confirmed_insert_guard;
DROP TRIGGER payment_transaction_void_financial_guard;

CREATE TRIGGER payment_transaction_confirmed_insert_guard BEFORE INSERT ON payment_transactions
WHEN NEW.status='CONFIRMED'
BEGIN
 SELECT RAISE(ABORT,'BILLING_TRANSACTION_ON_VOID_BILL')
  WHERE (SELECT voided_at FROM bills WHERE id=NEW.bill_id) IS NOT NULL;
 SELECT RAISE(ABORT,'BILLING_PAYMENT_EXCEEDS_BALANCE')
  WHERE NEW.transaction_kind='PAYMENT'
   AND COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END)
    FROM payment_transactions WHERE bill_id=NEW.bill_id AND status='CONFIRMED'),0)+NEW.amount_minor>
   ((SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
      FROM bill_items WHERE bill_id=NEW.bill_id)
    +(SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
      FROM specialty_bill_items WHERE bill_id=NEW.bill_id)
    +(SELECT COALESCE(SUM(quantity*unit_price_minor),0)
      FROM open_studio_walkin_bill_items WHERE bill_id=NEW.bill_id)
    -(SELECT bill_discount_minor FROM bills WHERE id=NEW.bill_id));
 SELECT RAISE(ABORT,'BILLING_REFUND_EXCEEDS_COLLECTED')
  WHERE NEW.transaction_kind='REFUND'
   AND COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END)
     FROM payment_transactions WHERE bill_id=NEW.bill_id AND status='CONFIRMED'),0)-NEW.amount_minor<0;
END;

CREATE TRIGGER payment_transaction_void_financial_guard BEFORE UPDATE OF status ON payment_transactions
WHEN OLD.status='CONFIRMED' AND NEW.status='VOID'
BEGIN
 SELECT RAISE(ABORT,'BILLING_VOID_BREAKS_FINANCIAL_BALANCE')
  WHERE COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END)
    FROM payment_transactions WHERE bill_id=OLD.bill_id AND status='CONFIRMED'),0)
    -IIF(OLD.transaction_kind='PAYMENT',OLD.amount_minor,-OLD.amount_minor) < 0;
 SELECT RAISE(ABORT,'BILLING_VOID_BREAKS_FINANCIAL_BALANCE')
  WHERE COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END)
    FROM payment_transactions WHERE bill_id=OLD.bill_id AND status='CONFIRMED'),0)
    -IIF(OLD.transaction_kind='PAYMENT',OLD.amount_minor,-OLD.amount_minor) >
   ((SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
      FROM bill_items WHERE bill_id=OLD.bill_id)
    +(SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
      FROM specialty_bill_items WHERE bill_id=OLD.bill_id)
    +(SELECT COALESCE(SUM(quantity*unit_price_minor),0)
      FROM open_studio_walkin_bill_items WHERE bill_id=OLD.bill_id)
    -(SELECT bill_discount_minor FROM bills WHERE id=OLD.bill_id));
END;
