-- PAP-3072. No conversion of cadence-based contracts or implicit prices.
CREATE TABLE subscription_v2_offers (
  sessions INTEGER NOT NULL CHECK (sessions IN (24,36,48,60,72,96)),
  validity_months INTEGER NOT NULL CHECK (validity_months IN (3,6,9,12)),
  revision INTEGER NOT NULL CHECK (typeof(revision)='integer' AND revision>0),
  price_vnd INTEGER NOT NULL CHECK (typeof(price_vnd)='integer' AND price_vnd BETWEEN 1 AND 9007199254740991),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  actor_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY(sessions,validity_months,revision)
);
CREATE TRIGGER subscription_v2_offers_no_update BEFORE UPDATE ON subscription_v2_offers
BEGIN SELECT RAISE(ABORT,'OFFER_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER subscription_v2_offers_no_delete BEFORE DELETE ON subscription_v2_offers
BEGIN SELECT RAISE(ABORT,'OFFER_HISTORY_IMMUTABLE'); END;
