---
title: Workforce Staff Duty Lifecycle Runtime Handoff v3
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-duty-lifecycle
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-461 space-aware operational responsibility and duty materialization direction on 2026-10-11
parent_spec: docs/features/approved/workforce-staff-duty-lifecycle.md
completed_predecessor: docs/features/approved/workforce-staff-duty-lifecycle-runtime-handoff-v2.md
---

# Workforce Staff Duty Lifecycle Runtime Handoff v3

## Purpose

Authorize the PAP-461 space-aware extension of WFM-DUTY without replacing existing Staff Duty lifecycle authority. The extension consumes canonical Workforce operational responsibility and canonical Delivery Session facts so duty orchestration can target immutable Learning Spaces with explicit provenance.

This handoff is additive to v2. Existing briefing acknowledgement, timed duty, checkout exception, WFM-TIME, Attendance, Diary, and source-ownership contracts remain in force.

## Scope

The PAP-461 extension is implemented in bounded slices:

1. resolve RunningClass operational responsibility to eligible Sessions for the exact work date, Center, and Shift context;
2. carry immutable Session Space provenance from `sessions.learning_space_id`;
3. materialize deterministic SPACE-targeted DutyInstance projections with SHIFT_SPACE dedupe while retaining contributing RunningClass and Session provenance;
4. expose bounded TOS/BO projections that preserve source-owned completion and existing BO UI language;
5. reconcile legacy TEACHER→SESSION compatibility and complete governed Production/E2E closure in the dedicated later slice.

PAP-468 prototype is non-blocking and cannot gate implementation, review, merge, release, or terminal acceptance.
## Non-goals

No inferred Space from current RunningClass state; no StaffSpaceAssignment authority; no duplicate DutySession or generic Task table; no source-domain completion writer; no new public transport; no Production mutation, merge, or release authority under DEV.

## Module and ownership boundary

- Workforce owns operational responsibility and duty orchestration metadata.
- Delivery owns RunningClass, Session, Session status/time, and `sessions.learning_space_id`.
- `sessions.learning_space_id` is the immutable Space snapshot for an existing Session and is the only Space source accepted by this extension.
- A current RunningClass room/space value must never rewrite the historical Space target of an already materialized Session-derived duty.
- WFM-DUTY must not create an independent StaffSpaceAssignment, DutySession, generic Task table, Session clone, or second source-domain completion writer.
## Persistence and migration

PAP-463 adds no new persistence or migration. It is a read/projection contract over existing PAP-462 responsibility state and canonical Delivery Session state. Historical Session Space provenance is consumed, not copied or rewritten. PAP-464 owns any later DutyInstance persistence and must provide deterministic replay-safe identity with protected D1 invariants.

## Access and trust boundary

PAP-463 is an internal application contract only and adds no public endpoint or permission. Any later BO/TOS exposure must remain behind existing private Core bindings and canonical Access Control permission/scope checks. Caller-supplied actor labels, Space labels, or UI state are never authority.

## PAP-463 resolver contract

Given one active RunningClass operational responsibility and its ShiftAssignment, resolve zero or more eligible Sessions with this exact context:

- the root materialized Session has `session.running_class_id == responsibility.running_class_id`; an explicitly linked replacement may be standalone (`running_class_id = NULL`) but must descend through `replacement_for_session_id` from that exact root;
- `session.center_id == shift_assignment.center_id`;
- `session.local_date == shift_assignment.work_date`;
- Session is not cancelled;
- Session scheduled local start/end is contained by the ShiftTemplate interval;
- Session has a non-null canonical `learning_space_id`.

Each resolved item exposes immutable provenance `{ runningClassId, sessionId, learningSpaceId }` plus exact workDate/center/shift assignment identity required by downstream duty materialization.

If no eligible Session exists, the resolver returns no Space target; it must not infer Space from current RunningClass state, Path metadata, labels, or UI configuration.

A Session with missing Space, wrong Center/date/RunningClass, outside-shift time, or cancelled status is ineligible and must not be silently repaired or guessed.

## Lifecycle and time

Cancellation removes the cancelled Session from new resolver output but never rewrites provenance already persisted by a downstream immutable duty instance.

A replacement Session is a distinct Session identity. New materialization uses the replacement Session's own `learning_space_id`; historical duty provenance remains bound to the original Session and Space.

RunningClass room/space changes affect only later Sessions materialized with that new canonical Session snapshot. They never mutate past Session or duty targets.
## Mutation safety, idempotency, and concurrency

The resolver is read-only and deterministic for a given responsibility/Session snapshot. Active original Session wins over any pre-created replacement. Once the original is cancelled, exactly one live replacement leaf may become eligible; multiple live replacement leaves fail closed as ambiguous. No read/check/write uniqueness mechanism is introduced here.

## Audit and provenance

PAP-463 persists no business audit event. Every resolved target carries exact responsibility, ShiftAssignment, ShiftTemplate, RunningClass, root Session, selected Session, replacement lineage, LearningSpace, Center, workDate, and scheduled local interval so PAP-464 can preserve source provenance without duplicating source payloads.

