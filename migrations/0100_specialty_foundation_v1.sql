-- Specialty Foundation V1: durable facts + permissive policy evaluation points.
-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE specialty_offers (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  specialty_module_id TEXT NOT NULL REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  offer_code TEXT NOT NULL CHECK(length(trim(offer_code)) BETWEEN 1 AND 96 AND offer_code=lower(trim(offer_code))),
  offer_mode TEXT NOT NULL CHECK(length(trim(offer_mode)) BETWEEN 1 AND 64 AND offer_mode=upper(trim(offer_mode))),
  list_price_minor INTEGER NOT NULL CHECK(list_price_minor>=0),
  currency TEXT NOT NULL CHECK(length(currency)=3 AND currency=upper(currency)),
  nominal_units INTEGER NOT NULL CHECK(nominal_units>=0),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(specialty_module_id,offer_code)
);
CREATE INDEX idx_specialty_offers_module_enabled
  ON specialty_offers(specialty_module_id,enabled,offer_code);
CREATE TRIGGER specialty_offer_delete_guard BEFORE DELETE ON specialty_offers
BEGIN SELECT RAISE(ABORT,'SPECIALTY_OFFER_HISTORY_IMMUTABLE'); END;

CREATE TABLE pinoria_relics (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  relic_key TEXT NOT NULL UNIQUE CHECK(length(trim(relic_key)) BETWEEN 1 AND 120 AND relic_key=lower(trim(relic_key))),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 160),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE TRIGGER pinoria_relic_archive_guard BEFORE UPDATE OF status ON pinoria_relics
WHEN OLD.status='ARCHIVED' AND NEW.status<>'ARCHIVED'
BEGIN SELECT RAISE(ABORT,'PINORIA_RELIC_ARCHIVED_IMMUTABLE'); END;
CREATE TRIGGER pinoria_relic_delete_guard BEFORE DELETE ON pinoria_relics
BEGIN SELECT RAISE(ABORT,'PINORIA_RELIC_HISTORY_IMMUTABLE'); END;

CREATE TABLE specialty_reward_definitions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  specialty_module_id TEXT NOT NULL REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  reward_code TEXT NOT NULL CHECK(length(trim(reward_code)) BETWEEN 1 AND 96 AND reward_code=lower(trim(reward_code))),
  reward_kind TEXT NOT NULL CHECK(reward_kind IN ('PHYSICAL','PINORIA_RELIC')),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 160),
  pinoria_relic_id TEXT REFERENCES pinoria_relics(id) ON DELETE RESTRICT,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),  UNIQUE(specialty_module_id,reward_code),
  CHECK((reward_kind='PHYSICAL' AND pinoria_relic_id IS NULL)
    OR (reward_kind='PINORIA_RELIC' AND pinoria_relic_id IS NOT NULL))
);
CREATE INDEX idx_specialty_rewards_module_status
  ON specialty_reward_definitions(specialty_module_id,status,reward_code);
CREATE TRIGGER specialty_reward_archive_guard BEFORE UPDATE OF status ON specialty_reward_definitions
WHEN OLD.status='ARCHIVED' AND NEW.status<>'ARCHIVED'
BEGIN SELECT RAISE(ABORT,'SPECIALTY_REWARD_ARCHIVED_IMMUTABLE'); END;
CREATE TRIGGER specialty_reward_delete_guard BEFORE DELETE ON specialty_reward_definitions
BEGIN SELECT RAISE(ABORT,'SPECIALTY_REWARD_HISTORY_IMMUTABLE'); END;

CREATE TABLE specialty_purchases (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  specialty_module_id TEXT NOT NULL REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  specialty_offer_id TEXT NOT NULL REFERENCES specialty_offers(id) ON DELETE RESTRICT,
  offer_mode_snapshot TEXT NOT NULL CHECK(length(trim(offer_mode_snapshot)) BETWEEN 1 AND 64),
  price_minor_snapshot INTEGER NOT NULL CHECK(price_minor_snapshot>=0),
  currency_snapshot TEXT NOT NULL CHECK(length(currency_snapshot)=3 AND currency_snapshot=upper(currency_snapshot)),
  nominal_units_snapshot INTEGER NOT NULL CHECK(nominal_units_snapshot>=0),
  source_subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE RESTRICT,
  policy_source TEXT NOT NULL CHECK(policy_source IN ('BUILTIN_PERMISSIVE_V1','POLICY_CENTER')),
  policy_version_id TEXT REFERENCES policy_versions(id) ON DELETE RESTRICT,
  purchased_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  purchased_at TEXT NOT NULL,
  CHECK((policy_source='POLICY_CENTER' AND policy_version_id IS NOT NULL)
    OR (policy_source='BUILTIN_PERMISSIVE_V1' AND policy_version_id IS NULL)));
