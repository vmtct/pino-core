-- Explicit BO-controlled Staff availability registration eligibility per Center + TermWeek.
PRAGMA foreign_keys = ON;

ALTER TABLE workforce_week_controls
ADD COLUMN availability_registration_open INTEGER NOT NULL DEFAULT 0
CHECK (availability_registration_open IN (0,1));

CREATE INDEX idx_workforce_week_controls_availability_registration
ON workforce_week_controls(center_id, availability_registration_open, term_week_id);
