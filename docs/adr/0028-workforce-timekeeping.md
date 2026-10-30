---
title: Workforce owns actual attendance as immutable sessions
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Accepted architecture decision
---

# ADR 0028: Workforce owns actual attendance as immutable sessions

- Status: Accepted
- Date: 2026-08-21

## Context

Shift Operations now owns planned/final assignments. Actual attendance must remain separately truthful under split shifts, later assignment cancellation, concurrent self-service commands, and future policy/correction work. Loose check-in/out events or mutable assignment attendance fields would not provide that boundary.

## Decision

Workforce owns a canonical `TimekeepingSession` interval with `OPEN -> CLOSED`. One StaffMember has at most one OPEN interval globally, while multiple CLOSED intervals may share a Center-local work date. UTC instants are actual facts; work date is resolved once from the canonical Center timezone at check-in. New check-in requires immutable assignment linkage validated as ACTIVE/same staff/Center/date when created; later assignment changes do not rewrite attendance. Historical nullable linkage may remain readable, but no new unassigned session is created.

Self-service derives Staff from the authenticated principal and requires the server-side TOS/record-self authorization plus the ACTIVE assignment invariant. As of PAP-1186 (2026-10-30 Founder decision), Timekeeping CHECK_IN/CHECK_OUT does not consult the separately published Policy Center TIMEKEEPING_ELIGIBILITY toggle; that duplicate gate previously stranded authorized synthetic attendance and could strand an OPEN checkout. Historical policy versions are retained, not deleted. All identity, Center, active Staff, assignment and atomic session invariants remain fail-closed. D1 constraints/triggers and mutation-token CAS protect concurrent winners; state and success audit are atomic. Historical corrections, rounding/payroll metrics, evidence persistence, Team OS wiring, and Scheduling are deferred.

## Consequences

Shift Operations remains upstream of assignment and Timekeeping requires that approved assignment at new check-in. Actual attendance stays explainable independently of later planned-state changes. Manager correction needs a separately approved append-only provenance model rather than edits to this command surface.
