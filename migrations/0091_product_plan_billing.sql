-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE product_plans (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  cadence INTEGER NOT NULL CHECK (cadence BETWEEN 1 AND 6),
  term_weeks INTEGER NOT NULL CHECK (term_weeks IN (12,24,48)),
  list_price_minor INTEGER NOT NULL CHECK (list_price_minor>=0),
  currency TEXT NOT NULL CHECK (length(currency)=3 AND currency=upper(currency)),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  badge TEXT NOT NULL CHECK (badge IN ('ENTRY','HERO','STANDARD')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  UNIQUE(cadence,term_weeks)
);
CREATE UNIQUE INDEX idx_product_plans_entry_badge ON product_plans(badge) WHERE badge='ENTRY';
CREATE UNIQUE INDEX idx_product_plans_hero_badge ON product_plans(badge) WHERE badge='HERO';
CREATE TRIGGER product_plan_identity_immutable BEFORE UPDATE OF cadence,term_weeks ON product_plans
BEGIN SELECT RAISE(ABORT,'BILLING_PRODUCT_PLAN_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER product_plan_delete_guard BEFORE DELETE ON product_plans
BEGIN SELECT RAISE(ABORT,'BILLING_PRODUCT_PLAN_HISTORY_IMMUTABLE'); END;

INSERT INTO product_plans(id,cadence,term_weeks,list_price_minor,currency,enabled,badge,created_at,updated_at,version) VALUES
('0199f000-0001-7000-8000-000000000001',1,12,1990000,'VND',1,'ENTRY','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0002-7000-8000-000000000002',1,24,3900000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0003-7000-8000-000000000003',1,48,7200000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0004-7000-8000-000000000004',2,12,3900000,'VND',1,'HERO','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0005-7000-8000-000000000005',2,24,7200000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0006-7000-8000-000000000006',2,48,13200000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0007-7000-8000-000000000007',3,12,5400000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0008-7000-8000-000000000008',3,24,9900000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0009-7000-8000-000000000009',3,48,18000000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0010-7000-8000-000000000010',4,12,6600000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0011-7000-8000-000000000011',4,24,12000000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0012-7000-8000-000000000012',4,48,21600000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0013-7000-8000-000000000013',5,12,7800000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0014-7000-8000-000000000014',5,24,14000000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0015-7000-8000-000000000015',5,48,25000000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0016-7000-8000-000000000016',6,12,9000000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0017-7000-8000-000000000017',6,24,16000000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1),
('0199f000-0018-7000-8000-000000000018',6,48,28800000,'VND',1,'STANDARD','2026-09-23T00:00:00.000Z','2026-09-23T00:00:00.000Z',1);

ALTER TABLE subscriptions ADD COLUMN contractual_starts_on TEXT CHECK (contractual_starts_on IS NULL OR (contractual_starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(contractual_starts_on)=contractual_starts_on));
ALTER TABLE subscriptions ADD COLUMN product_plan_id TEXT REFERENCES product_plans(id) ON DELETE RESTRICT;
ALTER TABLE subscriptions ADD COLUMN term_weeks INTEGER CHECK (term_weeks IS NULL OR term_weeks IN (12,24,48));
CREATE TRIGGER subscription_product_plan_pair_insert_guard BEFORE INSERT ON subscriptions
WHEN (NEW.product_plan_id IS NULL) <> (NEW.term_weeks IS NULL)
  OR (NEW.product_plan_id IS NOT NULL AND (NEW.contractual_starts_on IS NULL OR NEW.contractual_ends_on IS NULL))
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_PLAN_SNAPSHOT_INVALID'); END;
CREATE TRIGGER subscription_product_plan_pair_update_guard BEFORE UPDATE OF product_plan_id,term_weeks,contractual_starts_on,contractual_ends_on ON subscriptions
WHEN (NEW.product_plan_id IS NULL) <> (NEW.term_weeks IS NULL)
  OR (NEW.product_plan_id IS NOT NULL AND (NEW.contractual_starts_on IS NULL OR NEW.contractual_ends_on IS NULL))
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_PLAN_SNAPSHOT_INVALID'); END;
CREATE TRIGGER subscription_contractual_start_immutable BEFORE UPDATE OF contractual_starts_on ON subscriptions
WHEN OLD.contractual_starts_on IS NOT NULL AND NEW.contractual_starts_on IS NOT OLD.contractual_starts_on
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_CONTRACT_START_IMMUTABLE'); END;
CREATE TRIGGER subscription_product_plan_contract_insert_guard BEFORE INSERT ON subscriptions
WHEN NEW.product_plan_id IS NOT NULL
  AND date(NEW.contractual_starts_on,'+'||(NEW.term_weeks*7)||' days')<>NEW.contractual_ends_on
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_CONTRACT_TERM_INVALID'); END;
CREATE TRIGGER subscription_product_plan_contract_update_guard BEFORE UPDATE OF product_plan_id,term_weeks,contractual_starts_on,contractual_ends_on ON subscriptions
WHEN NEW.product_plan_id IS NOT NULL
  AND date(NEW.contractual_starts_on,'+'||(NEW.term_weeks*7)||' days')<>NEW.contractual_ends_on
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_CONTRACT_TERM_INVALID'); END;
CREATE TRIGGER subscription_product_plan_snapshot_immutable BEFORE UPDATE OF product_plan_id,term_weeks ON subscriptions
WHEN NEW.product_plan_id IS NOT OLD.product_plan_id OR NEW.term_weeks IS NOT OLD.term_weeks
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_PLAN_SNAPSHOT_IMMUTABLE'); END;

CREATE TABLE bills (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  payer_parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  currency TEXT NOT NULL CHECK (length(currency)=3 AND currency=upper(currency)),
  bill_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (bill_discount_minor>=0),
  due_on TEXT CHECK (due_on IS NULL OR (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(due_on)=due_on)),
  campaign_reference TEXT CHECK (campaign_reference IS NULL OR length(trim(campaign_reference)) BETWEEN 1 AND 200),
  voided_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  voided_at TEXT,
  void_reason TEXT CHECK (void_reason IS NULL OR length(trim(void_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  CHECK ((voided_at IS NULL AND voided_by_user_id IS NULL AND void_reason IS NULL)
      OR (voided_at IS NOT NULL AND voided_by_user_id IS NOT NULL AND void_reason IS NOT NULL))
);
CREATE INDEX idx_bills_payer_created ON bills(payer_parent_user_id,created_at,id);
CREATE TRIGGER bill_update_guard BEFORE UPDATE ON bills
WHEN NOT (OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
  AND NEW.payer_parent_user_id=OLD.payer_parent_user_id AND NEW.currency=OLD.currency
  AND NEW.bill_discount_minor=OLD.bill_discount_minor AND NEW.due_on IS OLD.due_on
  AND NEW.campaign_reference IS OLD.campaign_reference AND NEW.version=OLD.version+1)
BEGIN SELECT RAISE(ABORT,'BILLING_BILL_IMMUTABLE'); END;
CREATE TRIGGER bill_delete_guard BEFORE DELETE ON bills
BEGIN SELECT RAISE(ABORT,'BILLING_BILL_HISTORY_IMMUTABLE'); END;

CREATE TABLE bill_items (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE RESTRICT,
  product_plan_id TEXT NOT NULL REFERENCES product_plans(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  subscription_id TEXT NOT NULL UNIQUE REFERENCES subscriptions(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity>0),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor>=0),
  discount_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount_minor>=0),
  description_snapshot TEXT NOT NULL CHECK (length(trim(description_snapshot)) BETWEEN 1 AND 200),
  created_at TEXT NOT NULL,
  CHECK (discount_amount_minor<=quantity*unit_price_minor)
);
CREATE INDEX idx_bill_items_bill ON bill_items(bill_id,id);
CREATE INDEX idx_bill_items_student ON bill_items(student_profile_id,created_at,id);
CREATE TRIGGER bill_item_update_guard BEFORE UPDATE ON bill_items
BEGIN SELECT RAISE(ABORT,'BILLING_BILL_ITEM_IMMUTABLE'); END;
CREATE TRIGGER bill_item_delete_guard BEFORE DELETE ON bill_items
BEGIN SELECT RAISE(ABORT,'BILLING_BILL_ITEM_IMMUTABLE'); END;
CREATE TRIGGER bill_item_sale_authority_guard BEFORE INSERT ON bill_items
BEGIN
  SELECT RAISE(ABORT,'BILLING_SALE_PLAN_STALE')
    WHERE NOT EXISTS (
      SELECT 1
      FROM product_plans p
      JOIN bills b ON b.id=NEW.bill_id
      WHERE p.id=NEW.product_plan_id
        AND p.enabled=1
        AND p.list_price_minor=NEW.unit_price_minor
        AND p.currency=b.currency
    );
  SELECT RAISE(ABORT,'BILLING_SALE_AUTHORITY_STALE')
    WHERE NOT EXISTS (
      SELECT 1
      FROM bills b
      JOIN parent_users pu ON pu.id=b.payer_parent_user_id AND pu.status='ACTIVE'
      JOIN student_profiles sp ON sp.id=NEW.student_profile_id AND sp.status='ACTIVE'
      JOIN subscriptions s ON s.id=NEW.subscription_id
        AND s.student_profile_id=NEW.student_profile_id
        AND s.product_plan_id=NEW.product_plan_id
      JOIN path_programs pp ON pp.id=s.path_program_id AND pp.status='ACTIVE'
      WHERE b.id=NEW.bill_id
        AND EXISTS (
          SELECT 1 FROM guardian_relationships g
          WHERE g.parent_user_id=b.payer_parent_user_id
            AND g.student_id=NEW.student_profile_id
            AND g.status='ACTIVE'
            AND g.effective_from<=b.created_at
            AND (g.effective_until_exclusive IS NULL OR b.created_at<g.effective_until_exclusive)
        )
    );
END;

CREATE TABLE payment_transactions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE RESTRICT,
  transaction_kind TEXT NOT NULL CHECK (transaction_kind IN ('PAYMENT','REFUND')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor>0),
  occurred_at TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('CASH','BANK_TRANSFER','CARD','OTHER')),
  reference TEXT CHECK (reference IS NULL OR length(trim(reference)) BETWEEN 1 AND 200),
  note TEXT CHECK (note IS NULL OR length(trim(note)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','VOID')),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  voided_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  voided_at TEXT,
  void_reason TEXT CHECK (void_reason IS NULL OR length(trim(void_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  CHECK ((status='CONFIRMED' AND voided_by_user_id IS NULL AND voided_at IS NULL AND void_reason IS NULL)
      OR (status='VOID' AND voided_by_user_id IS NOT NULL AND voided_at IS NOT NULL AND void_reason IS NOT NULL))
);
CREATE INDEX idx_payment_transactions_bill ON payment_transactions(bill_id,occurred_at,id);
CREATE TRIGGER bill_void_financial_guard BEFORE UPDATE OF voided_at ON bills
WHEN OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'BILLING_BILL_HAS_CONFIRMED_TRANSACTIONS')
    WHERE EXISTS (SELECT 1 FROM payment_transactions WHERE bill_id=OLD.id AND status='CONFIRMED');
END;
CREATE TRIGGER payment_transaction_confirmed_insert_guard BEFORE INSERT ON payment_transactions
WHEN NEW.status='CONFIRMED'
BEGIN
  SELECT RAISE(ABORT,'BILLING_TRANSACTION_ON_VOID_BILL')
    WHERE (SELECT voided_at FROM bills WHERE id=NEW.bill_id) IS NOT NULL;
  SELECT RAISE(ABORT,'BILLING_PAYMENT_EXCEEDS_BALANCE')
    WHERE NEW.transaction_kind='PAYMENT' AND
      COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END) FROM payment_transactions WHERE bill_id=NEW.bill_id AND status='CONFIRMED'),0)+NEW.amount_minor>
      (SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)-bill_discount_minor FROM bills LEFT JOIN bill_items ON bill_items.bill_id=bills.id WHERE bills.id=NEW.bill_id GROUP BY bills.id);
  SELECT RAISE(ABORT,'BILLING_REFUND_EXCEEDS_COLLECTED')
    WHERE NEW.transaction_kind='REFUND' AND
      COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END) FROM payment_transactions WHERE bill_id=NEW.bill_id AND status='CONFIRMED'),0)-NEW.amount_minor<0;
