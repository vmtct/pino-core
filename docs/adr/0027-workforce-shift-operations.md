---
title: Workforce owns canonical operational shift facts
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Accepted architecture decision
---

# ADR 0027: Workforce owns canonical operational shift facts

- Status: Accepted
- Date: 2026-08-21

## Context

PINO needs reusable shift times, weekly staff willingness, and final daily assignments before any scheduling compiler exists. Canonical TermWeek already belongs to Operating Cycle. Mixing these facts with class staffing, a future optimizer, Timekeeping, or Team OS state would create competing ownership and premature behavior.

## Decision

Workforce owns Center ShiftTemplates, StaffAvailabilitySubmissions/items, and final StaffShiftAssignments. Availability references required canonical TermWeek. Assignment retains required work date and an optional, consistency-checked TermWeek. Final assignment changes use cancellation plus a new record, never proposal/publish state or edit-in-place. D1 enforces active exact duplicates and same-day interval overlap fail-closed.

Availability is DRAFT -> SUBMITTED, with optimistic replacement while draft and no staff correction afterward in v1. Edit/submit eligibility is delegated to a mandatory narrow Policy decision port; there is no persisted LOCKED state or hard-coded cutoff.

Self-service derives StaffMember from canonical principal and uses existing self permissions. BO template/assignment commands require BO entitlement plus explicit feature permission. Material submit/assignment state changes and audit events commit atomically.

## Consequences

Future `workforce-scheduling` composes with this model and writes canonical assignments instead of owning another assignment table. Timekeeping may later reference assignments but cannot redefine them. Policy Center can later implement cutoff decisions without changing the Workforce command contract. Overnight shifts, post-submit corrections, idempotent external commands, and broader UI integration require follow-up approval.

## Amendment: governed weekly windows — 2026-09-28

The Founder-approved Week Control extension supersedes the original v1 prohibition on post-submit Staff correction. SUBMITTED may be amended/resubmitted while the canonical Availability Window is OPEN; VOIDED is terminal. Availability and assignment mutations must bind the exact observed Week Control version at their D1 write boundary so concurrent lock/publish/void cannot be bypassed. Policy resolution is CENTER override then GLOBAL default, fail-closed when unavailable.


## Amendment: primitive-first availability planning — 2026-10-13

PAP-523/PAP-548 supersedes the prior requirement that Availability Window or TermWeek registration state fence Staff availability persistence. Those controls are interaction/discovery guidance, while availability working data remains an authorized mutable planning primitive. Core still protects identity/context, optimistic concurrency, valid dates/templates, and terminal void history. `SUBMITTED` remains a Manager-visibility/audit marker rather than a Staff immutability boundary.

This amendment does not relax final StaffShiftAssignment, finalized coverage, RunningClass responsibility, Timekeeping, authorization, or other effect/history facts.