## Policy and configuration implications

Session Space provenance is an INVARIANT, not policy. Responsibility assignment and replacement Session creation are OPERATIONAL_DECISIONs. Duty applicability/timing remains WFM-DUTY policy input. Cloudflare/D1 bindings remain DEPLOYMENT_CONFIG.

## Errors and observability

Resolver exclusions are explicit and fail closed: cancelled Session, wrong Center/date, outside-shift interval, missing Space, inactive replacement, or ambiguous replacement. Missing responsibility is a stable not-found outcome. The resolver never substitutes current RunningClass Space for missing Session Space.

## Platform Foundations Review delta

### F1. Domain Authority and Canonical Identity

No authority moves from Delivery to Workforce. RunningClass/Session/LearningSpace IDs remain canonical foreign identities consumed by WFM-DUTY; Duty identity remains Workforce-owned.

### F2. Access Control, Actor Context, and Trust Zone

The resolver is an internal application contract and adds no public transport or new permission. BO/TOS exposure in later slices must use existing private trust boundaries and canonical permission contracts.

### F3. Lifecycle and Time

Business selection is exact Center-local workDate plus ShiftTemplate interval. Historical Session Space is immutable input. Cancellation/replacement changes future resolution only and cannot rewrite historical materialization.

### F4. Mutation Safety, Idempotency, and Concurrency

PAP-463 itself is read/projection logic. Downstream materialization must use deterministic identity and replay-safe inserts. No read-check-write uniqueness invariant may replace protected D1 constraints when PAP-464 persists DutyInstance state.

### F5. Audit and Change Provenance

PAP-463 persists no business audit. Its projection must preserve enough provenance for later duty materialization/audit to identify exact RunningClass, Session, Space, ShiftAssignment, Center, and workDate.

### F6. Policy, Configuration, and Decision Ownership

Session Space provenance is an invariant, not editable policy. Shift assignment and responsibility are operational decisions. Duty timing/applicability remains WFM-DUTY policy input. Cloudflare/D1 bindings remain deployment configuration.

### F7. Errors, Observability, and Operational Failure

Wrong Center/date, cancelled Session, missing Session Space, outside-shift time, or mismatched RunningClass fail closed by exclusion from eligible output; caller diagnostics must distinguish no eligible Session from unavailable dependency state without inventing a target.

## Dependencies and prerequisites

PAP-463 depends on the PAP-462 RunningClass operational responsibility contract. Until PAP-462 merges to main, PAP-463 may be developed as an explicit stacked candidate whose base is the exact reviewed PAP-462 SHA. The dependency must remain visible in Jira/PR metadata and must be reconciled before final merge admission.

The current PAP-462 compatibility observations around mixed legacy TEACHER→SESSION representation remain follow-up compatibility work; PAP-463 must not broaden legacy writes to work around them.

## Required tests

Cover at minimum:

- exact same-date/same-center/same-shift resolution;
- D1 uniqueness proves at most one root Session for a RunningClass/workDate; multi-hop standalone replacement descendants remain one lineage under that root;
- wrong Center exclusion;
- wrong date exclusion;
- outside-shift exclusion;
- cancelled Session exclusion;
- missing `learning_space_id` exclusion with no inference;
- replacement Session uses its own immutable Space snapshot;
- changing RunningClass current Space does not alter existing Session-derived provenance;
- deterministic ordering/provenance suitable for PAP-464 aggregation.

## Validation commands

Run `npm run pino:resume -- --feature WFM-DUTY --project PRJ-WFM`, focused PAP-463/WFM-DUTY tests, `npm run typecheck`, `npm run lint`, `npm run verify:feature-contracts`, `npm run verify:module-boundaries`, and exact-head CI. Material candidate requires one independent PRE-MAIN review unless a canonical waiver applies.
## Rollout and rollback safety

PAP-463 is read/projection-only. Rollback removes the resolver/provider without mutating responsibility, Session, Space, Duty, Timekeeping, Attendance, or Diary history. Production adoption waits for the downstream PAP-464/PAP-465/PAP-466 integration and PAP-467 governed closure; this handoff does not authorize Production mutation.

## Implementation stop conditions

Stop if implementation requires Space inference without Session truth, mutation of Delivery Session/RunningClass state, a second Space-assignment authority, generic Task CRUD, direct foreign persistence ownership, production enforcement, merge, or Production shipping under DEV.

## Definition of Done

DEV stops at truthful `In Review + Sprint In Progress` with exact candidate SHA, clean worktree, focused/local proof, exact-head CI, and one valid independent review/waiver. MERGER owns final current-main reconcile, integration admission, and merge. SHIPPER owns governed Production work.
## Independent audit

One fresh PRE-MAIN independent review must bind the exact candidate and verify Session-space immutability, replacement/cancellation fail-closed semantics, cross-module ownership, no RunningClass Space inference, deterministic provenance, and no new persistence/Production authority. P0/P1 findings block handoff and require remediation on a new candidate; CI does not substitute for this review.
