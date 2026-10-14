-- PAP-544: Specialty definitions/configuration remain editable after their parent Path is archived.
-- Path status is presentation/operator lifecycle for definition authoring, not definition-integrity physics.
-- Keep canonical FK/path-lineage constraints and every commercial/effect/right/history fence intact.
-- 0112 is intentionally reserved by the parallel PAP-546 effect-side candidate.

DROP TRIGGER IF EXISTS specialty_family_active_path_insert;
DROP TRIGGER IF EXISTS specialty_family_active_path_update;
DROP TRIGGER IF EXISTS specialty_module_active_path_insert;
DROP TRIGGER IF EXISTS specialty_module_active_path_update;
DROP TRIGGER IF EXISTS specialty_prerequisite_active_path_insert;
DROP TRIGGER IF EXISTS specialty_prerequisite_active_path_delete;
DROP TRIGGER IF EXISTS specialty_offer_active_path_insert;
DROP TRIGGER IF EXISTS specialty_offer_active_path_update;
DROP TRIGGER IF EXISTS specialty_reward_active_path_insert;
DROP TRIGGER IF EXISTS specialty_reward_active_path_update;
