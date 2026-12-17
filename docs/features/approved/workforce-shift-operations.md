---
title: Workforce Shift Operations
document_type: FEATURE_SPEC
feature_id: workforce-shift-operations
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved greenfield Workforce operational shift decision
surfaces: pino-core
related_adrs: docs/adr/0027-workforce-shift-operations.md
code_modules: src/modules/workforce
---

# Workforce Shift Operations

## Intent

Own the bounded greenfield operational facts needed to define reusable Center shifts, let active staff submit weekly willingness to work, and record final staff assignments. Future scheduling composes with these facts and writes the same assignment model; it does not create a second assignment universe.

## Behavior and canonical model

- `ShiftTemplate` is a Center-scoped UUIDv7 operational time template with a stable per-Center code, label, local start/end, `ACTIVE | INACTIVE`, and timestamps. V1 is same-day only and rejects `end <= start`.
- `StaffAvailabilitySubmission` is unique per StaffMember + canonical TermWeek. It is `DRAFT -> SUBMITTED`; DRAFT items can be atomically replaced under optimistic version control, while SUBMITTED is immutable to staff.
- Availability items are only `(work_date, shift_template_id)` willingness facts. Omission means not offered as available.
- `StaffShiftAssignment` is a UUIDv7 final operational fact. It records StaffMember, Center, date, ShiftTemplate, optional TermWeek, `ACTIVE | CANCELLED`, assigning/cancelling User attribution, timestamps/reason, and an optional self-referential correction link.
- Assignment correction never edits an old active fact in place: cancel it, then create a new active fact which may reference the cancelled record.

No anonymous/public HTTP transport or Team OS integration is included.

## Domain rules

- Workforce does not own a Week table. Availability requires canonical `term_week_id`.
- Assignment always has `work_date`; `term_week_id` is optional so non-term operations remain representable. When present, Center and inclusive date containment must match.
- Availability item dates lie within the submission TermWeek. Templates must be active and in the same Center at item replacement time.
- Only active linked StaffMembers use self-service. The principal determines StaffMember identity; no self-service command accepts a target StaffMember.
- ACTIVE assignment exact duplicates and same-date interval overlaps for one StaffMember are rejected inside D1.
- Deactivation prevents future use of a ShiftTemplate but does not rewrite historical availability or assignments.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

`src/modules/workforce` owns ShiftTemplate, AvailabilitySubmission/items, and StaffShiftAssignment. All aggregate IDs are Core UUIDv7. Center, StaffMember, User, and TermWeek remain references to their canonical owners. Workforce consumes a TermWeek context contract and does not import Operating Cycle persistence. Codes, dates, labels, and legacy/Notion values are not identity; there is no import or mapping.

### F2. Access Control, Actor Context, and Trust Zone

Contracts are authenticated internal/TOS or BO only. Self availability requires `workforce.availability.submit`; own final schedule requires `staff.schedule.view_self`; both use target-self context derived exclusively from `AccessPrincipal.staffMemberId` and active Staff proof. ShiftTemplate administration requires `team.bo.access` plus `workforce.shift_template.manage`. Assignment administration requires `team.bo.access` plus existing `workforce.assignment.assign`, scoped to Center. No `team.tos.access`, wildcard permission, anonymous endpoint, or client-selected self target exists.

### F3. Lifecycle and Time

ShiftTemplate is ACTIVE/INACTIVE. Availability is DRAFT -> SUBMITTED only; no persisted LOCKED, reopen, supersede, delete, or post-submit staff correction. Assignment is ACTIVE -> CANCELLED, retaining immutable operational history. `work_date` and template times are Center-local calendar values; audit and lifecycle timestamps are UTC instants. Overnight semantics are deferred.

### F4. Mutation Safety, Idempotency, and Concurrency

D1 uniqueness, checks, partial indexes, triggers, and atomic batches enforce Center/TermWeek/date/template context, one submission per StaffMember+TermWeek, optimistic availability versions, immutable submission, assignment duplicate/overlap prevention, and valid correction links. Creates are not exposed through a retriable external transport, so v1 adds no command receipt; callers receive stable conflict outcomes. Future retriable transport must add an idempotency contract before exposure.

### F5. Audit and Change Provenance

Availability submit and assignment create/cancel emit existing `audit_events` entries with canonical User actor and target attribution. State and audit commit in the same D1 batch; conditional audit statements ensure a failed stale/cancel transition cannot emit a success event. ShiftTemplate changes remain protected internal operations but are not asserted as a complete Team OS audit integration in this slice.

### F6. Policy, Configuration, and Decision Ownership

- `INVARIANT`: identity, Center scoping, same-day positive interval, required availability TermWeek, optional assignment TermWeek consistency, lifecycle limits, self targeting, and active assignment non-overlap.
- `POLICY`: availability edit/submit eligibility and cutoff. Workforce invokes a narrow decision port with Center, StaffMember, TermWeek, action, and current instant. Denial/unavailability fails closed. Policy Center owns the future governed decision; no Saturday/Sunday constant or rules DSL is embedded.
- `OPERATIONAL_DECISION`: template creation/status, availability item selection/submit, assignment/cancellation/correction.
- `DEPLOYMENT_CONFIG`: D1/environment bindings only; they do not affect business eligibility.

