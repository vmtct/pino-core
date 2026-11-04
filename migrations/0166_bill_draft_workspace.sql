-- PAP-1424 / PAP-1425 / PLT-BILL-HO — Core D1 0166 (RESERVED; not deployed).
-- Additive BO Bill Draft workspace. Existing issued bills, bill_items, specialty
-- and Open Studio receipts, guards, and historical payment semantics are unchanged.
-- Draft != Bill. The service must atomically issue the immutable Bill and mark
-- the Draft ISSUED with exact item matching; never treat this table as receivable.
PRAGMA foreign_keys = ON;

CREATE TABLE bill_drafts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  payer_parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  currency TEXT NOT NULL DEFAULT 'VND' CHECK(currency='VND'),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','ISSUED')),
  bill_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(bill_discount_minor>=0),
  due_on TEXT,
  note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=2000),
  issued_bill_id TEXT UNIQUE REFERENCES bills(id) ON DELETE RESTRICT,
  issued_at TEXT,
  issued_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK(length(idempotency_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  CHECK (
    (status='DRAFT' AND issued_bill_id IS NULL AND issued_at IS NULL AND issued_by_user_id IS NULL)
    OR (status='ISSUED' AND issued_bill_id IS NOT NULL AND issued_at IS NOT NULL AND issued_by_user_id IS NOT NULL)
  )
);
CREATE INDEX idx_bill_drafts_center_status ON bill_drafts(center_id,status,updated_at,id);
CREATE INDEX idx_bill_drafts_payer_status ON bill_drafts(payer_parent_user_id,status,created_at,id);

CREATE TABLE bill_draft_items (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  bill_draft_id TEXT NOT NULL REFERENCES bill_drafts(id) ON DELETE RESTRICT,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  product_plan_id TEXT NOT NULL REFERENCES product_plans(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity=1),
  unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor>=0),
  discount_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(discount_amount_minor>=0 AND discount_amount_minor<=unit_price_minor),
  description_snapshot TEXT NOT NULL CHECK(length(trim(description_snapshot)) BETWEEN 1 AND 200),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(bill_draft_id,subscription_id)
);
CREATE INDEX idx_bill_draft_items_draft ON bill_draft_items(bill_draft_id,id);
CREATE INDEX idx_bill_draft_items_subscription ON bill_draft_items(subscription_id,bill_draft_id);

CREATE TRIGGER bill_draft_insert_guard BEFORE INSERT ON bill_drafts
WHEN NEW.status<>'DRAFT'
BEGIN
 SELECT RAISE(ABORT,'BILL_DRAFT_MUST_START_DRAFT');