CREATE INDEX idx_specialty_purchases_student
  ON specialty_purchases(student_profile_id,purchased_at,id);
CREATE INDEX idx_specialty_purchases_subscription
  ON specialty_purchases(source_subscription_id,purchased_at,id)
  WHERE source_subscription_id IS NOT NULL;
CREATE TRIGGER specialty_purchase_update_guard BEFORE UPDATE ON specialty_purchases
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PURCHASE_IMMUTABLE'); END;
CREATE TRIGGER specialty_purchase_delete_guard BEFORE DELETE ON specialty_purchases
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PURCHASE_IMMUTABLE'); END;
CREATE TRIGGER specialty_purchase_offer_snapshot_guard BEFORE INSERT ON specialty_purchases
WHEN NOT EXISTS(
  SELECT 1 FROM specialty_offers o
  WHERE o.id=NEW.specialty_offer_id
    AND o.specialty_module_id=NEW.specialty_module_id
    AND o.enabled=1
    AND o.offer_mode=NEW.offer_mode_snapshot
    AND o.list_price_minor=NEW.price_minor_snapshot
    AND o.currency=NEW.currency_snapshot
    AND o.nominal_units=NEW.nominal_units_snapshot
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_OFFER_STALE'); END;
CREATE TRIGGER specialty_purchase_subscription_guard BEFORE INSERT ON specialty_purchases
WHEN NEW.source_subscription_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM subscriptions s
  JOIN specialty_modules m ON m.id=NEW.specialty_module_id
  JOIN specialty_families f ON f.id=m.family_id
  WHERE s.id=NEW.source_subscription_id
    AND s.student_profile_id=NEW.student_profile_id
    AND s.path_program_id=f.path_program_id
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_SUBSCRIPTION_MISMATCH'); END;

CREATE TABLE specialty_bill_items (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE RESTRICT,
  specialty_purchase_id TEXT NOT NULL UNIQUE REFERENCES specialty_purchases(id) ON DELETE RESTRICT,
  specialty_offer_id TEXT NOT NULL REFERENCES specialty_offers(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity>0),
  unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor>=0),
  discount_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(discount_amount_minor>=0),
  description_snapshot TEXT NOT NULL CHECK(length(trim(description_snapshot)) BETWEEN 1 AND 200),
  created_at TEXT NOT NULL,
  CHECK(discount_amount_minor<=quantity*unit_price_minor)
);
CREATE INDEX idx_specialty_bill_items_bill ON specialty_bill_items(bill_id,id);
CREATE INDEX idx_specialty_bill_items_student ON specialty_bill_items(student_profile_id,created_at,id);
CREATE TRIGGER specialty_bill_item_update_guard BEFORE UPDATE ON specialty_bill_items
BEGIN SELECT RAISE(ABORT,'BILLING_SPECIALTY_ITEM_IMMUTABLE'); END;
CREATE TRIGGER specialty_bill_item_delete_guard BEFORE DELETE ON specialty_bill_items
BEGIN SELECT RAISE(ABORT,'BILLING_SPECIALTY_ITEM_IMMUTABLE'); END;
CREATE TRIGGER specialty_bill_item_snapshot_guard BEFORE INSERT ON specialty_bill_items
WHEN NOT EXISTS(
  SELECT 1 FROM specialty_purchases p
  WHERE p.id=NEW.specialty_purchase_id
    AND p.bill_id=NEW.bill_id
    AND p.specialty_offer_id=NEW.specialty_offer_id
    AND p.student_profile_id=NEW.student_profile_id
    AND p.price_minor_snapshot=NEW.unit_price_minor
)
BEGIN SELECT RAISE(ABORT,'BILLING_SPECIALTY_ITEM_STALE'); END;

