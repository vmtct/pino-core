-- PAP-752 / PAP-742: physical Timekeeping check-in is canonical local truth.
-- The former 0096 trigger enforced a soft dependency on active teaching
-- Sessions, preventing otherwise authorized staff from recording arrival.
-- Effective teaching coverage remains a derived, manager-reconcilable fact.
-- Do not remove assignment eligibility, one-OPEN uniqueness, auth or policy.
DROP TRIGGER IF EXISTS workforce_teaching_timekeeping_requires_reconciled_sessions;
