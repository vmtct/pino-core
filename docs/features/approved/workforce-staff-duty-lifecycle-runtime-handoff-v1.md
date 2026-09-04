---
title: Workforce Staff Duty Lifecycle Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-duty-lifecycle
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: F0 implementation handoff subordinate to the approved Workforce Staff Duty Lifecycle spec
parent_spec: docs/features/approved/workforce-staff-duty-lifecycle.md
---

# Workforce Staff Duty Lifecycle Runtime Handoff v1

## Purpose

Authorize bounded F0 implementation of the three-phase staff duty lifecycle contract and evaluator only: CHECK_IN briefing acknowledgement, TIMED_MILESTONE duties, and CHECK_OUT closeout.

## Scope

Add Workforce-native obligation/gate contracts and a pure evaluator. Support `ACKNOWLEDGEMENT | SETTLEMENT | SUBMISSION | EVIDENCE | HANDOFF`, validated orchestration timing, and carry-forward of unresolved timed obligations into checkout.

## Non-goals

No new persistence, DutySession, source-owned business record writes, briefing-content ownership, evidence/media ownership, reminder delivery, HTTP/Team OS surface, manager override, policy publication, Timekeeping mutation, deploy, or production action.
## Dependencies and prerequisites

Use `workforce-timekeeping` as the sole TimekeepingSession/CHECK_IN/CHECK_OUT authority and `participation-attendance-visit-diary` as the Learning authority for Attendance/Visit/Classroom Diary. No module may import a foreign persistence adapter.

## Module and ownership boundary

Implement within `src/modules/workforce`. WFM-DUTY owns lifecycle orchestration metadata/evaluation only. WFM-TIME owns Timekeeping mutations. Learning and other source domains own their assignments, notices, records, submissions, evidence, incidents, and content.

## Persistence and migration

None in F0. No DutySession table, acknowledgement table, evidence table, scheduler state, or migration. Stop if F0 requires persistence.

## Access and trust boundary

No new surface or permission in F0. StaffMember, Center, workDate, trusted `now`, assignment/session identity, and source snapshots are application-layer trusted context. Any future staff/BO transport must independently authorize actor/target access.

## Lifecycle and time

CHECK_IN occurs before TimekeepingSession creation and must not carry one. TIMED_MILESTONE and CHECK_OUT require the existing OPEN TimekeepingSession. Obligations may carry `requiredAt`, `dueAt`, `blockingAt`, and optional `milestoneRef`; timestamps must be valid and monotonic. Timed obligations may carry forward to CHECK_OUT.

## Mutation safety, idempotency, and concurrency

F0 is read-only. Exact logical replay deduplicates by `(action, type, sourceDomain, sourceRef)`. Conflicting duplicates, invalid timing, invalid gate/session scope, source-provenance mismatch, unavailable source, and unknown type are ambiguous blockers and fail closed in ENFORCED mode.

## Audit and provenance

F0 persists no audit. Future CHECK_IN/CHECK_OUT enforcement audits through WFM-TIME. Future timed submissions/reminders must audit through the owning mutation path and exclude briefing bodies, Diary text, incident content, and cleanup media.

## Policy and configuration implications

Mode is explicit input in F0. Future Center policy may choose ADVISORY/ENFORCED, role/context applicability, deadlines, blocking instants, reminders, and escalation. F0 publishes no policy and cannot change production behavior.

## Errors and observability

Return stable blocker codes for unresolved obligation, unknown type, conflicting duplicate, source unavailable, invalid gate context, invalid obligation scope, invalid timing, and source provenance mismatch. Never leak source record content.

## Required tests

Cover CHECK_IN acknowledgement; TIMED_MILESTONE before/at blockingAt; milestone/session scoping; timed carry-forward into CHECK_OUT; checkout submissions/evidence; resolved/waived state; source unavailable; invalid timing/context; unknown type; provenance mismatch; duplicate replay/conflict; source-error redaction.

## Validation commands

Run `npm run pino:resume -- --feature workforce-staff-duty-lifecycle --project PRJ-WFM`, focused Vitest, `npm run typecheck`, `npm run lint`, `npm run verify:feature-contracts`, and `npm run verify:module-boundaries`; exact-head CI remains required.

## Rollout and rollback safety

F0 has no schema, transport, scheduler, or production behavior. There is nothing to deploy or roll back operationally. F1/F2 require their own reviewed delivery evidence.

## Implementation stop conditions

Stop if F0 requires persistence, a second Timekeeping writer, direct foreign D1 access, source-content copying, upload ownership, reminder delivery, Team OS mutation, policy publication, override semantics, or production/shared mutation.

## Definition of Done

Spec/handoff and evaluator agree on all three lifecycle phases; focused validation passes; exact diff is ready for independent PRE-MAIN audit. Merge is not automatic.

## Independent audit

A fresh reviewer must compare the approved spec/handoff to the exact F0 diff and tests. CI does not substitute for independent review.