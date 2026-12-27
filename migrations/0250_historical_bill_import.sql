-- PAP-3087: immutable historical subtype. No synthetic activation or completion.
CREATE TABLE historical_bill_imports (
  bill_id TEXT PRIMARY KEY NOT NULL REFERENCES bills(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  source_key TEXT NOT NULL UNIQUE,
  request_key TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE TABLE historical_payment_sources (
  source_key TEXT PRIMARY KEY NOT NULL,
  bill_id TEXT NOT NULL REFERENCES historical_bill_imports(bill_id) ON DELETE RESTRICT,
  payment_id TEXT NOT NULL UNIQUE REFERENCES payment_transactions(id) ON DELETE RESTRICT
);
CREATE TRIGGER historical_bill_import_guard BEFORE INSERT ON historical_bill_imports
WHEN NOT EXISTS (SELECT 1 FROM bill_items WHERE bill_id=NEW.bill_id)
 OR EXISTS (
   SELECT 1 FROM bill_items i JOIN subscriptions s ON s.id=i.subscription_id
   WHERE i.bill_id=NEW.bill_id AND (
     s.lifecycle<>'DRAFT' OR s.center_id IS NOT NEW.center_id OR s.commercial_reference IS NOT 'bill:'||NEW.bill_id
     OR s.contractual_ends_on IS NULL OR s.contractual_ends_on>=date(NEW.imported_at,'+7 hours')
     OR EXISTS (SELECT 1 FROM enrollments e WHERE e.subscription_id=s.id)
   )
 )
BEGIN SELECT RAISE(ABORT,'HISTORICAL_CONTRACT_INVALID'); END;
CREATE TRIGGER historical_bill_line_guard BEFORE INSERT ON bill_items
WHEN EXISTS (SELECT 1 FROM historical_bill_imports WHERE bill_id=NEW.bill_id)
BEGIN SELECT RAISE(ABORT,'HISTORICAL_BILL_SEALED'); END;
CREATE TRIGGER historical_contract_lock BEFORE UPDATE ON subscriptions
WHEN EXISTS (SELECT 1 FROM bill_items i JOIN historical_bill_imports h ON h.bill_id=i.bill_id WHERE i.subscription_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'HISTORICAL_CONTRACT_IMMUTABLE'); END;
CREATE TRIGGER historical_placement_guard BEFORE INSERT ON enrollments
WHEN EXISTS (SELECT 1 FROM bill_items i JOIN historical_bill_imports h ON h.bill_id=i.bill_id WHERE i.subscription_id=NEW.subscription_id)
BEGIN SELECT RAISE(ABORT,'HISTORICAL_CONTRACT_NO_PLACEMENT'); END;
CREATE TRIGGER historical_placement_move_guard BEFORE UPDATE OF subscription_id ON enrollments
WHEN EXISTS (SELECT 1 FROM bill_items i JOIN historical_bill_imports h ON h.bill_id=i.bill_id WHERE i.subscription_id=NEW.subscription_id)
BEGIN SELECT RAISE(ABORT,'HISTORICAL_CONTRACT_NO_PLACEMENT'); END;
CREATE TRIGGER historical_payment_source_guard BEFORE INSERT ON historical_payment_sources
WHEN NOT EXISTS (SELECT 1 FROM payment_transactions WHERE id=NEW.payment_id AND bill_id=NEW.bill_id
 AND transaction_kind='PAYMENT' AND status='CONFIRMED' AND reference='Notion:'||NEW.source_key)
BEGIN SELECT RAISE(ABORT,'HISTORICAL_PAYMENT_MISMATCH'); END;
CREATE TRIGGER historical_bill_imports_update_guard BEFORE UPDATE ON historical_bill_imports
BEGIN SELECT RAISE(ABORT,'HISTORICAL_SOURCE_IMMUTABLE'); END;
CREATE TRIGGER historical_bill_imports_delete_guard BEFORE DELETE ON historical_bill_imports
BEGIN SELECT RAISE(ABORT,'HISTORICAL_SOURCE_IMMUTABLE'); END;
CREATE TRIGGER historical_payment_sources_update_guard BEFORE UPDATE ON historical_payment_sources
BEGIN SELECT RAISE(ABORT,'HISTORICAL_SOURCE_IMMUTABLE'); END;
CREATE TRIGGER historical_payment_sources_delete_guard BEFORE DELETE ON historical_payment_sources
BEGIN SELECT RAISE(ABORT,'HISTORICAL_SOURCE_IMMUTABLE'); END;
CREATE TRIGGER historical_payment_duplicate_guard BEFORE INSERT ON payment_transactions
WHEN NEW.reference LIKE 'Notion:%' AND (
 EXISTS(SELECT 1 FROM historical_payment_sources WHERE source_key=substr(NEW.reference,8))
 OR (EXISTS(SELECT 1 FROM historical_bill_imports WHERE bill_id=NEW.bill_id)
 AND EXISTS(SELECT 1 FROM payment_transactions WHERE reference=NEW.reference))
)
BEGIN SELECT RAISE(ABORT,'HISTORICAL_SOURCE_DUPLICATE'); END;