CREATE TABLE specialty_allocations (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  specialty_purchase_id TEXT NOT NULL UNIQUE REFERENCES specialty_purchases(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  specialty_module_id TEXT NOT NULL REFERENCES specialty_modules(id) ON DELETE RESTRICT,
  source_subscription_id TEXT REFERENCES subscriptions(id) ON DELETE RESTRICT,
  allocated_units INTEGER NOT NULL CHECK(allocated_units>=0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_specialty_allocations_student
  ON specialty_allocations(student_profile_id,created_at,id);
CREATE TRIGGER specialty_allocation_update_guard BEFORE UPDATE ON specialty_allocations
BEGIN SELECT RAISE(ABORT,'SPECIALTY_ALLOCATION_IMMUTABLE'); END;
CREATE TRIGGER specialty_allocation_delete_guard BEFORE DELETE ON specialty_allocations
BEGIN SELECT RAISE(ABORT,'SPECIALTY_ALLOCATION_IMMUTABLE'); END;
CREATE TRIGGER specialty_allocation_purchase_guard BEFORE INSERT ON specialty_allocations
WHEN NOT EXISTS(
  SELECT 1 FROM specialty_purchases p
  WHERE p.id=NEW.specialty_purchase_id
    AND p.student_profile_id=NEW.student_profile_id
    AND p.specialty_module_id=NEW.specialty_module_id
    AND p.source_subscription_id IS NEW.source_subscription_id
    AND p.nominal_units_snapshot=NEW.allocated_units
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_ALLOCATION_LINEAGE_INVALID'); END;

CREATE TABLE specialty_unit_claims (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  specialty_allocation_id TEXT NOT NULL REFERENCES specialty_allocations(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK(quantity>0),
  source_service_unit_movement_id TEXT REFERENCES service_unit_movements(id) ON DELETE RESTRICT,
  claimed_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  claimed_at TEXT NOT NULL,
  UNIQUE(specialty_allocation_id,session_id)
);
CREATE INDEX idx_specialty_unit_claims_allocation
  ON specialty_unit_claims(specialty_allocation_id,claimed_at,id);
CREATE TRIGGER specialty_unit_claim_update_guard BEFORE UPDATE ON specialty_unit_claims
BEGIN SELECT RAISE(ABORT,'SPECIALTY_UNIT_CLAIM_IMMUTABLE'); END;
CREATE TRIGGER specialty_unit_claim_delete_guard BEFORE DELETE ON specialty_unit_claims
BEGIN SELECT RAISE(ABORT,'SPECIALTY_UNIT_CLAIM_IMMUTABLE'); END;
CREATE TRIGGER specialty_unit_claim_path_guard BEFORE INSERT ON specialty_unit_claims
WHEN NOT EXISTS(
  SELECT 1 FROM specialty_allocations a
  JOIN specialty_modules m ON m.id=a.specialty_module_id
  JOIN specialty_families f ON f.id=m.family_id
  JOIN sessions s ON s.id=NEW.session_id
  WHERE a.id=NEW.specialty_allocation_id
    AND a.student_profile_id IN (
      SELECT student_profile_id FROM specialty_allocations WHERE id=NEW.specialty_allocation_id
    )
    AND f.path_program_id=s.path_program_id
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_SESSION_PATH_MISMATCH'); END;
CREATE TRIGGER specialty_unit_claim_balance_guard BEFORE INSERT ON specialty_unit_claims
WHEN NEW.quantity>(
  SELECT allocated_units-COALESCE((SELECT SUM(c.quantity) FROM specialty_unit_claims c
    WHERE c.specialty_allocation_id=a.id),0)
  FROM specialty_allocations a WHERE a.id=NEW.specialty_allocation_id
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_ALLOCATION_EXHAUSTED'); END;
CREATE TRIGGER specialty_unit_claim_service_unit_guard BEFORE INSERT ON specialty_unit_claims
WHEN NEW.source_service_unit_movement_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM specialty_allocations a
  JOIN service_unit_movements m ON m.id=NEW.source_service_unit_movement_id
  WHERE a.id=NEW.specialty_allocation_id
    AND a.source_subscription_id IS NOT NULL
    AND m.subscription_id=a.source_subscription_id
    AND m.movement_type='CONSUME'
    AND m.session_id=NEW.session_id
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_SERVICE_UNIT_LINEAGE_INVALID'); END;

CREATE TABLE specialty_completions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  specialty_allocation_id TEXT NOT NULL UNIQUE REFERENCES specialty_allocations(id) ON DELETE RESTRICT,
  completed_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  policy_source TEXT NOT NULL CHECK(policy_source IN ('BUILTIN_PERMISSIVE_V1','POLICY_CENTER')),
  policy_version_id TEXT REFERENCES policy_versions(id) ON DELETE RESTRICT,
  evidence_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(evidence_json)),
  completed_at TEXT NOT NULL,
  CHECK((policy_source='POLICY_CENTER' AND policy_version_id IS NOT NULL)
    OR (policy_source='BUILTIN_PERMISSIVE_V1' AND policy_version_id IS NULL))
);
CREATE TRIGGER specialty_completion_update_guard BEFORE UPDATE ON specialty_completions
BEGIN SELECT RAISE(ABORT,'SPECIALTY_COMPLETION_IMMUTABLE'); END;
CREATE TRIGGER specialty_completion_delete_guard BEFORE DELETE ON specialty_completions
BEGIN SELECT RAISE(ABORT,'SPECIALTY_COMPLETION_IMMUTABLE'); END;

CREATE TABLE specialty_physical_reward_grants (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  specialty_completion_id TEXT NOT NULL REFERENCES specialty_completions(id) ON DELETE RESTRICT,
  reward_definition_id TEXT NOT NULL REFERENCES specialty_reward_definitions(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','FULFILLED')),
  granted_at TEXT NOT NULL,
  fulfilled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  fulfilled_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(specialty_completion_id,reward_definition_id),
  CHECK((status='PENDING' AND fulfilled_by_user_id IS NULL AND fulfilled_at IS NULL)
    OR (status='FULFILLED' AND fulfilled_by_user_id IS NOT NULL AND fulfilled_at IS NOT NULL))
);
CREATE INDEX idx_specialty_physical_rewards_student
  ON specialty_physical_reward_grants(student_profile_id,status,granted_at,id);
CREATE TRIGGER specialty_physical_reward_lineage_guard BEFORE INSERT ON specialty_physical_reward_grants
WHEN NOT EXISTS(
  SELECT 1 FROM specialty_completions c
  JOIN specialty_allocations a ON a.id=c.specialty_allocation_id
  JOIN specialty_reward_definitions r ON r.id=NEW.reward_definition_id
  WHERE c.id=NEW.specialty_completion_id
    AND a.student_profile_id=NEW.student_profile_id
    AND r.specialty_module_id=a.specialty_module_id
    AND r.reward_kind='PHYSICAL'
    AND r.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PHYSICAL_REWARD_LINEAGE_INVALID'); END;
CREATE TRIGGER specialty_physical_reward_update_guard BEFORE UPDATE ON specialty_physical_reward_grants
WHEN NOT (
  OLD.status='PENDING' AND NEW.status='FULFILLED'
  AND NEW.id=OLD.id
  AND NEW.specialty_completion_id=OLD.specialty_completion_id
  AND NEW.reward_definition_id=OLD.reward_definition_id
  AND NEW.student_profile_id=OLD.student_profile_id
  AND NEW.granted_at=OLD.granted_at
  AND NEW.version=OLD.version+1
  AND NEW.fulfilled_by_user_id IS NOT NULL
  AND NEW.fulfilled_at IS NOT NULL
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PHYSICAL_REWARD_IMMUTABLE'); END;
CREATE TRIGGER specialty_physical_reward_delete_guard BEFORE DELETE ON specialty_physical_reward_grants
BEGIN SELECT RAISE(ABORT,'SPECIALTY_PHYSICAL_REWARD_IMMUTABLE'); END;

CREATE TABLE pinoria_student_relic_grants (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  pinoria_relic_id TEXT NOT NULL REFERENCES pinoria_relics(id) ON DELETE RESTRICT,
  specialty_completion_id TEXT NOT NULL REFERENCES specialty_completions(id) ON DELETE RESTRICT,
  reward_definition_id TEXT NOT NULL REFERENCES specialty_reward_definitions(id) ON DELETE RESTRICT,
  granted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  UNIQUE(specialty_completion_id,reward_definition_id)
);
CREATE INDEX idx_pinoria_student_relic_grants_student
  ON pinoria_student_relic_grants(student_profile_id,granted_at,id);
CREATE TRIGGER pinoria_student_relic_grant_lineage_guard BEFORE INSERT ON pinoria_student_relic_grants
WHEN NOT EXISTS(
  SELECT 1 FROM specialty_completions c
  JOIN specialty_allocations a ON a.id=c.specialty_allocation_id
  JOIN specialty_reward_definitions r ON r.id=NEW.reward_definition_id
  WHERE c.id=NEW.specialty_completion_id
    AND a.student_profile_id=NEW.student_profile_id
    AND r.specialty_module_id=a.specialty_module_id
    AND r.reward_kind='PINORIA_RELIC'
    AND r.pinoria_relic_id=NEW.pinoria_relic_id
    AND r.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_RELIC_GRANT_LINEAGE_INVALID'); END;
CREATE TRIGGER pinoria_student_relic_grant_update_guard BEFORE UPDATE ON pinoria_student_relic_grants
BEGIN SELECT RAISE(ABORT,'PINORIA_RELIC_GRANT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_student_relic_grant_delete_guard BEFORE DELETE ON pinoria_student_relic_grants
BEGIN SELECT RAISE(ABORT,'PINORIA_RELIC_GRANT_IMMUTABLE'); END;

-- Existing Billing guards predate Specialty line items. Rebind them to the combined bill total.
DROP TRIGGER bill_void_financial_guard;
DROP TRIGGER payment_transaction_confirmed_insert_guard;
DROP TRIGGER payment_transaction_void_financial_guard;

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
    WHERE (SELECT voided_at FROM bills WHERE id=NEW.bill_id) IS NOT NULL;  SELECT RAISE(ABORT,'BILLING_PAYMENT_EXCEEDS_BALANCE')
    WHERE NEW.transaction_kind='PAYMENT' AND
      COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END)
        FROM payment_transactions WHERE bill_id=NEW.bill_id AND status='CONFIRMED'),0)+NEW.amount_minor>
      ((SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
        FROM bill_items WHERE bill_id=NEW.bill_id)
       +(SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
        FROM specialty_bill_items WHERE bill_id=NEW.bill_id)
       -(SELECT bill_discount_minor FROM bills WHERE id=NEW.bill_id));
  SELECT RAISE(ABORT,'BILLING_REFUND_EXCEEDS_COLLECTED')
    WHERE NEW.transaction_kind='REFUND' AND
      COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END)
        FROM payment_transactions WHERE bill_id=NEW.bill_id AND status='CONFIRMED'),0)-NEW.amount_minor<0;
END;

CREATE TRIGGER payment_transaction_void_financial_guard BEFORE UPDATE OF status ON payment_transactions
WHEN OLD.status='CONFIRMED' AND NEW.status='VOID'
BEGIN
  SELECT RAISE(ABORT,'BILLING_VOID_BREAKS_FINANCIAL_BALANCE')
    WHERE COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END)
      FROM payment_transactions WHERE bill_id=OLD.bill_id AND status='CONFIRMED'),0)
      - CASE WHEN OLD.transaction_kind='PAYMENT' THEN OLD.amount_minor ELSE -OLD.amount_minor END < 0;
  SELECT RAISE(ABORT,'BILLING_VOID_BREAKS_FINANCIAL_BALANCE')
    WHERE COALESCE((SELECT SUM(CASE WHEN transaction_kind='PAYMENT' THEN amount_minor ELSE -amount_minor END)
      FROM payment_transactions WHERE bill_id=OLD.bill_id AND status='CONFIRMED'),0)
      - CASE WHEN OLD.transaction_kind='PAYMENT' THEN OLD.amount_minor ELSE -OLD.amount_minor END >      ((SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
        FROM bill_items WHERE bill_id=OLD.bill_id)
       +(SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
        FROM specialty_bill_items WHERE bill_id=OLD.bill_id)
       -(SELECT bill_discount_minor FROM bills WHERE id=OLD.bill_id));
END;