END;
CREATE TRIGGER payment_transaction_void_financial_guard BEFORE UPDATE OF status ON payment_transactions
WHEN OLD.status='CONFIRMED' AND NEW.status='VOID'
BEGIN
  SELECT RAISE(ABORT,'BILLING_VOID_BREAKS_FINANCIAL_BALANCE')
    WHERE COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END) FROM payment_transactions WHERE bill_id=OLD.bill_id AND status='CONFIRMED'),0)
      - CASE WHEN OLD.transaction_kind='PAYMENT' THEN OLD.amount_minor ELSE -OLD.amount_minor END < 0;
  SELECT RAISE(ABORT,'BILLING_VOID_BREAKS_FINANCIAL_BALANCE')
    WHERE COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END) FROM payment_transactions WHERE bill_id=OLD.bill_id AND status='CONFIRMED'),0)
      - CASE WHEN OLD.transaction_kind='PAYMENT' THEN OLD.amount_minor ELSE -OLD.amount_minor END >
      (SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)-bill_discount_minor FROM bills LEFT JOIN bill_items ON bill_items.bill_id=bills.id WHERE bills.id=OLD.bill_id GROUP BY bills.id);
END;
CREATE TRIGGER payment_transaction_update_guard BEFORE UPDATE ON payment_transactions
WHEN NOT (OLD.status='CONFIRMED' AND NEW.status='VOID'
  AND NEW.bill_id=OLD.bill_id AND NEW.transaction_kind=OLD.transaction_kind
  AND NEW.amount_minor=OLD.amount_minor AND NEW.occurred_at=OLD.occurred_at
  AND NEW.method=OLD.method AND NEW.reference IS OLD.reference AND NEW.note IS OLD.note
  AND NEW.created_by_user_id=OLD.created_by_user_id AND NEW.created_at=OLD.created_at
  AND NEW.version=OLD.version+1)
BEGIN SELECT RAISE(ABORT,'BILLING_PAYMENT_TRANSACTION_IMMUTABLE'); END;
CREATE TRIGGER payment_transaction_delete_guard BEFORE DELETE ON payment_transactions
BEGIN SELECT RAISE(ABORT,'BILLING_PAYMENT_TRANSACTION_IMMUTABLE'); END;
