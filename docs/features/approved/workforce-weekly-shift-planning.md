---
title: Workforce Weekly Shift Planning
document_type: FEATURE_SPEC
feature_id: workforce-weekly-shift-planning
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved 2026-08-30 weekly shift-planning slice
surfaces: pino-core, pino-team-os
related_features:
  - workforce-shift-operations
  - workforce-staff-records
  - team-os-workforce-core-cutover
  - workforce-scheduling
---

# Workforce Weekly Shift Planning

## Intent

Provide a bounded Back Office weekly planner that turns already-submitted Staff availability into canonical final `StaffShiftAssignment` facts.

The v1 flow is:

`Staff availability -> Manager review -> final assignment -> Staff schedule`

This slice deliberately reuses the existing Workforce shift-operation model. It does not create a second schedule, weekly-plan, publication, demand, or assignment universe.

## Founder-approved decisions

1. There is no `Publish Week` lifecycle in v1. A successful Manager assignment is immediately a final operational fact.
2. V1 does not model separate `TA slot` versus `Reception slot` coverage responsibility. It schedules people into canonical Shift Templates only.
3. Teacher monthly planning is a separate future slice and is not implemented here.

The broader `workforce-scheduling` proposal remains proposal-only for TE monthly planning, CoverageDemand, Daily Coverage, absence/support resolution, and staffing-policy compilation.

## Actors and surfaces

### Staff — TOS

Staff uses the already-approved self-service flow:

- selects a canonical TermWeek;
- creates/edits own availability while DRAFT;
- submits availability;
- sees own final assignments through the existing canonical schedule read.

Staff does not self-assign a shift.

### Manager — BO

An authorized Manager can:

- select Center and week/date range;
- view active Staff relevant to the planner;
- view active Shift Templates;
- view submitted availability;
- view active and cancelled assignments;
- create a final assignment;
- cancel an assignment with reason;
- correct an assignment by cancelling the old fact and creating a replacement linked with `replacesAssignmentId`.

### Founder / authorized administrator

Shift Template administration remains a separate protected capability under `workforce.shift_template.manage`.

## Canonical authority and model

No new canonical scheduling aggregate is introduced.

V1 composes:

- `ShiftTemplate`;
- `StaffAvailabilitySubmission`;
- `StaffShiftAssignment`;
- canonical `StaffMember`;
- canonical `Center`;
- canonical `TermWeek`.

Existing lifecycle remains authoritative:

- Availability: `DRAFT -> SUBMITTED`;
- Assignment: `ACTIVE -> CANCELLED`.

Historical assignment correction never edits the old assignment in place. The old assignment is cancelled and a new assignment may reference it through `replacesAssignmentId`.

Submitted availability is planning input, not assignment authority. Manager may assign only through the canonical assignment command.

## Manager weekly projection

Core should expose a bounded BO read projection sufficient for one Center/date range.

The projection may contain:

- active Staff identity needed for scheduling: canonical Staff ID + display label only;
- active Shift Templates for the Center;
- SUBMITTED availability/items intersecting the selected canonical TermWeek/date range;
- assignments in the date range, including ACTIVE/CANCELLED status and correction linkage.

The projection must not expose Staff DOB, mobile, government ID, legal address, private documents, or unrelated HR/profile data.

DRAFT availability from other Staff is not Manager planning input in v1 and should not be surfaced as submitted willingness.

## Manager mutations

Core should expose private BO commands that delegate to the existing Workforce shift-operation service:

- create assignment;
- cancel assignment;
- correction as explicit cancel + create replacement orchestration unless/until a separately approved atomic correction command exists.

V1 must not create a new assignment table, status model, or schedule snapshot.

### Correction partial state

Because the existing canonical lifecycle is two commands, UI must represent partial completion truthfully.

If cancellation succeeds and replacement creation fails:

- the old assignment remains CANCELLED;
- no replacement is implied;
- BO reports that the old shift was cancelled but the replacement was not created;
- the operator may retry creation intentionally.

Do not fake rollback or silently resurrect the cancelled fact.

## BO UX contract

Primary route:

`/bo/workforce`

Primary view:

`Lịch ca tuần`

Required controls:

- Center selector;
- previous/current/next week navigation;
- Staff-by-day grid;
- explicit visual distinction between submitted availability and final assignment;
- side panel/dialog for assignment details and commands.

A cell may show:

- Available — Staff submitted willingness for that shift/date;
- Assigned — final canonical assignment exists;
- both states when availability preceded assignment;
- no state when neither exists.

V1 does not require drag/drop.

## Authorization

Protected BO entry still requires `team.bo.access`.

Planner read requires:

`workforce.plan.view`

Assignment create/cancel/correction requires:

`workforce.assignment.assign`

Shift Template administration remains:

`workforce.shift_template.manage`

Permission and Center scope are enforced server-side in Core. Client visibility is not an authorization boundary.

`workforce.plan.view` must not imply mutation.

## Platform Foundations Review

### F1 — Authority and identity

Core Workforce remains the authority for ShiftTemplate, AvailabilitySubmission and StaffShiftAssignment. Team OS is presentation/orchestration only. No email, username, Notion ID or display label becomes identity.

No parallel WeeklyPlan or schedule truth is added.