### F7. Errors, Observability, and Operational Failure

Stable errors distinguish invalid input, stale availability version, immutable submission, policy denial, authorization denial, missing resources, and operational conflicts. DB messages are mapped at the service boundary for load-bearing conflicts. Existing request/audit correlation applies; sensitive payloads and generic free-form audit data are excluded.

## Acceptance criteria

Migration `0013` and native contracts prove UUIDv7, Center scope, template uniqueness/status/time, required weekly availability, optimistic replacement, containment, policy denial, active-staff/self targeting, immutable submission, optional assignment week consistency, duplicate/overlap rejection, cancellation/correction history, actor attribution, self schedule isolation, BO boundaries, atomic audit, portability, module boundaries, fresh migrations, and full verification.

## Non-goals

Notion or legacy migration, Team OS wiring, Timekeeping, teaching/class assignment, CoverageDemand, demand logic, automatic scheduling/optimization, payroll/leave, preference/ranking, absence/reason models, publish state, policy engine/DSL, overnight shifts, production mutation, or `pino-team-os` changes.

## Technical readiness

Center, Workforce identity, Access domain contracts, and Operating Cycle are locally available. Policy Center runtime is not locally integrated, so self-service mutation remains explicitly behind the injected fail-closed policy gate and Team OS integration is not claimed. This bounded Core runtime is locally integrated when all repository validation and independent PRE-MAIN review pass.

## Related

- `workforce-shift-operations-runtime-handoff-v1.md`
- `../proposals/workforce-scheduling.md`
- `../../platform-foundations.md`
- `../../team-surface-access-control-v1.md`
- `../../adr/0027-workforce-shift-operations.md`

## Founder-approved Week Control amendment — 2026-09-28

This amendment supersedes the v1 statements above that make SUBMITTED availability Staff-immutable or exclude post-submit correction. A SUBMITTED availability remains editable and may be resubmitted while the canonical Availability Window is OPEN; a governed VOIDED projection is terminal and may never be resurrected. Availability writes are fenced atomically against both a concurrent void and a concurrent Week Control version change.

Availability Window policy resolves a GLOBAL default with optional CENTER override and fails closed when configuration is unavailable. Manual lock/reopen uses distinct Center-scoped permissions, optimistic control versioning, bounded reopen expiry, audit, and idempotent command receipts. These Week Control decisions are operational gates, not a second availability aggregate.


## Founder-approved TermWeek Availability Registration Control amendment — 2026-10-02

This amendment adds an explicit Workforce operational control for whether a canonical TermWeek is accepting Staff availability registration. BO presents the control on the TermWeek row as **Mở đăng ký ca**, but Operating Cycle remains the neutral owner of TermWeek identity/date/rhythm and receives no lifecycle/status field. Workforce stores the decision per canonical Center + TermWeek in Week Control.

availabilityRegistrationOpen=false is the default and means the TermWeek is not discoverable as an availability-registration choice in TOS and Staff availability EDIT/SUBMIT mutations fail closed. availabilityRegistrationOpen=true makes the TermWeek discoverable in TOS; multiple TermWeeks may be open concurrently. TOS must use the canonical open-registration projection and must not infer current week, next week, ordinal + 1, or date + 7 days.

The explicit registration control is a prerequisite, not a bypass. Existing Availability Window policy/manual lock remains an additional gate. A TermWeek can therefore be registration-enabled yet temporarily policy-locked; its Staff mutation still fails closed. Closing registration preserves existing draft/submitted/history facts and Manager reads, but removes the week from TOS registration discovery and prevents further Staff writes.

Opening/closing registration is an audited, idempotent BO operational decision using optimistic Week Control versioning. Existing directional Week Control permissions remain authoritative: opening requires workforce.availability.reopen; closing requires workforce.availability.lock. Every Staff availability mutation must atomically prove the observed Week Control version so a concurrent registration close cannot commit a stale write.

V1 intentionally adds no opensAt/closesAt, deadline, reminder, minimum/maximum selection, auto-open, auto-assignment, or new policy DSL. Those remain later policy/workflow layers.

## Founder-approved Manager-finalized coverage amendment — 2026-10-12 (PAP-485)

ADR `0041-workforce-manager-finalized-shift-coverage.md` extends this feature with explicit final-assignment coverage while preserving availability as whole-shift willingness.

Canonical rules:

