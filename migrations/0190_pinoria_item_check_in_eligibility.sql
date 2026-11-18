-- PAP-2073 / PAP-2041: effective Item eligibility, default OFF; pending drafts stay in revision ledger.
ALTER TABLE pinoria_items ADD COLUMN check_in_item INTEGER NOT NULL DEFAULT 0
  CHECK(check_in_item IN (0,1) AND (item_type IN ('WEARABLE','ACCESSORY') OR check_in_item=0));
