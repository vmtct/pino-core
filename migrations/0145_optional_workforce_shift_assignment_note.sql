-- PAP-1111: optional Shift Assignment note, independent of required cancellation reasons.
-- Historical rows read as NULL. Empty input normalizes to NULL at the operational API boundary.
ALTER TABLE workforce_shift_assignments ADD COLUMN note TEXT
  CHECK (note IS NULL OR length(note) <= 500);
