---
title: Workforce Shift Operations Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-shift-operations
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Workforce Shift Operations spec
parent_spec: docs/features/approved/workforce-shift-operations.md
---

# Workforce Shift Operations Runtime Handoff v1

## Purpose

Authorize only the bounded greenfield Core runtime described by the approved parent spec.

## Scope

Add governance, ADR, migration `0013`, Workforce domain/application contracts, D1-protected operations, permission registry addition, stable errors, audit integration, and regression tests for ShiftTemplate, weekly availability, and final assignments.

## Non-goals

No Notion/legacy import, Team OS wiring, public HTTP, Timekeeping, CoverageDemand, class/teaching semantics, scheduling compiler/optimizer, payroll/leave, policy engine, overnight shifts, or production action.

## Dependencies and prerequisites

Use locally integrated `center-identity`, `workforce-identity-foundation`, and `operating-cycle-foundation`, plus current Access domain contracts. Policy Center runtime is not a prerequisite because the write path must stay behind a required injected gate; it must never default allow.

## Module and ownership boundary

Workforce owns the three operational fact families. Operating Cycle owns TermWeek and supplies a typed context query. Access supplies principal/authorization contracts. No module imports another module's D1 adapter.

## Canonical model and contracts

Implement the exact ShiftTemplate, AvailabilitySubmission/items, and StaffShiftAssignment fields/lifecycles in the parent spec. Provide create/list/get/status template commands, get/create/replace/submit/read own availability, assignment create/cancel, own schedule list, and bounded Center/date admin list.

## Persistence and migration

Migration `0013_workforce_shift_operations.sql` adds the four approved tables, indexes, constraints and fail-closed triggers. No data import, legacy IDs, provenance columns, or Notion fields.

## Access and trust boundary

Derive self StaffMember exclusively from principal. Require active staff, TOS surface entitlement and the approved self permission. BO commands separately require BO entitlement plus Center-scoped feature permission. Do not add transport in this slice.

## Lifecycle and time

Template ACTIVE/INACTIVE; availability DRAFT -> SUBMITTED; assignment ACTIVE -> CANCELLED. Same-day HH:mm intervals only. Inclusive YYYY-MM-DD TermWeek containment. UTC lifecycle/audit instants.

## Mutation safety, idempotency, and concurrency

Protect optimistic versions, uniqueness, context and assignment overlap within D1. Use atomic batches for multi-statement state changes. No external retriable transport means no v1 receipt; stop if one is introduced without idempotency design.

## Audit and provenance

Audit availability submit and assignment create/cancel atomically through existing `audit_events`; never best-effort. Stop if the available persistence abstraction cannot maintain this.

## Policy and configuration implications

Availability cutoff is POLICY through the required narrow gate. Operational mutations remain OPERATIONAL_DECISION. Domain rules are INVARIANT. D1 bindings are DEPLOYMENT_CONFIG. No generic policy runtime.

## Team Surface Decision

`DEFERRED`: Core contracts and authorization are local, but `pino-team-os` is untouched and Policy Center is not wired. Do not claim end-to-end Team OS self-service.

## Errors and observability

Use stable codes for validation, stale version, immutable state, policy denial, authorization, missing data, and assignment/context conflict. Preserve request IDs and audit attribution.

## Required tests

Cover every invariant named by the parent spec, permission registry and target-self behavior, atomic audit, absence of legacy/scope leakage, migration portability/module boundaries, fresh `0001..0013`, and full verification.

## Validation commands

Run focused tests, `npm run verify`, fresh isolated local D1 migrations, and an independent exact-diff PRE-MAIN audit.

## Rollout and rollback safety

Additive local schema/code only. Do not deploy, migrate shared D1, merge, or touch infrastructure. Before production, separately approve rollout and migration execution.

## Implementation stop conditions

Stop for missing atomic audit, inability to enforce overlap/context at the write boundary, need for new scheduling/timekeeping/class semantics, public transport, Team OS mutation, Policy Center rules invention, or production access.

## Definition of Done

Approved governance, schema, contracts, authorization/policy/audit semantics, tests, fresh migrations, verification and independent PRE-MAIN audit pass with no P0/P1. Publication remains a separate explicit-authority check for this private repo.

## Independent audit

A fresh reviewer compares approved spec/handoff with exact code, migration and tests before merge; green CI is not a substitute.

## Week Control handoff amendment — 2026-09-28