- Staff availability remains exactly `(work_date, shift_template_id)`. TOS registration never asks Staff for a custom start/end.
- Manager finalization owns `FULL_SHIFT | CLASSROOM_TIME | CUSTOM_RANGE` on `StaffShiftAssignment`.
- `FULL_SHIFT` materializes the ShiftTemplate bounds.
- `CLASSROOM_TIME` materializes one contiguous earliest-start → latest-end range from the exact eligible assigned Session/RunningClass obligations and retains derivation provenance.
- `CUSTOM_RANGE` materializes Manager-selected bounds wholly inside the ShiftTemplate. For Teacher/TA it must contain every assigned classroom obligation; Front Desk has no classroom constraint.
- Explicit finalized coverage is immutable. Any correction uses existing cancel + replacement semantics.
- Legacy `time_basis=TEACHING_SESSIONS` remains compatibility-only and retains its dynamic effective-window/reconciliation behavior; existing history is not silently reinterpreted.
- Timekeeping/Duty/planning may consume finalized effective coverage but cannot write a second coverage authority. Session/RunningClass and immutable Session Space remain their existing canonical authorities.

### Team Surface Decision

`DUAL`:

- **BO**: Workforce Planning exposes Manager-only Full Shift / Classroom Time / Custom Range finalization, with Custom start/end inputs and fail-closed classroom coverage validation.
- **TOS**: Staff registration remains whole-shift. After finalization, Staff schedule/duty context may display the actual effective assigned range.

This amendment supersedes the original F0 statement that Team OS integration/class semantics are deferred only for this bounded capability. It does not authorize broader scheduling automation, generic task management, payroll/leave, or Production action.


## Founder-approved PAP-523 primitive-first amendment — 2026-10-13 (PAP-548)

This amendment supersedes the earlier statements that make Availability Window state or TermWeek `availabilityRegistrationOpen` a backend write-admission requirement for Staff availability working data. Availability working data is a reversible planning **PRIMITIVE**: an authorized Staff member may create, edit, submit, and resubmit structurally safe availability regardless of the current UI/operator window state.

Availability Window and **Mở đăng ký ca** remain valid surface/operator controls for discovery, prompts, and normal interaction sequencing. They do not create a second canonical lifecycle and do not fence persistence. Core continues to enforce the physics that remain necessary without the UI: canonical Staff/Center/TermWeek ownership, active Staff authorization, one StaffMember+TermWeek aggregate, optimistic versioning, date containment, same-Center active ShiftTemplate references, and terminal VOID history.

`SUBMITTED` remains a meaningful projection marker for Manager planning visibility and submit audit, but it is not a Staff edit lock. VOID remains terminal. Final `StaffShiftAssignment`, Manager-finalized coverage, RunningClass responsibility, and Timekeeping/effect history remain strict FACT boundaries and are not relaxed by this amendment.

## Founder amendment ? 2026-10-26

The approved [PAP-901 global week and Center Shift Plan amendment](../../handoffs/PAP-901-global-weeks-local.md) supersedes conflicting Center-only time and progressive availability mutation assumptions for this bounded backend slice. Existing CENTER Delivery semantics remain unchanged.

## GLOBAL template amendment — Founder 2026-11-03, PAP-1064 / PAP-1235 / PAP-1198

ADR 0042 supersedes Center-only template scope and BO template management above.
F1: Workforce owns the same UUID/table; explicit GLOBAL has null Center, CENTER
requires a canonical Center. No fake Center or copies. F2: HO active Founder plus
existing GLOBAL action permission; BO ACTIVE GLOBAL union own Center reads only,
server-denied template mutations; no cross-Center assignment authority. F3: scope,
Center and creation identity immutable; ACTIVE/INACTIVE, no destructive deletion;
referenced bounds protected for all assignment and availability history. F4:
Founder policy B forbids matching GLOBAL/CENTER codes including INACTIVE and code
edits, enforced by serialized SQL INSERT/UPDATE guards and global unique index;
different Centers retain their independent code namespaces. Existing exact trimmed
case-sensitive semantics, CAS and idempotency/replay remain. F5: atomic actor audit,
subject-specific HO history (latest 100) and true usage counts. F6: scope/uniqueness/
history are invariants, metadata and status edits are operational decisions, no
new policy hierarchy. F7: malformed scope/Center 400, authorization 403, missing
Center 404, duplicate/stale/referenced-time/replay conflict 409. Never return a
successful mutation before durable state, receipt and audit commit.

Migration 0163 preserves original IDs/columns and all child facts with exact-copy
and FK assertions. Core/HO/BO consumers change together; assignment visibility and
publish semantics are unchanged. No new template management in TOS. Source/CI is
separate from merge, Staging rehearsal/deployment/E2E and manual Production release.


## Founder amendment — 2026-12-17 (PAP-2910 / PAP-2911)

Multiple distinct Staff may have ACTIVE TEACHER responsibilities on the same
eligible RunningClass occurrence, Center and date, including the same shift.
The role fact stays keyed by ShiftAssignment, role and RunningClass; no change
to uniqueness of Shift Leader, Staff overlap, coverage, authority, audit,
cancellation, idempotency or SessionLearningOwner. Legacy Session lineage
bridges only within its own ShiftAssignment, never across staff.
