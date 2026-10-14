-- PAP-543: Pancake operator configuration remains a reversible PRIMITIVE.
-- Relax only presentation completeness; provider identity/conversation FACTS stay strict.
-- Avoid rebuilding acquisition_pancake_channels because conversations reference it.

ALTER TABLE acquisition_pancake_channels
  ADD COLUMN display_name_v0111 TEXT NOT NULL DEFAULT ''
  CHECK (length(trim(display_name_v0111)) <= 120);

UPDATE acquisition_pancake_channels
SET display_name_v0111 = display_name;

ALTER TABLE acquisition_pancake_channels DROP COLUMN display_name;
ALTER TABLE acquisition_pancake_channels RENAME COLUMN display_name_v0111 TO display_name;