END;
CREATE TRIGGER bill_draft_no_delete BEFORE DELETE ON bill_drafts
BEGIN SELECT RAISE(ABORT,'BILL_DRAFT_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER bill_draft_update_guard BEFORE UPDATE ON bill_drafts
WHEN OLD.status<>'DRAFT'
  OR NEW.id IS NOT OLD.id
  OR NEW.center_id IS NOT OLD.center_id
  OR NEW.payer_parent_user_id IS NOT OLD.payer_parent_user_id
  OR NEW.currency IS NOT OLD.currency
  OR NEW.created_by_user_id IS NOT OLD.created_by_user_id
  OR NEW.idempotency_key_hash IS NOT OLD.idempotency_key_hash
  OR NEW.request_fingerprint IS NOT OLD.request_fingerprint
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.version<>OLD.version+1
  OR NEW.updated_at<OLD.updated_at
BEGIN SELECT RAISE(ABORT,'BILL_DRAFT_INVALID_UPDATE'); END;

-- The *only* authorized bridge from a mutable draft to an immutable issued
-- Bill requires an already-created matching bill/items. The application must
-- commit those inserts and this final state update atomically in one batch.
CREATE TRIGGER bill_draft_issue_guard BEFORE UPDATE OF status ON bill_drafts
WHEN OLD.status='DRAFT' AND NEW.status='ISSUED'
BEGIN
 SELECT RAISE(ABORT,'BILL_DRAFT_ISSUE_WRONG_BILL')
  WHERE NOT EXISTS(
   SELECT 1 FROM bills b
   WHERE b.id=NEW.issued_bill_id
    AND b.payer_parent_user_id=NEW.payer_parent_user_id
    AND b.currency=NEW.currency
    AND b.bill_discount_minor=NEW.bill_discount_minor
    AND b.due_on IS NEW.due_on
    AND b.voided_at IS NULL
  );
 SELECT RAISE(ABORT,'BILL_DRAFT_ISSUE_EMPTY')
  WHERE NOT EXISTS(SELECT 1 FROM bill_draft_items WHERE bill_draft_id=OLD.id);
 SELECT RAISE(ABORT,'BILL_DRAFT_ISSUE_CENTER_MISMATCH')
  WHERE EXISTS(
    SELECT 1 FROM bill_draft_items di
    WHERE di.bill_draft_id=OLD.id
      AND NOT EXISTS(
        SELECT 1 FROM student_center_affiliations sca
        WHERE sca.student_profile_id=di.student_profile_id AND sca.center_id=OLD.center_id
      )
  );
 SELECT RAISE(ABORT,'BILL_DRAFT_ISSUE_GUARDIAN_MISMATCH')
  WHERE EXISTS(
    SELECT 1 FROM bill_draft_items di
    WHERE di.bill_draft_id=OLD.id
      AND NOT EXISTS(
        SELECT 1 FROM guardian_relationships g
        WHERE g.parent_user_id=OLD.payer_parent_user_id
          AND g.student_id=di.student_profile_id
          AND g.status='ACTIVE'
          AND g.effective_from<=NEW.issued_at
          AND (g.effective_until_exclusive IS NULL OR NEW.issued_at<g.effective_until_exclusive)
      )
  );
 SELECT RAISE(ABORT,'BILL_DRAFT_ISSUE_TOTAL_INVALID')
  WHERE NEW.bill_discount_minor >= (
   SELECT COALESCE(SUM(quantity*unit_price_minor-discount_amount_minor),0)
   FROM bill_draft_items WHERE bill_draft_id=OLD.id
  );
 SELECT RAISE(ABORT,'BILL_DRAFT_ISSUE_ITEMS_MISMATCH')
  WHERE (SELECT COUNT(*) FROM bill_items WHERE bill_id=NEW.issued_bill_id)
   <> (SELECT COUNT(*) FROM bill_draft_items WHERE bill_draft_id=OLD.id)
   OR EXISTS(
    SELECT 1 FROM bill_draft_items di
    WHERE di.bill_draft_id=OLD.id
     AND NOT EXISTS(
       SELECT 1 FROM bill_items bi
       WHERE bi.bill_id=NEW.issued_bill_id
        AND bi.subscription_id=di.subscription_id
        AND bi.student_profile_id=di.student_profile_id
        AND bi.product_plan_id=di.product_plan_id
        AND bi.quantity=di.quantity
        AND bi.unit_price_minor=di.unit_price_minor
        AND bi.discount_amount_minor=di.discount_amount_minor
        AND bi.description_snapshot=di.description_snapshot
     )
   );
END;

CREATE TRIGGER bill_draft_item_insert_guard BEFORE INSERT ON bill_draft_items
BEGIN
 SELECT RAISE(ABORT,'BILL_DRAFT_ITEM_NOT_EDITABLE')
  WHERE NOT EXISTS(SELECT 1 FROM bill_drafts d WHERE d.id=NEW.bill_draft_id AND d.status='DRAFT');
 SELECT RAISE(ABORT,'BILL_DRAFT_ITEM_SUBSCRIPTION_MISMATCH')
  WHERE NOT EXISTS(
    SELECT 1 FROM subscriptions s
    WHERE s.id=NEW.subscription_id
      AND s.student_profile_id=NEW.student_profile_id
      AND s.product_plan_id=NEW.product_plan_id
  );
 SELECT RAISE(ABORT,'BILL_DRAFT_ITEM_ALREADY_BILLED')
  WHERE EXISTS(SELECT 1 FROM bill_items bi WHERE bi.subscription_id=NEW.subscription_id);
 SELECT RAISE(ABORT,'BILL_DRAFT_ITEM_GUARDIAN_MISMATCH')
  WHERE NOT EXISTS(
    SELECT 1 FROM bill_drafts d
    JOIN guardian_relationships g
      ON g.parent_user_id=d.payer_parent_user_id AND g.student_id=NEW.student_profile_id
    WHERE d.id=NEW.bill_draft_id
      AND g.status='ACTIVE'
      AND g.effective_from<=NEW.created_at
      AND (g.effective_until_exclusive IS NULL OR NEW.created_at<g.effective_until_exclusive)
  );
 SELECT RAISE(ABORT,'BILL_DRAFT_ITEM_CENTER_MISMATCH')
  WHERE NOT EXISTS(
    SELECT 1 FROM bill_drafts d
    JOIN student_center_affiliations sca ON sca.student_profile_id=NEW.student_profile_id
    WHERE d.id=NEW.bill_draft_id AND sca.center_id=d.center_id
  );
END;
CREATE TRIGGER bill_draft_item_update_guard BEFORE UPDATE ON bill_draft_items
WHEN (SELECT status FROM bill_drafts WHERE id=OLD.bill_draft_id)<>'DRAFT'
  OR NEW.id IS NOT OLD.id
  OR NEW.bill_draft_id IS NOT OLD.bill_draft_id
  OR NEW.subscription_id IS NOT OLD.subscription_id
  OR NEW.student_profile_id IS NOT OLD.student_profile_id
  OR NEW.product_plan_id IS NOT OLD.product_plan_id
  OR NEW.quantity IS NOT OLD.quantity
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.updated_at<OLD.updated_at
BEGIN SELECT RAISE(ABORT,'BILL_DRAFT_ITEM_NOT_EDITABLE'); END;
CREATE TRIGGER bill_draft_item_delete_guard BEFORE DELETE ON bill_draft_items
WHEN (SELECT status FROM bill_drafts WHERE id=OLD.bill_draft_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'BILL_DRAFT_ITEM_NOT_EDITABLE'); END;

-- Financial authority and Center-bound Subscription association are rechecked
-- by the future Core Draft service during atomic Issue; D1 Item sale authority
-- remains unchanged until that contract has explicit tests and admission.
