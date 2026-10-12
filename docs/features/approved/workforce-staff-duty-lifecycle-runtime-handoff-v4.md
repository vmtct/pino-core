---
title: Workforce Staff Duty Lifecycle Runtime Handoff v4
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-duty-lifecycle
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved PAP-461 Space-aware extension; PAP-464 deterministic DutyInstance slice
parent_spec: docs/features/approved/workforce-staff-duty-lifecycle.md
completed_predecessor: docs/features/approved/workforce-staff-duty-lifecycle-runtime-handoff-v3.md
---

# Workforce Staff Duty Lifecycle Runtime Handoff v4

## Purpose

Authorize PAP-464 to materialize one deterministic SPACE-targeted Workforce DutyInstance per duty definition and LearningSpace within one ShiftAssignment, while retaining exact PAP-463 Session/RunningClass provenance and preserving all existing source-owned completion boundaries.

## Scope

PAP-464 consumes the PAP-463 operational Space resolver and persists stable `SHIFT_SPACE` DutyInstance identity. Multiple active RunningClass responsibilities that resolve to the same immutable Session Space for one shift and definition collapse to one DutyInstance while all contributing responsibility, RunningClass and Session identities remain provenance.

## Non-goals

No generic Task/DutySession system; no StaffSpaceAssignment authority; no inferred Space from RunningClass current state; no source-domain completion writer; no public transport; no TOS/BO UI; no legacy TEACHER→SESSION convergence; no Production mutation, merge or release authority under DEV.

## Dependencies and prerequisites

- PAP-462 provides RunningClass operational responsibility and may remain an explicit stacked prerequisite until merged.
- PAP-463 provides deterministic Session/Space resolution and may be consumed from its exact reviewed candidate while stacked.
- Delivery remains authority for RunningClass, Session and LearningSpace.
- WFM-DUTY remains authority for DutyInstance identity and orchestration metadata.

## Module and ownership boundary

Workforce owns `DutyInstance`, `SHIFT_SPACE` dedupe identity and contributor provenance. Delivery identities are consumed as canonical foreign references only. PAP-464 must not import Delivery persistence adapters or query Delivery tables directly from Workforce application logic; it consumes the PAP-463 typed resolver.

## Persistence and migration

Add protected additive persistence for `workforce_staff_duty_instances` and append-only contributor provenance. Canonical uniqueness is enforced in D1 for `(shift_assignment_id, definition_ref, target_type, target_id)` with `target_type=SPACE` and `dedupe_scope=SHIFT_SPACE`. Instance and contributor rows are immutable after creation. No historical migration is rewritten.

## Access and trust boundary

PAP-464 exposes an internal application contract only. Materialization receives a canonical actor user ID for audit provenance but does not establish new permissions or public trust surfaces. Later BO/TOS transports must authorize independently.

## PAP-464 materialization contract

Given one active ShiftAssignment and a bounded non-empty duty definition reference, enumerate its active RunningClass responsibilities, resolve each through PAP-463, group eligible targets by exact `learningSpaceId`, and materialize exactly one DutyInstance per group.

Identity fields are ShiftAssignment + definition reference + SPACE target. Center, workDate and StaffMember are copied only from the canonical ShiftAssignment context and protected by D1 insert invariants. Current RunningClass Space must never participate in the identity calculation.

Each DutyInstance contributor records exact responsibility, RunningClass, root Session, selected Session and LearningSpace IDs. Replays may append newly observed canonical contributors to the same stable instance but may never delete or rewrite historical provenance.

## Lifecycle and time

DutyInstance materialization is allowed only while the ShiftAssignment is active. Cancellation or replacement of source Sessions changes future PAP-463 resolution but never retargets an existing DutyInstance or removes recorded contributor provenance. A different ShiftAssignment produces a distinct identity even for the same Space and definition.

## Mutation safety, idempotency, and concurrency

D1 uniqueness is canonical; JS read/check/write is not the uniqueness authority. Concurrent creators may race, but only the unique D1 winner is canonical and losers must re-read it. Contributor inserts are idempotent by `(duty_instance_id, responsibility_id, session_id)` and append-only. Update/delete of instance or provenance rows fails closed.

## Audit and provenance

Creation emits a Workforce audit event containing ShiftAssignment, definition reference, SPACE target and dedupe scope. Contributor rows preserve canonical source IDs without copying source-owned payloads. No Session labels, Diary text, attendance payloads or completion state are persisted here.

## Policy and configuration implications

Duty applicability and timing remain WFM-DUTY policy inputs. `SHIFT_SPACE` identity and Session Space provenance are invariants, not editable policy. Runtime/D1 bindings remain deployment configuration.

## Errors and observability

Missing/cancelled ShiftAssignment fails closed. PAP-463 exclusions yield no inferred DutyInstance. Invalid definition references fail validation. D1 context mismatch or ambiguous uniqueness race fails closed unless a canonical winner can be re-read.

## Required tests

Cover shared-Space dedupe across multiple RunningClasses, distinct Spaces, distinct definition references, deterministic replay, current RunningClass room drift, immutable instance/source rows, D1 context protection, cross-shift non-collision, and migration portability.

## Validation commands

Run `npm run pino:resume -- --feature WFM-DUTY --project PRJ-WFM`, PAP-463/PAP-464 focused suites, `npm run types`, `npm run typecheck`, changed-file lint, migration portability, `npm run verify:feature-contracts`, `npm run verify:module-boundaries`, drift protocol, exact-head CI, and one canonical PRE-MAIN independent review after the PR is based on live `main`.

## Rollout and rollback safety

The slice is additive and has no Production activation surface by itself. Rollback removes unshipped code/migration before Production. Once shipped, immutable DutyInstance provenance must not be destructively rolled back; later compatibility/reconciliation is owned by PAP-467.

## Implementation stop conditions

Stop if implementation requires a second DutySession/task manager, source completion mutation, inferred Space, mutable historical provenance, foreign persistence ownership, client-authoritative actor/Space data, merge/main mutation, or Production shipping under DEV.

## Definition of Done

DEV stops at truthful `In Review + Sprint In Progress` with exact immutable candidate, clean worktree, focused/local proof, exact-head CI and one valid independent review/waiver. While PAP-462/PAP-463 remain stacked, canonical INDIE waits until prerequisites are integrated and PAP-464 is retargeted/restacked onto live `main` with fresh exact-head CI.

## Independent audit

One fresh PRE-MAIN review must bind the final exact candidate after main-based admission and verify D1 uniqueness, immutable Session Space targeting, contributor provenance, replay/concurrency behavior, module ownership and absence of generic task/source-completion authority. P0/P1 findings require remediation on a new candidate.

## Semantic V3 preservation declaration

PAP-464 remains an internal Core persistence slice and does not introduce a BO/TOS route, permission, or runtime binding. The Semantic V3 derived-risk classifier nevertheless conservatively observes actor-facing `RequestContext` usage, Center-scoped Workforce terminology, this runtime-handoff document, and migration/bootstrap changes. Pre-merge evidence must therefore prove preservation of the existing BO Workforce Planning surface, existing `workforce.plan.view` Center authorization, the existing Core `DB` binding, and empty-state migration bootstrap.

This preservation declaration does not authorize new public behavior or Production mutation. The required Production golden-journey declaration is deferred to governed SHIPPER/PAP-467 acceptance and verifies only that the pre-existing BO Workforce Planning journey remains healthy after release while PAP-464 DutyInstance materialization stays internal-only.
