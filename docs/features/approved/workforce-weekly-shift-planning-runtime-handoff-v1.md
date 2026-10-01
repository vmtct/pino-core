---
title: Workforce Weekly Shift Planning Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-weekly-shift-planning
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Workforce Weekly Shift Planning spec
parent_spec: docs/features/approved/workforce-weekly-shift-planning.md
---

# Workforce Weekly Shift Planning Runtime Handoff v1

## Purpose

Implement only the Founder-approved weekly Assistant/shift Manager planner by exposing existing canonical Workforce shift-operation facts to BO and wiring a bounded Team OS planner.

## Scope

In Core, expose a private BO weekly planning projection plus assignment create/cancel transport that delegates to the existing Workforce services. In Team OS, add `/bo/workforce` with Center/week navigation, submitted-availability versus final-assignment states, and assignment/cancellation/correction actions.

Correction is explicit cancel + linked replacement. Do not invent an atomic correction command.

## Non-goals

No Publish Week lifecycle, WeeklyPlan aggregate, TE monthly planning, CoverageDemand, staffing-policy compiler, Room/capability matching, auto-scheduling, absence/support semantics, payroll/leave, shift swap, open-shift claiming, drag/drop requirement, auth redesign, or production data mutation.

## Dependencies and prerequisites

Use current Access contracts, `workforce-staff-records`, locally integrated `workforce-shift-operations`, `operating-cycle-foundation`, and the existing TOS Workforce Core cutover schedule read. BO/Founder Cloudflare Access remains the perimeter.

## Module and ownership boundary

Workforce remains owner of ShiftTemplate, AvailabilitySubmission and StaffShiftAssignment. Access owns User/authorization. Operating Cycle owns TermWeek. Team OS is presentation/orchestration only and must not persist alternate scheduling truth or query Core persistence directly.

## Canonical model and contracts

Reuse existing ShiftTemplate, submitted AvailabilitySubmission/items and StaffShiftAssignment. Add only a bounded BO manager projection and private command transport. Read requires `workforce.plan.view`; create/cancel continues to require `workforce.assignment.assign`.

Projection may expose active Staff ID + display label, active Center Shift Templates, SUBMITTED availability for the selected period, and assignments including cancellation/correction linkage. It must not expose unrelated Staff PII.

## Persistence and migration

No migration. Do not create WeeklyPlan, ShiftOffering, CoverageDemand, schedule snapshots, duplicate assignment tables, or new assignment statuses.

## Access and trust boundary

BO requests use verified Cloudflare Access identity through the private Core binding. Core resolves canonical User and enforces BO entitlement plus permission/scope on every request. `workforce.plan.view` cannot mutate. No public Core HTTP endpoint is added.

## Lifecycle and time

No new planning lifecycle. Assignment creation is immediately final operational state. Existing Availability `DRAFT -> SUBMITTED` and Assignment `ACTIVE -> CANCELLED` semantics remain authoritative. Business dates are Center-local; lifecycle/audit timestamps are UTC.

## Mutation safety, idempotency, and concurrency

Reuse existing D1 constraints for active Staff/template, Center/TermWeek/date validity, duplicate and overlap rejection, immutable assignment history and correction linkage. Assignment create/cancel are retriable private Team-to-Core commands and therefore require `Idempotency-Key`; Core hashes the key and material request fingerprint and reuses generic `command_receipts`. State + required audit + receipt must commit atomically. Exact replay returns the original result; same-key/different-fingerprint reuse fails closed. No migration is required. Do not add a retriable multi-effect correction endpoint; correction remains two independently idempotent commands.

If cancel succeeds and replacement creation fails, preserve and surface that partial state; never fake rollback.

## Audit and provenance

Reuse existing atomic canonical assignment create/cancel audit events with canonical User attribution. Team OS must not create a competing business audit trail.

## Policy and configuration implications

No new POLICY is introduced. Manager assignment/cancellation/correction are OPERATIONAL_DECISION. Assignment history and no-parallel-truth rules are INVARIANT. Bindings/routes are DEPLOYMENT_CONFIG. Current `17:30-21:00` unsplit evening coverage is consumed as Shift Template/configuration data, not hard-coded planner behavior.

## Team Surface Decision

`APPROVED`: BO route `/bo/workforce`, desktop-first weekly grid with Center/week controls and a side panel/dialog. Staff TOS continues to use its existing availability and own-schedule surfaces. Authentication UI/perimeter is unchanged.

## Errors and observability

Render stable controlled outcomes for authorization denial, missing record, inactive Staff/template, assignment conflict, invalid context and correction partial state. Do not leak D1 errors, tokens, bindings, or unrelated Staff PII. Preserve request correlation through Core.

## Required tests

Core focused tests must cover `workforce.plan.view` read authorization and Center scope, no mutation from read permission, SUBMITTED-only availability projection, PII exclusion, create/cancel delegation with existing permissions, inactive/foreign template/Staff and duplicate/overlap fail-closed behavior, required Idempotency-Key, exact/concurrent replay convergence, changed-fingerprint conflict, one receipt/audit per canonical effect, and no public fetch exposure.

Team tests must cover BO auth boundary, weekly projection rendering, Available versus Assigned distinction, assign/cancel payloads, correction order, partial-state behavior, and no authentication-perimeter change.

## Validation commands

Core: focused Vitest, `npm run verify:feature-contracts`, `npm run verify`, then an independent exact-diff PRE-MAIN audit.

Team: repository lint/type/test/build validation plus independent exact-diff PRE-MAIN audit.

## Rollout and rollback safety

Core and Team merge/release are separate gates. Core change is additive and migration-free. Production rollout must promote exact Core support before the dependent Team artifact. Do not mutate real Staff assignments for smoke without explicit safe-fixture authority. Existing BO/TOS Cloudflare Access remains unchanged.

## Implementation stop conditions

Stop for any need to introduce Publish Week, TE monthly planning, CoverageDemand/policy compilation, Room/capability matching, new D1 schema, new assignment lifecycle/status, auto-scheduling, Staff absence/support semantics, auth redesign, or ungoverned production mutation.

## Definition of Done

BO can view submitted availability and canonical assignments by week, create/cancel/correct using existing Core facts, TOS reflects resulting final assignments through its existing schedule read, privacy/RBAC/history invariants hold, no parallel schedule truth exists, and both repositories pass governed validation and pre-main audit.

## Independent audit

A fresh reviewer compares the approved spec/handoff against the exact Core and Team diffs and tests before merge. Green CI is necessary but is not a substitute for the independent review.

## Week Control handoff amendment — 2026-09-28

Publish Week is now approved solely as the canonical Planning Window lock for one Center + TermWeek, not as a new plan lifecycle or aggregate. Assignment create/cancel and unscheduled-check-in generated assignments are write-boundary fenced by the observed Week Control version. Reopen is explicit, audited, separately authorized, versioned, idempotent, and time-bounded within the governed TermWeek. The prior handoff statements excluding Publish Week are superseded by this section.
