-- PAP-730: private Staff compensation; independent of shifts and payroll.
-- VND has zero fractional minor units: amount_minor is an integer count of VND.
CREATE TABLE workforce_staff_compensation_history (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  effective_from TEXT NOT NULL CHECK (effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  amount_minor INTEGER NOT NULL CHECK (amount_minor>0 AND amount_minor<=1000000000000),
  currency TEXT NOT NULL DEFAULT 'VND' CHECK (currency='VND'),
  note TEXT CHECK (note IS NULL OR length(note)<=500),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>=1),
  last_mutation_id TEXT NOT NULL CHECK (length(last_mutation_id)=36 AND lower(last_mutation_id)=last_mutation_id AND substr(last_mutation_id,15,1)='7'),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL,
  UNIQUE(staff_member_id,effective_from)
);
CREATE INDEX idx_workforce_compensation_staff_effective
  ON workforce_staff_compensation_history(staff_member_id,effective_from DESC);
CREATE TRIGGER workforce_compensation_identity_immutable
BEFORE UPDATE ON workforce_staff_compensation_history
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_COMPENSATION_IMMUTABLE_IDENTITY')
  WHERE NEW.id<>OLD.id OR NEW.staff_member_id<>OLD.staff_member_id
    OR NEW.effective_from<>OLD.effective_from OR NEW.currency<>OLD.currency
    OR NEW.created_by_user_id<>OLD.created_by_user_id OR NEW.created_at<>OLD.created_at;
END;
