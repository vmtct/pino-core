-- Core-owned PLS projection for cross-program learning rewards.
-- This deliberately does NOT mint ENERGY_SEED or mutate Wish state.
CREATE TABLE pinoria_pls_wallets (
  student_profile_id TEXT PRIMARY KEY REFERENCES student_profiles(id) ON DELETE RESTRICT,
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE pinoria_pls_ledger (
  id TEXT PRIMARY KEY,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  delta INTEGER NOT NULL CHECK(delta > 0 AND delta <= 1000),
  reason TEXT NOT NULL CHECK(reason = 'TOPPI_PRACTICE'),
  source_system TEXT NOT NULL CHECK(source_system = 'TOPPI'),
  source_receipt_id TEXT NOT NULL,
  source_learner_ref TEXT NOT NULL,
  balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
  earned_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(source_system, source_receipt_id)
);

CREATE INDEX pinoria_pls_ledger_student_time_idx
  ON pinoria_pls_ledger(student_profile_id, earned_at DESC, id DESC);

CREATE TRIGGER pinoria_pls_wallets_no_delete
BEFORE DELETE ON pinoria_pls_wallets BEGIN
  SELECT RAISE(ABORT, 'pinoria pls wallet cannot be deleted');
END;

CREATE TRIGGER pinoria_pls_ledger_no_update
BEFORE UPDATE ON pinoria_pls_ledger BEGIN
  SELECT RAISE(ABORT, 'pinoria pls ledger is immutable');
END;

CREATE TRIGGER pinoria_pls_ledger_no_delete
BEFORE DELETE ON pinoria_pls_ledger BEGIN
  SELECT RAISE(ABORT, 'pinoria pls ledger is immutable');
END;