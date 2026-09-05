-- Greenfield staff registration stores only password verifier material while PENDING.
-- Existing rows remain readable; approval requires verifier material and therefore fails closed for legacy PENDING rows.
PRAGMA foreign_keys = ON;

ALTER TABLE workforce_staff_registration_requests
  ADD COLUMN password_hash TEXT CHECK (password_hash IS NULL OR length(password_hash)>=43);
ALTER TABLE workforce_staff_registration_requests
  ADD COLUMN password_salt TEXT CHECK (password_salt IS NULL OR length(password_salt)>=22);
ALTER TABLE workforce_staff_registration_requests
  ADD COLUMN password_kdf TEXT CHECK (password_kdf IS NULL OR password_kdf='PBKDF2_SHA256');
ALTER TABLE workforce_staff_registration_requests
  ADD COLUMN password_iterations INTEGER CHECK (password_iterations IS NULL OR password_iterations>=100000);
ALTER TABLE workforce_staff_registration_requests
  ADD COLUMN password_pepper_version INTEGER CHECK (password_pepper_version IS NULL OR password_pepper_version=1);
