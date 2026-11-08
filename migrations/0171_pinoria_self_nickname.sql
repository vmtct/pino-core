-- PAP-1662 registry MIG-0171; PAP-1660 BE; Epic PAP-1097 PNR-WARD.
-- Founder approved S0 PAP-1655 and authoritative i5 scoped prototype PAP-1659.
-- Predecessor: 0170_specialty_unlock_v2_catalog.sql
-- Predecessor blob SHA256 f8f7179229d2f4e3831d98ab3f4cfac506dfeccd50c148981a025a4e374bda9e
-- Only Self-owned nullable Nickname; never rename canonical Person or grant Item.
-- LF line endings for D1 portability.
PRAGMA foreign_keys = ON;
ALTER TABLE pinoria_selfs ADD COLUMN nickname TEXT
  CHECK (nickname IS NULL OR (length(trim(nickname)) BETWEEN 1 AND 40 AND nickname = trim(nickname)));
