-- Staff password-only cutover: preserve legacy PIN data inert for rollback.
PRAGMA foreign_keys = ON;

ALTER TABLE access_staff_password_credentials
  ADD COLUMN password_change_required INTEGER NOT NULL DEFAULT 0
  CHECK(password_change_required IN (0,1));

CREATE INDEX idx_access_staff_password_change_required
  ON access_staff_password_credentials(password_change_required,user_id);