### F2 — Access and trust

The manager surface is BO-only, through the private Core service binding and verified Cloudflare Access identity. Core resolves canonical User and permissions/scopes for every protected request.

No public HTTP endpoint is introduced.

### F3 — Lifecycle and time

No new planning lifecycle exists in v1. Assignment creation is immediately final operational state. Assignment correction preserves `ACTIVE -> CANCELLED` history.

Business dates remain Center-local `YYYY-MM-DD`; audit/lifecycle timestamps remain UTC.

### F4 — Mutation safety and concurrency

Reuse existing D1 invariants for:

- active Staff requirement;
- active same-Center Shift Template;
- valid optional TermWeek/date containment;
- duplicate assignment rejection;
- overlap rejection;
- immutable historical assignment fields;
- valid correction linkage.

No silent last-write-wins mutation of an existing assignment is added.

Because BO mutation crosses a retriable Team-to-Core boundary, assignment create and cancel require an opaque `Idempotency-Key`. The Core transport hashes the key and a deterministic material-request fingerprint; canonical assignment state, required audit event, and generic `command_receipts` evidence commit in one D1 batch. Exact replay returns the original assignment result; reuse of the same key with different material input fails closed. Existing `command_receipts` persistence is reused, so no migration is required.

### F5 — Audit and provenance

Reuse existing atomic canonical assignment create/cancel audit events and actor attribution.

Team OS must not create a competing business audit trail.

### F6 — Policy/configuration/decision ownership

INVARIANT:

- submitted availability != final assignment;
- assignment history is immutable except lifecycle cancellation;
- Staff Shift != Student Session;
- no parallel schedule truth.

OPERATIONAL_DECISION:

- Manager assignment/cancellation/correction;
- Shift Template status/creation through its existing governed capability.

DEPLOYMENT_CONFIG:

- Cloudflare bindings, routes, environment configuration.

POLICY is not introduced by this v1 slice.

The current `17:30-21:00` unsplit evening shift is consumed as current Shift Template/configuration data and is not hard-coded into planner behavior.

### F7 — Errors and operational failure

BO must render controlled outcomes for forbidden access, missing records, inactive Staff/template, overlap/duplicate conflict, invalid context, and partial correction.

Raw D1 errors, tokens, private Staff data, and internal binding details must not leak.

## Acceptance criteria

- Manager can view submitted Staff availability for an authorized Center/week.
- Manager can view canonical final assignments for the same range.
- Manager can create a final assignment through Core.
- Manager can cancel an assignment with reason.
- Manager can perform correction using cancel + linked replacement and sees safe partial-state messaging if replacement fails.
- Inactive Staff cannot receive a new assignment.
- Inactive or foreign-Center Shift Templates cannot be used.
- Duplicate/overlapping assignments fail closed.
- Create/cancel exact retries and concurrent duplicate delivery converge to one canonical effect, one audit event, and one command receipt.
- Reusing an Idempotency-Key with changed assignment material fails closed.
- BO read scope does not expose unrelated Staff PII.
- `workforce.plan.view` cannot mutate.
- Center-scoped authority cannot operate another Center.
- TOS own schedule reflects new canonical assignments through its existing read path.
- No Notion fallback exists.
- No new D1 migration or parallel schedule store is introduced.
- Feature-contract verifier, focused tests, full repository verify, independent pre-main audit and governed rollout gates pass before merge/release.

## Explicit non-goals

- Publish Week / weekly plan aggregate or snapshot;
- TE monthly planning;
- Teacher-to-RunningClass recurring commitments;
- CoverageDemand compiler;
- automatic Staff recommendation or optimization;
- `PA-ACA` versus `PA-Reception` demand sufficiency;
- Room-aware staffing;
- minimum staffing warnings;
- StaffCapability matching;
- Staff Absence;
- Request TA Support;
- leave entitlement;
- payroll/compensation;
- shift swap;
- open-shift claiming;
- drag/drop planner;
- production data mutation as part of the implementation PR.

## Rollout boundary

Implementation and production promotion are separate gates.

The Core slice should be additive and migration-free. Team BO may be deployed only after the exact production Core artifact exposes the required private manager contract. Existing TOS/BO Cloudflare Access perimeter remains unchanged.

## Founder-approved Week Control amendment — 2026-09-28

This amendment supersedes the earlier exclusion of Publish Week. Publish Week is a bounded Week Control lock on assignment create/cancel for one canonical Center + TermWeek; it does not create a WeeklyPlan aggregate or snapshot and does not change assignment ACTIVE -> CANCELLED history. A separately permissioned bounded reopen may temporarily restore edits no later than TermWeek end.

Planning mutations, including assignments generated by an approved unscheduled check-in exception, must obey the same resolved Planning Window and atomically bind the observed Week Control version. A concurrent publish/lock must cause the losing write to fail closed. GLOBAL Planning Window policy supports a CENTER override and missing configuration fails closed.

## Founder amendment ? 2026-10-26

The approved [PAP-901 global week and Center Shift Plan amendment](../../handoffs/PAP-901-global-weeks-local.md) supersedes conflicting Center-only time and progressive availability mutation assumptions for this bounded backend slice. Existing CENTER Delivery semantics remain unchanged.
