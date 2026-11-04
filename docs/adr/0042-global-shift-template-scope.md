# ADR 0042 — GLOBAL and CENTER Shift Templates

Status: Accepted by Founder, 2026-11-03. Epic PAP-1064; task PAP-1235; HO PAP-1198.

Supersedes only the Center-only template scope in ADR 0027. Workforce remains the
sole canonical owner, with UUID identity in the existing template table. GLOBAL
has no Center and is reusable across authorized Centers. CENTER requires a real
Center. Scope and Center identity stay immutable after creation.

Founder selected collision policy B: GLOBAL codes cannot equal any CENTER code,
and CENTER codes cannot equal a GLOBAL code, including INACTIVE records. CENTER
codes remain unique within a Center; distinct Centers may share a code. Existing
trimmed case-sensitive semantics remain. Database constraints and INSERT/UPDATE
guards enforce both directions atomically; no override or precedence exists.

HO requires active Founder identity plus its existing GLOBAL action permission.
BO reads ACTIVE GLOBAL union ACTIVE local templates with existing Center ACL and
cannot mutate. Assignment, availability and exception selection use UUIDs, retain
Center authorization and reject ambiguous overlapping template windows.

Migration 0163 rebuilds only the existing parent table, preserving IDs and all
legacy columns. Child assignment/availability/leader facts are untouched. Foreign
keys remain enabled, deferred only inside the transaction; exact template-copy
and full FK assertions must succeed before the deferred counter resets. Existing
time-history, delete, creation provenance, CAS, replay and atomic audit protections
remain. No applied migration is edited. Rollback is transactional on migration
failure; after successful migration, do not downgrade to Center-only code while
GLOBAL records exist. Deployment, real-data rehearsal and release remain separate.

No assignment publish/visibility, Timekeeping, Payroll, global-week policy or
Production change is included.
