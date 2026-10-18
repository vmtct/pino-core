-- PAP-624: defer new BO sale activation; preserve Little Piner Art/Piano Path IDs.
-- LF-only D1 migration. No path remapping.
PRAGMA foreign_keys = ON;
ALTER TABLE subscriptions ADD COLUMN activation_requires_placement INTEGER NOT NULL DEFAULT 0 CHECK (activation_requires_placement IN (0,1));
DROP TRIGGER subscription_product_plan_pair_insert_guard;
CREATE TRIGGER subscription_product_plan_pair_insert_guard BEFORE INSERT ON subscriptions
WHEN (NEW.product_plan_id IS NULL) <> (NEW.term_weeks IS NULL)
  OR (NEW.product_plan_id IS NOT NULL AND NEW.contractual_starts_on IS NULL)
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_PLAN_SNAPSHOT_INVALID'); END;
DROP TRIGGER subscription_product_plan_pair_update_guard;
CREATE TRIGGER subscription_product_plan_pair_update_guard BEFORE UPDATE OF product_plan_id,term_weeks,contractual_starts_on,contractual_ends_on ON subscriptions
WHEN (NEW.product_plan_id IS NULL) <> (NEW.term_weeks IS NULL)
  OR (NEW.product_plan_id IS NOT NULL AND NEW.contractual_starts_on IS NULL)
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_PLAN_SNAPSHOT_INVALID'); END;
DROP TRIGGER subscription_product_plan_contract_insert_guard;
CREATE TRIGGER subscription_product_plan_contract_insert_guard BEFORE INSERT ON subscriptions
WHEN NEW.product_plan_id IS NOT NULL AND NEW.contractual_ends_on IS NOT NULL
  AND NEW.contractual_ends_on<NEW.contractual_starts_on
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_CONTRACT_TERM_INVALID'); END;
DROP TRIGGER subscription_product_plan_contract_update_guard;
CREATE TRIGGER subscription_product_plan_contract_update_guard BEFORE UPDATE OF product_plan_id,term_weeks,contractual_starts_on,contractual_ends_on ON subscriptions
WHEN NEW.product_plan_id IS NOT NULL AND NEW.contractual_ends_on IS NOT NULL
  AND NEW.contractual_ends_on<NEW.contractual_starts_on
BEGIN SELECT RAISE(ABORT,'BILLING_SUBSCRIPTION_CONTRACT_TERM_INVALID'); END;
CREATE TRIGGER subscription_deferred_activation_guard BEFORE UPDATE OF lifecycle ON subscriptions
WHEN OLD.lifecycle='DRAFT' AND NEW.lifecycle='ACTIVE' AND NEW.activation_requires_placement=1
 AND (SELECT count(*) FROM enrollments e JOIN running_classes rc ON rc.id=e.running_class_id
   WHERE e.subscription_id=NEW.id AND rc.path_program_id=NEW.path_program_id
     AND e.effective_from_local_date<=COALESCE(NEW.service_starts_on,NEW.contractual_starts_on)
     AND (e.effective_until_exclusive_local_date IS NULL OR COALESCE(NEW.service_starts_on,NEW.contractual_starts_on)<e.effective_until_exclusive_local_date))
     <>NEW.weekly_session_commitment
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_COMMITMENT_EXCEEDED'); END;
