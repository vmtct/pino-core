---
title: Workforce Staff Duty Lifecycle Runtime Handoff v6
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-duty-lifecycle
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-461 Space-aware extension; PAP-466 BO planning and exception oversight slice
parent_spec: docs/features/approved/workforce-staff-duty-lifecycle.md
completed_predecessor: docs/features/approved/workforce-staff-duty-lifecycle-runtime-handoff-v5.md
---

# Workforce Staff Duty Lifecycle Runtime Handoff v6

## Purpose

Authorize PAP-466 to expose Space-aware Workforce planning and existing checkout-exception oversight through established BO contracts without creating a second assignment, DutyInstance, completion or exception authority.

## Scope

Extend the existing private Workforce weekly planning projection with manager-visible RunningClass Teacher/TA responsibility context, immutable Session Space provenance, materialized SHIFT_SPACE DutyInstance grouping and bounded conflict/handoff warnings. Preserve the existing governed BO checkout-exception list/approve flow, including fresh manager credential proof and exact unresolved-obligation binding.

## Non-goals

No PAP-407 grid duplication; no new assignment writer; no new checkout-exception writer; no DutyInstance materialization on read; no completion mutation; no SATISFIED/WAIVED mutation; no inferred Space; no generic Task/DutySession; no Production mutation, merge or release authority under DEV.

## Dependencies and prerequisites

PAP-462 through PAP-465 are integrated on canonical `main` at or before merge commit `20b1c9b32a314a16f7808f65f3d40716c6e7e335`. PAP-462 RunningClass responsibilities remain assignment authority, PAP-463 immutable Session Space remains spatial truth, PAP-464 DutyInstance/source rows remain materialized provenance, and PAP-465/source domains remain completion truth. PAP-466 runtime implementation must reconcile its unique intent onto live `main` after this v6 handoff is canonical; this handoff does not authorize a stacked or stale-base implementation candidate.

## Module and ownership boundary

Workforce owns BO planning projection and checkout-exception orchestration. Delivery-owned RunningClass, Session and LearningSpace identities are read-only foreign references. Existing `workforce.plan.view`, `workforce.duty_exception.view` and `workforce.duty_exception.approve` authorization remains canonical. The existing weekly planning transport is reused instead of introducing a parallel BO grid surface.

## Persistence and migration

PAP-466 adds no persistence or migration. Weekly projection reads canonical Workforce assignments/responsibilities, immutable Session `learning_space_id`, PAP-464 DutyInstance/source provenance, ShiftTemplate and Staff display context. Exception oversight reuses existing checkout-exception persistence. Read paths remain side-effect free.

## BO planning projection contract

Authenticated `GET weekly` returns the existing planning payload plus `dutyPlanning`:

- `responsibilities`: active RunningClass Teacher/TA responsibilities with exact ShiftAssignment, Staff, workDate, ShiftTemplate, RunningClass and eligible immutable Session/Space provenance.
- `spaceGroups`: active materialized DutyInstances grouped by ShiftAssignment + LearningSpace, preserving definition reference and exact responsibility/RunningClass/root Session/selected Session source provenance.
- `warnings`: bounded reconciliation signals only; warnings never mutate authority.

`LEGACY_TEACHER_AUTHORITY_MISMATCH` is emitted when active RunningClass TEACHER authority and an active legacy TEACHER→SESSION authority disagree on Staff for the same work-date Session context. `HANDOFF_REPLACEMENT` is emitted when an active ShiftAssignment explicitly replaces a prior assignment. These signals surface migration/handoff risk without silently reconciling or rewriting either authority.

## Checkout-exception oversight contract

Existing manager review remains Center-scoped. Approval requires current authenticated BO identity, `workforce.duty_exception.approve`, fresh current-password verification, the exact current open TimekeepingSession and an unchanged hash of the exact unresolved obligation set captured by the request. Ambiguous or changed duty state fails closed.

Approval authorizes checkout only. It does not mark Diary, Attendance or any other source obligation SATISFIED/WAIVED and does not become a completion authority.

## Access and trust boundary

Caller-supplied Space labels, duty completion, responsibility ownership or warning state are never authoritative. Weekly read derives them from persisted canonical identities. Exception approval cannot use a proof belonging to another BO principal or another Center scope.

## Lifecycle and time

Planning visibility is bounded to the requested TermWeek date range and active ShiftAssignment/responsibility state. Session Space and scheduled local timing are immutable Session snapshots for that work date. Historical DutyInstance provenance is not retargeted by later RunningClass room changes. Replacement warnings describe explicit assignment handoff lineage only and never infer ownership changes.

## Policy and configuration implications

No new policy key or runtime binding is introduced. Existing Workforce planning access, assignment rules, WFM-DUTY gate policy, checkout-exception proof freshness and source-obligation applicability remain canonical. Space provenance and exact unresolved-set identity are invariants rather than operator-configurable values.
## Mutation safety, idempotency and concurrency

PAP-466 adds no new mutation. Existing assignment and checkout-exception mutation contracts retain their current idempotency/version/fresh-proof semantics. Planning projection performs no materialization or reconciliation write.

## Audit and provenance

Planning read adds no audit mutation. Existing checkout-exception request/approval and credential reverification audit events remain canonical. Returned planning projection preserves exact Staff, ShiftAssignment, RunningClass, Session, LearningSpace, DutyInstance and responsibility identities for operator diagnosis.

## Errors and observability

Fail closed through existing BO access boundaries. Do not guess missing Space or source provenance. Conflict/handoff warnings are explicit data, not automatic repair. Checkout approval rejects stale proof, changed unresolved set, wrong Center, wrong session or ambiguous gate state.

## Required tests

Cover Teacher/TA RunningClass planning visibility; exact immutable Session Space provenance; one Space group retaining multiple contributing responsibilities; legacy TEACHER→SESSION mismatch warning; replacement/handoff warning; no read-time materialization; existing fresh-proof exception approval; exact unresolved-set protection; and proof that approval leaves source obligations unresolved.

## Validation commands

Run focused weekly planning and WFM-DUTY manager tests, PAP-463/PAP-464/PAP-465 Space suites, TypeScript, changed-file lint, migration portability, feature contracts, module boundaries, drift protocol, `git diff --check`, exact-head GitHub CI and one canonical PRE-MAIN review after final main-based admission.

## Rollout and rollback safety

This slice is additive BO read projection plus reuse of an existing governed exception surface. Rollback removes unshipped projection fields/code without changing canonical assignments, Session Space, DutyInstance/source rows, completion state, Timekeeping or exception history.

## Implementation stop conditions

Stop if implementation requires a parallel assignment/grid authority, inferred or mutable historical Space, read-time DutyInstance creation, local completion mutation, automatic split-authority repair, generic task authority, weakening fresh-proof/exact-unresolved-set checks, merge/main mutation or Production shipping under DEV.

## Definition of Done

DEV stops at truthful `In Review + Sprint In Progress` with exact immutable candidate, clean worktree, focused/local proof, exact-head CI and one valid independent review/waiver. While the stack remains off live `main`, canonical PRE-MAIN audit waits for MERGER integration/current-main reconciliation and fresh exact-head CI.

## Independent audit

One fresh PRE-MAIN review must bind the final main-based exact candidate and verify Center-scoped BO access, side-effect-free planning read, immutable Session Space provenance, truthful conflict/handoff warnings, absence of PAP-407 authority duplication, exact unresolved-set/fresh-proof exception semantics and preservation of source-owned completion. P0/P1 findings require remediation on a new candidate.
