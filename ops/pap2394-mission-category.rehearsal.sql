-- PAP-2394 / PAP-2403 / HO-MISSION-CRUD; MIG-TBD local rehearsal only.
-- Existing rows remain unclassified until an authorized, explicit category edit.
ALTER TABLE learning_missions ADD COLUMN category TEXT
  CHECK (category IS NULL OR category IN ('Staff Training', 'PINO Afterschool', 'MyTime'));

-- Optional URL metadata only; full URL parsing remains in the application validator.
ALTER TABLE learning_missions ADD COLUMN supplemental_url TEXT
  CHECK (supplemental_url IS NULL OR (length(supplemental_url) BETWEEN 1 AND 2048
    AND trim(supplemental_url)=supplemental_url
    AND (lower(substr(supplemental_url,1,7))='http://' OR lower(substr(supplemental_url,1,8))='https://')));

CREATE INDEX idx_learning_missions_category_status_code
  ON learning_missions(category, status, code);

CREATE TRIGGER learning_missions_category_no_clear
BEFORE UPDATE OF category ON learning_missions
WHEN OLD.category IS NOT NULL AND NEW.category IS NULL
BEGIN
  SELECT RAISE(ABORT, 'MISSION_CATEGORY_CLEAR_NOT_ALLOWED');
END;
