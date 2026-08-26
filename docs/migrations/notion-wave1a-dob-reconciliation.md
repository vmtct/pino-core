# Notion Wave 1A DOB reconciliation

Wave 1A deliberately migrated learners whose birth year was not trusted as canonical `student_profiles.birth_precision = 'UNKNOWN'` with all birth fields `NULL`.

This post-cutover workflow reconciles only verified birth **year** facts. It never reconstructs month/day and never writes back to Notion.

## Current backlog

The production cutover completed with 118 canonical Students:

- 97 `YEAR_ONLY`
- 21 `UNKNOWN`

The review CSV is an operator artifact and must not be committed to Git because it contains learner names and canonical identifiers.

Required columns:

```text
canonical_student_id
display_name
notion_legacy_id
current_birth_precision
current_version
reviewed_birth_year
reviewer_ref
reviewer_note
```

`reviewed_birth_year` stays blank until a reviewer has source evidence. `reviewer_ref` is required for every reviewed row.

## Plan generation

The operator is generate-only and defaults to zero production mutation:

```bash
npm run ops:notion-wave1a:dob-reconciliation -- \
  --review-file <review.csv> \
  --output-dir <plan-dir> \
  --effective-at 2026-08-26T10:30:00.000Z
```

Outputs:

- `dob-reconciliation-plan.json`
- `dob-reconciliation.sql`

The manifest locks the input checksum, plan checksum, effective timestamp, reviewed/pending counts, statement count, and deterministic request ID.

## Fail-closed rules

A reviewed row is eligible only when:

- canonical Student ID is UUIDv7;
- current precision is exactly `UNKNOWN`;
- current version is explicitly supplied;
- reviewed year is an integer from 1900 through 2100;
- reviewer provenance is non-empty.

Each generated update uses optimistic guards on Student ID, current precision, empty birth fields, and current version. The SQL also uses a temporary CHECK-guard so stale/conflicting state aborts the D1 file execution rather than silently skipping the row.

Successful rows become `YEAR_ONLY`, keep month/day `NULL`, increment `version`, and append an immutable `audit_events` row with action `identity.birth_year.reconciled`.

## Production gate

Do not execute a generated plan merely because it exists. Before production application:

1. verify the review artifact and plan checksums;
2. run the exact plan against a local D1 migrated through the current production schema;
3. verify expected Student and audit-event counts;
4. take a fresh production D1 Time Travel bookmark;
5. re-read the reviewed canonical Students and confirm they are still `UNKNOWN` at the recorded versions;
6. execute the exact generated SQL file once;
7. run SELECT-only post-apply reconciliation.

If any preflight or postcheck differs from the manifest, stop and fail closed.
