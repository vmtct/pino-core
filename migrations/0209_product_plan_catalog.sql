-- PAP-2396 / PAP-2364 Product Plans: editable current terms, preserve original seed identity and all dependent facts.
ALTER TABLE product_plans RENAME COLUMN cadence TO seed_cadence;
ALTER TABLE product_plans RENAME COLUMN term_weeks TO seed_term_weeks;
ALTER TABLE product_plans ADD COLUMN cadence INTEGER NOT NULL DEFAULT 1 CHECK (typeof(cadence)='integer' AND cadence BETWEEN 1 AND 6);
ALTER TABLE product_plans ADD COLUMN term_weeks INTEGER NOT NULL DEFAULT 12 CHECK (typeof(term_weeks)='integer' AND term_weeks IN (12,24,48));
UPDATE product_plans SET cadence=seed_cadence,term_weeks=seed_term_weeks;
ALTER TABLE product_plans ADD COLUMN display_name TEXT CHECK(display_name IS NULL OR (display_name=trim(display_name) AND length(display_name) BETWEEN 1 AND 120));
ALTER TABLE product_plans ADD COLUMN created_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
ALTER TABLE product_plans ADD COLUMN updated_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
CREATE TRIGGER product_plan_stable_identity_guard BEFORE UPDATE OF id,currency ON product_plans WHEN NEW.id IS NOT OLD.id OR NEW.currency IS NOT OLD.currency BEGIN SELECT RAISE(ABORT,'BILLING_PRODUCT_PLAN_IDENTITY_IMMUTABLE'); END;
CREATE INDEX idx_subscriptions_product_plan_relation ON subscriptions(product_plan_id,id);
