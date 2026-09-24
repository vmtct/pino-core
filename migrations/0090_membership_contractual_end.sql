PRAGMA foreign_keys = ON;

ALTER TABLE subscriptions ADD COLUMN contractual_ends_on TEXT
  CHECK (contractual_ends_on IS NULL OR (contractual_ends_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(contractual_ends_on)=contractual_ends_on));

CREATE TRIGGER membership_contractual_end_insert_guard BEFORE INSERT ON subscriptions
WHEN NEW.contractual_ends_on IS NOT NULL AND NEW.service_starts_on IS NOT NULL AND NEW.contractual_ends_on < NEW.service_starts_on
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_CONTRACT_END_INVALID'); END;

CREATE TRIGGER membership_contractual_end_update_guard BEFORE UPDATE OF service_starts_on,contractual_ends_on ON subscriptions
WHEN NEW.contractual_ends_on IS NOT NULL AND NEW.service_starts_on IS NOT NULL AND NEW.contractual_ends_on < NEW.service_starts_on
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_CONTRACT_END_INVALID'); END;
