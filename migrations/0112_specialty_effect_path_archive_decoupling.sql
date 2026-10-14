-- PAP-546: current Path presentation lifecycle must not rewrite already-earned Specialty effect authority.
-- Preserve purchase/right-issuance and definition fences; remove only broad parent-status proxies from
-- existing allocation settlement, completion, and configured reward-fulfillment FACT mutations. Local 0100
-- lineage, balance, uniqueness, immutability, idempotency and optimistic-update physics remain strict.

DROP TRIGGER specialty_claim_active_path_insert;
DROP TRIGGER specialty_completion_active_path_insert;
DROP TRIGGER specialty_physical_reward_active_path_insert;
DROP TRIGGER specialty_physical_reward_active_path_update;
DROP TRIGGER pinoria_student_relic_active_path_insert;
