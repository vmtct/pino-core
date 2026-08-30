PRAGMA foreign_keys = ON;

ALTER TABLE access_staff_pin_credentials
  ADD COLUMN credential_state TEXT NOT NULL DEFAULT 'ACTIVE'
  CHECK(credential_state IN ('ROTATION_REQUIRED','ACTIVE'));

ALTER TABLE access_staff_pin_credentials
  ADD COLUMN bootstrap_issued_at TEXT;

ALTER TABLE access_staff_pin_credentials
  ADD COLUMN activated_at TEXT;

CREATE INDEX idx_access_staff_pin_credentials_state
  ON access_staff_pin_credentials(credential_state, user_id);
