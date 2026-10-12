---
title: Workforce Staff Duty Lifecycle Runtime Handoff v5
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-duty-lifecycle
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-461 Space-aware extension; PAP-465 Duty Board projection slice
parent_spec: docs/features/approved/workforce-staff-duty-lifecycle.md
completed_predecessor: docs/features/approved/workforce-staff-duty-lifecycle-runtime-handoff-v4.md
---

# Workforce Staff Duty Lifecycle Runtime Handoff v5

## Purpose

Authorize PAP-465 to project PAP-464 immutable SPACE-targeted DutyInstance context through the existing Staff Duty Board while preserving current briefing, Timekeeping and source-owned completion authority.

## Scope

Extend existing `GET duty/board` so Staff can see current duty phase, exact open TimekeepingSession for non-CHECK_IN phases, current briefing and acknowledgement revision, Space-targeted DutyInstance context with RunningClass/Session provenance and timing, plus existing source-owned StaffDutyObligation status.

## Non-goals

No new public/TOS route; no DutyInstance materialization during GET; no local `toggleComplete`; no source-domain completion writer; no inferred Space; no generic Task/DutySession; no legacy compatibility convergence; no Production mutation, merge or release authority under DEV.

## Dependencies and prerequisites

PAP-465 is stacked on exact PAP-464 candidate `1708631341f0dce98e9791261654554337fecea2`, itself stacked on PAP-463 and PAP-462. Delivery remains authority for RunningClass, Session and LearningSpace. Timekeeping remains authority for open TimekeepingSession lifecycle. Obligation source domains remain authority for completion truth.

## Module and ownership boundary

Workforce owns Duty Board orchestration and DutyInstance presentation. PAP-464 DutyInstance is immutable presentation/provenance context, not completion state. Foreign Delivery identities are read-only references. TOS consumes the existing private Workforce transport contract.

## Persistence and migration

PAP-465 adds no persistence or migration. It reads existing PAP-464 `workforce_staff_duty_instances` and `workforce_staff_duty_instance_sources`, canonical Workforce assignment state, LearningSpace display data, and Session timing/provenance. GET must never create or mutate DutyInstance rows.

## Access and trust boundary

Existing self-service authorization remains canonical. Caller-supplied Space IDs, labels, completion flags, assignment IDs or TimekeepingSession IDs are not accepted as board authority. The board derives all context from authenticated Staff identity and canonical persisted state.

## PAP-465 board projection contract

`CHECK_IN` is valid only with no open TimekeepingSession and exposes `timekeepingSession = null`. It may show active ShiftAssignment DutyInstances for the authenticated Staff, exact Center and workDate.

`TIMED_MILESTONE` and `CHECK_OUT` require the exact current open TimekeepingSession. Requested Center/workDate must match it or the board fails closed. Space duties are filtered to the TimekeepingSession's exact ShiftAssignment; an unscheduled open session with no assignment yields no Space duty rather than inference.

Each Space duty exposes DutyInstance identity, definition reference, ShiftAssignment, target `{type: SPACE, LearningSpace id, display name}`, aggregate Session timing, and exact contributor provenance: responsibility, RunningClass id/name, root Session, selected Session and scheduled local interval.

Incomplete DutyInstance provenance fails closed instead of returning guessed presentation context.

## Lifecycle and time

Space duty timing is derived from immutable contributing Session snapshots. Current RunningClass room changes cannot retarget a materialized DutyInstance. Cancelled ShiftAssignments are excluded from current board projection while historical DutyInstance provenance remains immutable.

Briefing acknowledgement remains valid only before CHECK_IN and only for the current exact briefing reference/revision. Stale revision fails closed.

## Mutation safety, idempotency, and concurrency

`GET duty/board` is side-effect free. It performs no materialization, acknowledgement, checkout-exception mutation or source completion mutation. PAP-464 D1 identity/invariants remain canonical and are not reimplemented in presentation code.

## Audit and provenance

PAP-465 adds no read audit event. Existing acknowledgement and checkout-exception mutations keep their current audit contracts. Returned Space duty data preserves persisted DutyInstance, ShiftAssignment, RunningClass, Session and LearningSpace IDs.

## Policy and configuration implications

Duty phase/applicability and obligation timing remain WFM-DUTY policy/gate inputs. Session/Space provenance and TimekeepingSession identity are invariants. Runtime bindings remain deployment configuration.

## Errors and observability

Fail closed for non-CHECK_IN without an open TimekeepingSession, CHECK_IN while a TimekeepingSession is open, Center/workDate mismatch against the open session, stale briefing revision, or incomplete DutyInstance provenance. Never guess Space or completion state.

## Required tests

Cover CHECK_IN board with current briefing and Space target/provenance/timing; stale briefing rejection; TIMED_MILESTONE exact open-session binding; CHECK_OUT exact open-session binding; source-owned status convergence without local mutation; wrong Center/workDate fail-closed; unchanged existing `duty/board` route.

## Validation commands

Run `npm run pino:resume -- --feature WFM-DUTY --project PRJ-WFM`, focused PAP-463/PAP-464/PAP-465 tests, `npm run types`, TypeScript, changed-file lint, feature contracts, module boundaries, drift protocol, `git diff --check`, exact-head GitHub CI and one canonical PRE-MAIN review after main-based admission.

## Rollout and rollback safety

This slice is additive read-contract work with no Production activation surface by itself. Rollback removes unshipped projection fields/code without mutating DutyInstance, Timekeeping, briefing acknowledgement, obligation source, Attendance, Diary or checkout-exception history.

## Implementation stop conditions

Stop if implementation requires materialization-on-read, a new TOS/public route, caller-authoritative Space/session/completion data, a local completion writer, generic task/DutySession authority, mutable historical provenance, foreign persistence ownership, merge/main mutation or Production shipping under DEV.

## Definition of Done

DEV stops at truthful `In Review + Sprint In Progress` with exact immutable candidate, clean worktree, focused/local proof, exact-head CI and one valid independent review/waiver. While the stack remains off live `main`, canonical PRE-MAIN audit waits for MERGER integration/current-main reconciliation and fresh exact-head CI.

## Independent audit

One fresh PRE-MAIN review must bind the final main-based exact candidate and verify Timekeeping binding, side-effect-free GET behavior, Space provenance/timing, stale briefing fail-closed semantics, source-owned completion preservation, module ownership and absence of new completion/task authority. P0/P1 findings require remediation on a new candidate.
