---
title: Operating Cycle Foundation
document_type: FEATURE_SPEC
feature_id: operating-cycle-foundation
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved canonical Term and TermWeek decision
surfaces: pino-core
related_adrs: docs/adr/0026-operating-cycle-term-week-foundation.md
code_modules: src/modules/operating-cycle
---

# Operating Cycle Foundation

## Intent

Provide neutral shared temporal context for PINO operations and learning. A PINO Term contains named weeks whose identity and rhythm have domain meaning; a `TermWeek` is not an ISO or Monday-start calendar bucket.

## Behavior

- Internal/admin callers can create and read Terms for a canonical Center.
- Internal/admin callers can create and list TermWeeks in ordinal order.
- A caller can resolve a date to exactly one TermWeek within an explicit Term and Center context.
- `rhythm_key` records a descriptive contextual key only.

V1 has no public HTTP transport, TOS/BO UI, update, delete, import, or production seed/deployment.

## Domain Rules

- `Term.id` and `TermWeek.id` are canonical Core UUIDv7 identities. Codes and display names are not identity or authorization proof.
- Each Term belongs to one canonical Center.
- A TermWeek belongs to one Term, has a positive ordinal, and has code/ordinal uniqueness within that Term.
- Date ranges are inclusive and valid (`end_date >= start_date`). A TermWeek must lie within its parent Term.
- TermWeeks in one Term never overlap. Adjacent ranges are allowed.
- The current 12-week cadence is product policy, not a database cap; ordinal has no upper bound in this foundation.
- `rhythm_key` is an extensible uppercase key (`OPENING`, `BUILD`, `CHECKPOINT`, `MIDPOINT`, `SHOWCASE_PREP`, `SHOWCASE`, `CLOSING` are examples), not a fixed database enum or rules DSL.
- No Notion/legacy mapping or data import exists for these greenfield identities.
- Future Workforce availability uses `term_week_id`. Future daily assignments retain explicit `work_date` even when related to a TermWeek; exact optionality and consistency rules remain for the later approved Workforce slice.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

`src/modules/operating-cycle` is the neutral Core owner. `Term` and `TermWeek` own opaque UUIDv7 IDs. Center is referenced through its typed application/domain contract; consumers use Operating Cycle contracts rather than its persistence adapter. Codes, labels, dates, and rhythm keys are attributes, not identity.

### F2. Access Control, Actor Context, and Trust Zone

V1 exposes Core-internal/admin application contracts only, with no HTTP or Team surface. It registers no permission because there is no transport enforcement point. Any BO management transport requires a separately approved permission, scope, server authorization, and audit contract. There is no `team.tos.access`, footer, or navigation change.

### F3. Lifecycle and Time

No lifecycle `status` is introduced because draft/active/closed transitions, actors, and correction semantics are not yet approved. Records are non-deletable through v1 contracts. Dates are canonical local calendar dates interpreted in the referenced Center's timezone by future occurrence-producing consumers; created/updated timestamps are UTC instants. V1 records `updated_at` for schema consistency but exposes no update command.

### F4. Mutation Safety, Idempotency, and Concurrency

Database constraints protect canonical ID form, date order, positive ordinal, Center-scoped Term code uniqueness, and per-Term week code/ordinal uniqueness. D1 triggers protect parent containment and fail-closed non-overlap inside the write boundary, including concurrent attempts. Create is not idempotent and has no caller command receipt because no retriable external transport exists; duplicates return stable conflicts.

### F5. Audit and Change Provenance

V1 creation is a trusted internal/admin foundation contract with repository migration and application logs as provenance; there is no user-facing privileged transport. Adding BO mutations, corrections, lifecycle transitions, or deletion requires actor-bound atomic audit semantics before exposure.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

Canonical identities, positive ordinal, uniqueness, containment, non-overlap, explicit Center/Term context, and contextual-only rhythm keys are invariants.

#### `POLICY`

The typical 12-week PINO cadence and selection/meaning of rhythm keys are product/business policy. This slice does not implement Policy Center payloads or enforce a 12-week cap.

#### `OPERATIONAL_DECISION`

Creating a particular Term and its TermWeeks, including codes, dates, ordinals, and rhythm labels, is an operational decision made through a future authorized admin workflow.

#### `DEPLOYMENT_CONFIG`

D1 binding/environment selection remains deployment configuration and never determines Term identity or cadence.

### F7. Errors, Observability, and Operational Failure

Stable errors cover invalid input, missing Term/TermWeek, duplicate conflicts, outside-parent dates, overlap, ambiguity, and persistence unavailability. Raw D1 messages are mapped at the adapter boundary. The existing Worker request correlation/logging applies when a future transport calls these contracts; no sensitive or legacy payload is introduced.

## Acceptance Criteria

- Fresh migrations create `terms` and `term_weeks` with the stated invariants and no 12-week cap.
- Native contracts create/get/list Terms, create/list ordered TermWeeks, and resolve dates fail-closed.
- Center scope, UUIDv7 identity, duplicate, containment, overlap, adjacency, 13th-week, rhythm, and ambiguous/none resolution cases are tested.
- No Workforce implementation, public/team transport, Notion dependency, or production mutation is included.

## Non-goals

ShiftTemplate, availability, assignments, timekeeping, scheduling compilation, CoverageDemand, Learning/Pinoria/campaign behavior, generic rules DSL, calendar/ISO-week replacement, Team OS UI, imports, and production release.

## Technical Readiness

Center Identity is locally integrated and supplies canonical Center validation. Migration `0012` follows current ordering. SQLite/D1 constraints and insert triggers protect cross-row invariants; module contracts avoid foreign persistence imports. No unresolved prerequisite blocks this bounded internal slice.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/features/approved/operating-cycle-foundation-runtime-handoff-v1.md`
- `docs/adr/0026-operating-cycle-term-week-foundation.md`
