-- PAP-1468 / PAP-1470 / PAP-1362 PLT-BILL-HO — MIG-0167 (RESERVED; not deployed).
-- Narrow provenance for Issue of Founder-approved Draft transaction-price
-- snapshots. Legacy Sale, Specialty, Open Studio and payment semantics remain.
-- Must follow 0166_bill_draft_workspace.sql; protected independent L3 required.
PRAGMA foreign_keys = ON;

CREATE TABLE bill_issue_authorizations (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  draft_id TEXT NOT NULL UNIQUE REFERENCES bill_drafts(id) ON DELETE RESTRICT,
  bill_id TEXT NOT NULL UNIQUE REFERENCES bills(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  expected_draft_version INTEGER NOT NULL CHECK(expected_draft_version>=1),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_bill_issue_authorizations_center ON bill_issue_authorizations(center_id,created_at);

-- A persisted Issue intent is only mintable for the current exact Draft state,
-- by an active actor, to a new empty Bill with the same payer/Center/terms.
-- The authenticated BO Center permission remains a mandatory service gate.
CREATE TRIGGER bill_issue_authorization_insert_guard BEFORE INSERT ON bill_issue_authorizations
BEGIN
 SELECT RAISE(ABORT,'BILL_ISSUE_AUTHORITY_INVALID')
  WHERE NOT EXISTS (
    SELECT 1 FROM bill_drafts d
    JOIN bills b ON b.id=NEW.bill_id
    JOIN centers c ON c.id=d.center_id AND c.status='active'
    JOIN parent_users pu ON pu.id=d.payer_parent_user_id AND pu.status='ACTIVE'
    JOIN access_users u ON u.id=NEW.actor_user_id AND u.status='active'
    WHERE d.id=NEW.draft_id
      AND d.center_id=NEW.center_id
      AND d.status='DRAFT'
      AND d.version=NEW.expected_draft_version
      AND b.payer_parent_user_id=d.payer_parent_user_id
      AND b.currency=d.currency AND b.currency='VND'
      AND b.bill_discount_minor=d.bill_discount_minor
      AND b.due_on IS d.due_on
      AND b.campaign_reference IS NULL
      AND b.voided_at IS NULL AND b.version=1
      AND b.created_at=NEW.created_at
      AND NOT EXISTS(SELECT 1 FROM bill_items bi WHERE bi.bill_id=b.id)
      AND NOT EXISTS(SELECT 1 FROM specialty_bill_items si WHERE si.bill_id=b.id)
      AND NOT EXISTS(SELECT 1 FROM open_studio_walkin_bill_items wi WHERE wi.bill_id=b.id)
      AND NOT EXISTS(SELECT 1 FROM payment_transactions t WHERE t.bill_id=b.id)
      AND EXISTS(SELECT 1 FROM bill_draft_items di WHERE di.bill_draft_id=d.id)
  );
END;
CREATE TRIGGER bill_issue_authorization_update_guard BEFORE UPDATE ON bill_issue_authorizations
BEGIN SELECT RAISE(ABORT,'BILL_ISSUE_AUTHORITY_IMMUTABLE'); END;
CREATE TRIGGER bill_issue_authorization_delete_guard BEFORE DELETE ON bill_issue_authorizations
BEGIN SELECT RAISE(ABORT,'BILL_ISSUE_AUTHORITY_IMMUTABLE'); END;

-- Every path that makes a Draft ISSUED must provide exact immutable provenance,
-- even when all Draft prices happen to equal the current ProductPlan list price.
CREATE TRIGGER bill_draft_issue_authorization_guard BEFORE UPDATE OF status ON bill_drafts
WHEN OLD.status='DRAFT' AND NEW.status='ISSUED'
BEGIN
 SELECT RAISE(ABORT,'BILL_ISSUE_AUTHORITY_MISSING')
  WHERE NOT EXISTS (
    SELECT 1 FROM bill_issue_authorizations a
    WHERE a.draft_id=OLD.id AND a.bill_id=NEW.issued_bill_id
      AND a.center_id=OLD.center_id
      AND a.actor_user_id=NEW.issued_by_user_id
      AND a.expected_draft_version=OLD.version
      AND a.created_at=NEW.issued_at
  );
END;

-- Any Bill that has a Draft Issue intent can receive only exactly matching
-- Draft lines, including the original price, discount and description.
CREATE TRIGGER bill_issue_item_exact_guard BEFORE INSERT ON bill_items
WHEN EXISTS (SELECT 1 FROM bill_issue_authorizations a WHERE a.bill_id=NEW.bill_id)
BEGIN
 SELECT RAISE(ABORT,'BILL_ISSUE_ITEM_SNAPSHOT_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM bill_issue_authorizations a
    JOIN bill_drafts d ON d.id=a.draft_id
    JOIN bill_draft_items di ON di.bill_draft_id=d.id
    WHERE a.bill_id=NEW.bill_id AND d.status='DRAFT'
      AND d.version=a.expected_draft_version AND d.center_id=a.center_id
      AND di.subscription_id=NEW.subscription_id
      AND di.student_profile_id=NEW.student_profile_id
      AND di.product_plan_id=NEW.product_plan_id
      AND di.quantity=NEW.quantity AND NEW.quantity=1
      AND di.unit_price_minor=NEW.unit_price_minor
      AND di.discount_amount_minor=NEW.discount_amount_minor
      AND di.description_snapshot=NEW.description_snapshot
  );
END;

-- Preserve the issued financial snapshot; legacy Bills without an Issue
-- authorization retain their prior historical behavior.
CREATE TRIGGER bill_issue_items_finalized_guard BEFORE INSERT ON bill_items
WHEN EXISTS(
 SELECT 1 FROM bill_issue_authorizations a
 JOIN bill_drafts d ON d.id=a.draft_id AND d.status='ISSUED'
 WHERE a.bill_id=NEW.bill_id
)
BEGIN SELECT RAISE(ABORT,'BILL_ISSUE_ITEMS_ALREADY_FINALIZED'); END;

-- Rebind only the pricing branch of the existing 0091 authority trigger.
-- The original Plan, payer, Student, Subscription, Path and Guardian checks
-- are retained byte-for-byte in logical effect for every legacy Sale.
DROP TRIGGER bill_item_sale_authority_guard;
CREATE TRIGGER bill_item_sale_authority_guard BEFORE INSERT ON bill_items
BEGIN
  SELECT RAISE(ABORT,'BILLING_SALE_PLAN_STALE')
    WHERE NOT EXISTS (
      SELECT 1
      FROM product_plans p
      JOIN bills b ON b.id=NEW.bill_id
      WHERE p.id=NEW.product_plan_id
        AND p.enabled=1
        AND p.currency=b.currency
        AND (
          p.list_price_minor=NEW.unit_price_minor
          OR EXISTS (
            SELECT 1 FROM bill_issue_authorizations a
            JOIN bill_drafts d ON d.id=a.draft_id
            JOIN bill_draft_items di ON di.bill_draft_id=d.id
            JOIN student_center_affiliations sca
              ON sca.student_profile_id=di.student_profile_id
             AND sca.center_id=d.center_id
            WHERE a.bill_id=NEW.bill_id
              AND a.center_id=d.center_id
              AND d.status='DRAFT'
              AND d.version=a.expected_draft_version
              AND di.subscription_id=NEW.subscription_id
              AND di.student_profile_id=NEW.student_profile_id
              AND di.product_plan_id=NEW.product_plan_id
              AND di.quantity=NEW.quantity AND NEW.quantity=1
              AND di.unit_price_minor=NEW.unit_price_minor
              AND di.discount_amount_minor=NEW.discount_amount_minor
              AND di.description_snapshot=NEW.description_snapshot
          )
        )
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
