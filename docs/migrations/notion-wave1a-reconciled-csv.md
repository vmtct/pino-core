# Notion Wave 1A reconciled canonical CSV

Wave 1A uses a strict three-layer migration boundary:

```text
raw Notion export
  -> Notion source adapter
  -> reconciled canonical CSV staging
  -> target ID resolution / import plan
  -> D1
```

The D1 importer must not understand Notion relation URLs, formula fields, Path labels, or Product Plan names. Those source semantics terminate at the reconciliation layer.

## Canonical staging tables

The reconciler emits D1-shaped staging rows for:

- `parent_users`
- `parent_contact_identifiers`
- `student_profiles`
- `guardian_relationships`
- `subscriptions`
- `service_unit_movements`
- `legacy_id_mappings_plan`

It also emits audit/evidence tables:

- `path_crosswalk`
- `product_plan_crosswalk`
- `bills_evidence`
- `migration_blockers`
- `reconciliation_summary`

Raw source CSV and generated staging CSV remain migration artifacts outside Git history because they contain customer data. The repository owns only deterministic reconciliation logic and tests.

## Status semantics

`migration_status=READY` means all **source-side canonical facts** required by that staging row are reconciled. It does not mean the row may be inserted independently: generated canonical IDs and dependency IDs are resolved during target planning/import.

Other statuses:

- `BLOCKED`: required canonical fact is absent or ambiguous.
- `DEFER`: intentionally outside this cutover, usually historical/acquisition-only data.
- `EVIDENCE_ONLY`: retained for audit but not owned by the current Core domain.
- `TARGET_PENDING`: source meaning is resolved, but an existing target canonical ID must still be read/reused.

The importer must fail closed if a required ID is still blank.

## Path rule

Notion Path Program rows are legacy catalog variants, not canonical Paths. Each classified source row maps only to one of these existing target codes:

| Notion umbrella Path | Canonical code |
| --- | --- |
| Little Piner | `little-piner` |
| Architect | `artchitect` |
| PianoHouse | `pianohouse` |

A source Path row never creates `path_programs`. The corresponding canonical Path must already exist in D1 and its UUID must be supplied from a target read. Missing classification is `PATH_ROOT_REQUIRED`; missing target UUID is `TARGET_PATH_ID_UNVERIFIED`.

## Product Plan rule

Notion Product Plan is legacy commercial template/source evidence. It is not a canonical D1 entity.

Reconciliation may retain:

- source display name
- length in weeks
- sessions per week
- price
- nominal package units = `lengthWeeks * sessionPerWeek` when both source facts exist

`nominal_package_units` is explicitly **not** cutover balance authority.

`Subscription.weekly_session_commitment` may be resolved from related Product Plan facts only when all related plans have one consistent non-null `sessionPerWeek` value.

## Student DOB rule

`student_profiles` requires at least birth year + month. The current canonical schema supports `YEAR_MONTH` and `FULL_DATE`, but the Notion export does not distinguish a real January 1 birthday from a year-only placeholder.

For this migration, every exported DOB contributes only its trusted year and is staged as `YEAR_ONLY`; month/day are discarded. A missing DOB is staged as canonical `UNKNOWN` with null year/month/day and emits the non-blocking `STUDENT_BIRTH_YEAR_RECONCILIATION_REQUIRED` warning for a later manual workflow. No age/date arithmetic may fabricate any birth fact.

## Guardian rule

A Student↔Parent source relation is sufficient evidence for a `PARENT` guardian relationship, but not for primary-guardian authority. Reconciled rows always use `is_primary_guardian=0` unless a separate explicit source of authority is introduced.

## Subscription and Service Unit rule

Current subscriptions stage as `DRAFT`. They may become source-ready only when all of the following resolve:

- exactly one source Student and a source-ready canonical StudentProfile
- one explicit canonical Path root and verified target Path UUID
- positive `weekly_session_commitment`
- explicit positive cutover remaining Service Units

The following are never used to fabricate cutover units:

- Notion `Remaining`
- Start/End Date arithmetic
- schedule labels
- Product Plan nominal package units
- reconstructed historical attendance/consumption

One staged `PURCHASED` movement represents the explicit remaining balance at cutover. Historical `CONSUME` movements are not reconstructed in Wave 1A.

## Deferred domains

This Wave 1A reconciliation does not import:

- Running Classes
- Locations
- Studios
- Enrollments
- HouseMembership
- accounting/payment/refund ownership

Bills remain evidence only.

## Source scope and idempotency

The source scope remains:

```text
pino-crm-wave1a-2026-08-25
```

Changing extraction from live Notion reads to CSV does not create a new logical source scope. `legacy_id_mappings` continues to use the same source identity so retries remain idempotent.

## Production safety

Target UUIDs must be read from D1 before import and never guessed. If the target read cannot be performed, staging remains target-pending/blocked. Reconciliation itself performs no D1 write and no Notion write.

Merging or releasing Core code does not authorize Wave 1A production D1 writes. Any import/cutover mutation remains a separate Founder-approved operator with its own preflight, reconciliation evidence, exact source scope, and fail-closed behavior.
