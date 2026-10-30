-- PAP-1018: retire the narrower learner-only loadout update guard.
-- 0101 introduced pinoria_self support and a universal update_subject_guard,
-- but re-created the old learner-only guard, blocking all pinoria_self updates.
-- Some deployed databases have already had the legacy guard removed;
-- IF EXISTS keeps this migration safe for both observed states.
-- Intentionally preserve update_subject_guard and update_identity_guard.
DROP TRIGGER IF EXISTS pinoria_character_loadout_update_learner_guard;