The canonical runtime now permits Staff amendment/resubmission of SUBMITTED availability only while the resolved Availability Window is OPEN. VOIDED remains terminal. Every availability mutation must atomically prove the observed Week Control version and absence of a successful void; pre-read checks alone are insufficient. GLOBAL window policy may be overridden by CENTER, with missing effective configuration failing closed.


## TermWeek Availability Registration Control handoff amendment — 2026-10-02

Implement the Founder-approved explicit registration control inside Workforce Week Control, keyed by canonical Center + TermWeek. Additive persistence extends workforce_week_controls with availability_registration_open defaulting false; do not add lifecycle state to Operating Cycle TermWeek.

Core must expose:
- BO read projection including registration-open state alongside Availability/Planning windows;
- one idempotent optimistic BO mutation that opens or closes registration using the existing directional availability permissions;
- TOS self discovery of registration-open TermWeeks for an authorized Center;
- a write-boundary fence that makes registration-close race-safe for draft creation, item replacement, and submit/resubmit.

Team Surface Decision:
- surface: DUAL
- BO: Delivery Activation TermWeek rows expose **Mở đăng ký ca** as an explicit controlled write.
- TOS: Ca làm → Đăng ký is mobile-first; it lists only canonical registration-open TermWeeks and allows switching when more than one is open.
- No global navigation architecture changes are authorized.

TOS does not derive current/next week eligibility. Existing availability identity remains StaffMember + TermWeek and existing submission/history is preserved when registration closes. V1 does not add schedule automation or timed registration policy.

## PAP-485 runtime handoff amendment — Manager-finalized coverage — 2026-10-12

Founder authority PAP-485 authorizes the following additive implementation on WFM-SHIFT:

1. Add migration `0107_workforce_shift_assignment_coverage.sql` with immutable assignment coverage mode, effective local bounds, source provenance, and Manager decision provenance.
2. Preserve legacy `TEACHING_SESSIONS` assignments: tag their semantic mode as Classroom Time but leave persisted effective bounds null so the existing dynamic projection/reconciliation path remains unchanged.
3. For new operational plans accept `FULL_SHIFT`, `CLASSROOM_TIME`, or `CUSTOM_RANGE` and materialize one finalized effective range.
4. Classroom Time derives from exact eligible canonical Session/RunningClass obligations for the work date/Center/Shift, earliest start through latest end, and fails closed on missing/ineligible classroom truth.
5. Custom Range must be a non-empty HH:mm range within the ShiftTemplate; Teacher/TA plans additionally fail closed if any assigned classroom obligation falls outside it.
6. Existing assignment overlap, Week Control, access, idempotency, Learning Owner and cancellation/replacement fences remain authoritative.
7. Effective Work projection and Timekeeping consume persisted finalized coverage when present; legacy null-bound teaching-session rows retain the old dynamic path.
8. BO Manager surface exposes the three choices. TOS availability UI is unchanged and stays full-shift; TOS schedule may render effective final range.

### Team Surface Decision

`DUAL`: BO is the Manager writer; TOS is a read-only effective-range consumer. Staff does not receive a custom availability writer.

### Required PAP-485 proof

- Full Shift materializes template bounds and does not mutate Staff availability.
- Classroom Time derives canonical classroom range/provenance.
- Custom Range accepts a valid bounded interval.
- Reject outside/reversed Custom Range and Teacher/TA ranges that clip assigned classroom obligations.
- Preserve legacy `TEACHING_SESSIONS` dynamic reconciliation.
- Typecheck, focused Core/Team regression, migration portability, feature-contract verification, full repository gates, exact-head CI, and one independent exact-candidate review/waiver under current PAP governance.

No merge, shared-D1 migration, ship or Production action is part of this DEV handoff.


## PAP-548 primitive-first runtime handoff amendment — 2026-10-13

For Staff availability working data, remove Availability Window / `availabilityRegistrationOpen` from backend write admission. Keep those controls as UI/operator discovery and interaction guidance. Staff availability create/edit/submit/resubmit must continue to enforce self authorization, canonical Center+TermWeek context, optimistic version, valid in-week dates, same-Center active ShiftTemplate references, and terminal VOID protection.

Do not weaken planning-window admission for final `StaffShiftAssignment` create/cancel, finalized coverage, RunningClass responsibility, or Timekeeping facts. No new migration, lifecycle engine, policy engine, or generic UI-Contract runtime is required for this bounded cut.
