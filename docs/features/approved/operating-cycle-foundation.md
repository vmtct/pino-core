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
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0026-operating-cycle-term-week-foundation.md
code_modules: src/modules/operating-cycle
---

# Operating Cycle Foundation

## Intent

Provide neutral shared temporal context for PINO operations and learning. A PINO Term contains named weeks whose identity and rhythm have domain meaning; a `TermWeek` is not an ISO or Monday-start calendar bucket.

The [PAP-1373 Global TermWeek amendment](operating-cycle-global-termweek-pap1373.md)
adds the canonical Founder HO lifecycle and coordinated global-lock ownership.

## Behavior

The [PAP-1318 Global Term amendment](operating-cycle-global-term-pap1318.md)
extends the existing GLOBAL foundation with independently Founder-authorized
private HO list/detail/create/update/delete. It supersedes historical Term-update
exclusions only within that bounded contract; CENTER behavior remains unchanged.

- Internal/admin callers can create and read Terms for a canonical Center.
- Internal/admin callers can create and list TermWeeks in ordinal order.
- A caller can resolve a date to exactly one TermWeek within an explicit Term and Center context.
- `rhythm_key` records a descriptive contextual key only.

The original V1 foundation had no public HTTP transport or Team UI. The Founder-approved BO management amendment (2026-09-23) adds private BO creation for Terms and TermWeeks. The Founder-approved TermWeek CRUD amendment adds guarded update/delete for existing TermWeeks only; Term update, TermWeek re-parenting, import, public transport, and automatic cadence/rhythm remain out of scope.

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

The original V1 contracts remain internal. Founder-approved BO amendments add private BO create plus guarded TermWeek update/delete, all protected by the BO-only, Center-scoped `operating_cycle.manage` permission. Server authorization is mandatory and each privileged mutation emits actor-bound atomic audit evidence. There is no TOS or public mutation exposure.

### F3. Lifecycle and Time

No lifecycle `status` is introduced. Dates are canonical local calendar dates interpreted in the referenced Center's timezone by occurrence-producing consumers; created/updated timestamps are UTC instants. TermWeek correction may update code, ordinal, dates, and rhythm while preserving canonical identity and parent Term. It requires exact `expectedUpdatedAt`; delete is permitted only for an unreferenced TermWeek and never cascades into operational data.

### F4. Mutation Safety, Idempotency, and Concurrency

Database constraints protect canonical ID form, date order, positive ordinal, Center-scoped Term code uniqueness, and per-Term week code/ordinal uniqueness. D1 triggers protect parent containment and fail-closed non-overlap inside the write boundary, including concurrent attempts. Native/internal create remains non-idempotent; protected BO create/update/delete commands require `Idempotency-Key`, request fingerprinting, command-receipt replay, and atomic state + audit + receipt persistence. TermWeek update/delete additionally require the exact projected `expectedUpdatedAt` token so stale corrections fail closed.

### F5. Audit and Change Provenance

Native V1 creation remains a trusted internal/admin foundation contract. BO Term and TermWeek creation and guarded TermWeek update/delete use actor-bound atomic audit semantics in the same write boundary as state and replay receipt. Update records bounded before/after fields; delete records the removed canonical snapshot. Term lifecycle transitions and Term mutation remain unapproved.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

Canonical identities, positive ordinal, uniqueness, containment, non-overlap, explicit Center/Term context, and contextual-only rhythm keys are invariants.

#### `POLICY`

The typical 12-week PINO cadence and selection/meaning of rhythm keys are product/business policy. This slice does not implement Policy Center payloads or enforce a 12-week cap.

#### `OPERATIONAL_DECISION`

Creating a particular Term and its TermWeeks, including codes, dates, ordinals, and rhythm labels, is an operational decision made through the authorized BO workflow. Correcting those mutable TermWeek fields or deleting an unreferenced mistaken TermWeek is also an explicit operational decision. The UI must not infer seven-day cadence, ISO week identity, or rhythm.

#### `DEPLOYMENT_CONFIG`

D1 binding/environment selection remains deployment configuration and never determines Term identity or cadence.

### F7. Errors, Observability, and Operational Failure

Stable errors cover invalid input, missing Term/TermWeek, duplicate conflicts, outside-parent dates, overlap, ambiguity, stale optimistic tokens, referenced-delete restrictions, idempotency conflicts, authorization denial, and persistence unavailability. Raw D1 messages are mapped at the adapter boundary. The existing Worker request correlation/logging applies when a future transport calls these contracts; no sensitive or legacy payload is introduced.

## Acceptance Criteria

- Fresh migrations create `terms` and `term_weeks` with the stated invariants and no 12-week cap.
- Native contracts create/get/list Terms, create/list ordered TermWeeks, and resolve dates fail-closed.
- Center scope, UUIDv7 identity, duplicate, containment, overlap, adjacency, 13th-week, rhythm, and ambiguous/none resolution cases are tested.
- No Workforce implementation, public transport, Notion dependency, Term mutation/re-parenting, cascading deletion, or production data seed is included.
- Private BO Term/TermWeek create plus TermWeek update/delete transport is Center-scoped, replay-safe, actor-audited, optimistic-concurrency guarded, and does not infer cadence or rhythm.
- Referenced TermWeeks cannot be deleted; update preserves the existing Term parent and canonical identity.

## Non-goals

ShiftTemplate, availability, assignments, timekeeping, scheduling compilation, CoverageDemand, Learning/Pinoria/campaign behavior, generic rules DSL, calendar/ISO-week replacement, TOS/public writes, Term update, TermWeek re-parenting, cascading delete, Operating Cycle import, and production data seeding.

## Technical Readiness

Center Identity is locally integrated and supplies canonical Center validation. Migration `0012` follows current ordering. SQLite/D1 constraints and insert triggers protect cross-row invariants; module contracts avoid foreign persistence imports. No unresolved prerequisite blocks this bounded internal slice.

## Related

- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/features/approved/operating-cycle-foundation-runtime-handoff-v3.md`
- `docs/adr/0026-operating-cycle-term-week-foundation.md`

## Founder amendment ? 2026-10-26

The approved [PAP-901 global week and Center Shift Plan amendment](../../handoffs/PAP-901-global-weeks-local.md) supersedes conflicting Center-only time and progressive availability mutation assumptions for this bounded backend slice. Existing CENTER Delivery semantics remain unchanged.
