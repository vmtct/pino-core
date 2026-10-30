---
title: Workforce Timekeeping
document_type: FEATURE_SPEC
feature_id: workforce-timekeeping
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved bounded greenfield actual-attendance decision
surfaces: pino-core
related_adrs: docs/adr/0028-workforce-timekeeping.md
code_modules: src/modules/workforce
---

# Workforce Timekeeping

## Intent and model

Core Workforce owns `TimekeepingSession` as the canonical actual-attendance fact. The relationship is `TermWeek/Availability -> StaffShiftAssignment (planned/final) -> TimekeepingSession (actual)`. New self-service check-in requires the Staff member's ACTIVE assignment for the same Center and Center-local work date; Timekeeping therefore consumes Shift Operations assignment state at the check-in boundary.

A UUIDv7 session is `OPEN` after check-in and `CLOSED` after check-out. It stores required StaffMember, Center, Center-local `work_date`, UTC `check_in_at`, nullable UTC `check_out_at`, and an immutable assignment reference. Existing historical rows may remain nullable for compatibility, but new check-in cannot create an unassigned session. One StaffMember may have only one OPEN session globally; multiple CLOSED intervals on one date are valid. CLOSED history is not edited, reopened, voided, or deleted in this slice.

## Behavior

- Self commands derive StaffMember only from the canonical principal and require an active link.
- Check-in resolves `work_date` from the canonical Center IANA timezone and fails closed when Center time is unavailable or invalid.
- Check-in requires an ACTIVE assignment owned by the same StaffMember and matching the same Center and `work_date`. Missing, cancelled, cross-staff, cross-Center, or wrong-date assignment input fails closed. Later assignment cancellation never changes attendance history.
- PAP-1186 (Founder approved 2026-10-30) retired the redundant Policy Center TIMEKEEPING_ELIGIBILITY decision from CHECK_IN/CHECK_OUT. A missing, disabled or stale legacy eligibility version cannot block otherwise-authorized attendance; no generic PolicyResolver default allow is introduced. CHECK_IN still requires active real Staff, scoped server ACL and an ACTIVE same-Staff/same-Center/same-work-date assignment. CHECK_OUT still requires own current OPEN session, active Staff, scoped ACL and strictly later instant.
- Check-out closes the exact OPEN row and must be strictly later than check-in.
- State and success audit commit atomically. Stable actions are `WORKFORCE_TIMEKEEPING_CHECKED_IN` and `WORKFORCE_TIMEKEEPING_CHECKED_OUT`.
- Own current/history reads require the existing self-view permission. No anonymous HTTP, admin writes, or Team OS transport is introduced.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Workforce owns TimekeepingSession and its Core UUIDv7 identity. StaffMember and StaffShiftAssignment are Workforce references; Center remains Center-owned and is consumed through a typed time-context adapter. There are no legacy or Notion IDs.

### F2. Access Control, Actor Context, and Trust Zone

Authenticated self-service only. Record requires `staff.timekeeping.record_self`; current/history requires `staff.timekeeping.view_self`. Target self comes exclusively from `AccessPrincipal.staffMemberId`, inactive staff is denied, and no `team.tos.access` permission or public transport is added. The original WFM-TIME v1 did not authorize BO manager operations. The Founder-approved 2026-09-06 [Workforce Timekeeping Operations supplement](workforce-timekeeping-operations.md) authorizes bounded BO manager reads, append-only CLOSED timestamp corrections, and explicit missed-checkout resolution. WFM-TIME remains the sole TimekeepingSession truth and write authority, including assignment-required new check-in; Team OS is only a facade.

### F3. Lifecycle and Time

`OPEN -> CLOSED` only. Actual instants are UTC; `work_date` is the Center-local calendar date at check-in using the Center-owned IANA timezone. Equal or earlier checkout is invalid. Assignment cancellation does not revise history.

### F4. Mutation Safety, Idempotency, and Concurrency

A D1 partial unique index enforces one OPEN session per StaffMember globally. Assignment context is revalidated by the insert trigger. Check-out is a conditional exact-row transition with a unique mutation token. Concurrent check-in/check-out losers return stable conflicts. No external retriable transport exists, so v1 adds no command receipt.

### F5. Audit and Change Provenance

Check-in/out success audit includes actor, StaffMember, Center, session, assignment, UTC instant, and work date. Insert plus audit is one D1 batch; close audit is conditional on the exact mutation token. Policy/network evidence is excluded.

### F6. Policy, Configuration, and Decision Ownership

- `INVARIANT`: identity, self-targeting, active staff, lifecycle, actual timestamps, Center-local work date, one global OPEN, required assignment consistency for new check-in, no history rewrite.
- `POLICY`: historical TIMEKEEPING_ELIGIBILITY versions remain accessible in Policy Center for audit but are NOT consulted by runtime attendance (PAP-1186). Future network/location/window/grace enforcement is deferred and requires a separately approved contract, not a hidden gate. Assignment presence and ownership/date/Center matching are invariants, not optional policy.
- `OPERATIONAL_DECISION`: staff check-in/check-out and assignment cancellation.
- `DEPLOYMENT_CONFIG`: D1/environment bindings only.

No default-allow change to the generic Policy Center resolver, no generic rules DSL, rounding, payroll, overtime, late/early, or grace semantics are implemented. Network presence remains advisory and is not a blocking attendance eligibility condition.

### F7. Errors, Observability, and Operational Failure

Stable runtime errors distinguish invalid instant, open-session conflict/missing session, assignment mismatch, Center-time unavailability, and authorization denial. Historical policy denial/unavailability error codes are no longer produced by the CHECK_IN/CHECK_OUT path after PAP-1186. Audit payloads exclude sensitive decision evidence.

## Deferred decisions

Missed checkout, wrong-timestamp correction authority, correction reasons/provenance, and append-only correction representation are governed by the approved Workforce Timekeeping Operations supplement. Void/reopen remains deferred and is not authorized. Rounding/payable duration/late/early/overtime remain future versioned calculations. IP/location is passed ephemerally only when available and is not canonical session or audit state.

## Non-goals

Notion migration, legacy mapping, Team OS wiring, public HTTP, admin correction/write, scheduling compiler, assignment creation/cancellation, payroll, rounded time, location persistence, production/shared D1 mutation, deploy, or infrastructure changes.

## Acceptance and readiness

Migration `0014`, native contracts, migration portability, module-boundary checks, focused/full tests, fresh `0001..0014`, repository verification, and independent PRE-MAIN audit must pass. Local completion does not authorize publication, merge, deployment, or Team OS integration.