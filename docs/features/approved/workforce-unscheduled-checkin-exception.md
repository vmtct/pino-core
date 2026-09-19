---
title: Workforce Unscheduled Check-in Exception
document_type: FEATURE_SPEC
feature_id: workforce-unscheduled-checkin-exception
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved product contract for WFM-EXC
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0028-workforce-timekeeping.md
code_modules: src/modules/workforce
---

# Workforce Unscheduled Check-in Exception

## Scope classification

`WFM-EXC` is a bounded WORKFORCE capability that bridges one operational gap only: no eligible final StaffShiftAssignment -> governed exception approval -> canonical StaffShiftAssignment -> normal WFM-TIME check-in. It composes WFM-SHIFT, WFM-TIME, WFM-DUTY and PLT-ACCESS and owns no second scheduling or timekeeping authority.

## Intent

A StaffMember physically present at a Center without an eligible ACTIVE assignment may request a Manager-approved unscheduled check-in. Approval creates a normal canonical assignment with explicit exception provenance. Staff then retries the existing check-in path; every new TimekeepingSession still has a canonical assignmentId.

## Behavior

- TOS normal check-in remains unchanged when an eligible ACTIVE assignment exists.
- When Core resolves no eligible assignment for the authenticated StaffMember at the explicit Center and Center-local current work date, Staff may submit a bounded reason.
- Core derives Staff identity from AccessPrincipal and derives workDate from the canonical Center timezone at request time.
- At most one active REQUESTED exception exists for the same StaffMember + Center + workDate.
- Manager BO may review REQUESTED exceptions and approve or decline them.
- Approval atomically revalidates request/staff/Center/date/assignment state, creates a canonical StaffShiftAssignment using existing Shift Operations authority, records exception provenance, marks the request APPROVED, binds generatedAssignmentId, writes command receipt and audit, or commits nothing.
- Decline creates no assignment.
- After approval, TOS refetches canonical state and invokes normal WFM-TIME check-in with the generated ACTIVE assignment. No `checkInWithException` path exists.

## Domain Rules

1. WFM-TIME assignment-required invariant is unchanged: no new TimekeepingSession without assignmentId.
2. Staff identity is never client-selected. Center is explicit input but must pass canonical TOS access/scope checks. workDate is server-derived.
3. Request creation is allowed only when no eligible ACTIVE assignment exists for same staff/Center/workDate.
4. Duplicate REQUESTED requests for the same staff/Center/workDate fail closed, except exact idempotent replay.
5. REQUESTED may transition only to APPROVED, DECLINED, or CANCELLED. Approval/decline from any terminal state is stale/conflict.
6. Approval never writes TimekeepingSession. It creates the existing canonical `workforce_shift_assignments` row and stores provenance `UNSCHEDULED_CHECKIN_EXCEPTION` + requestId.
7. If an eligible assignment appears before approval, approval fails stale/conflict and creates no duplicate.
8. Generated assignment must be ACTIVE, same StaffMember, Center, and workDate and therefore satisfy WFM-TIME #540 without exception-specific bypass.
9. Existing Duty briefing acknowledgement and network/policy checks remain on the normal check-in path.
10. One global OPEN TimekeepingSession invariant remains unchanged.

## UX Implications

TOS `/check-in` shows `Bạn chưa có ca làm được phân công cho hôm nay` and `Yêu cầu check-in ngoài lịch` only from canonical no-eligible-assignment state. Request status is always refetched from Core. BO placement is Workforce -> Check-in Exceptions with full-page list and Notion-style right detail panel. Approval copy explicitly states it creates a canonical work assignment.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Canonical owner/module: Core Workforce.
- Canonical entity: `UnscheduledCheckInRequest` with canonical ID.
- Assignment owner remains WFM-SHIFT `StaffShiftAssignment`; Timekeeping owner remains WFM-TIME `TimekeepingSession`.
- No second assignment table, scheduler, manager timekeeping writer, or Team-owned authority.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

- Staff: authenticated TOS principal with ACTIVE linked StaffMember, self-request only.
- Manager: authenticated BO principal with `team.bo.access` and `workforce.assignment.assign` scoped to the request Center. This reuse is intentional because approval creates an assignment; no role-name check.

#### Trust Zone and Data Exposure

Staff sees own current request state only. BO sees bounded request queue/detail fields. No passwords, tokens, policy/network evidence, or private credential material enters audit.

#### Permissions

- TOS request/read: existing `staff.timekeeping.record_self` under SELF_STAFF_ONLY context.
- BO review/mutation: existing `workforce.assignment.assign` plus BO surface gate.

#### Scope

Center-scoped resource context is resolved from canonical request/Center, not browser-selected staff identity.

#### Context / Ownership Rules

Staff target derives only from AccessPrincipal. Manager mutation accepts requestId plus mutation evidence; request supplies target staff/Center/workDate.

#### UI Visibility

UI may hide actions without access, but all reads/mutations enforce Core authorization.

#### Server Enforcement

All request creation/read and Manager list/detail/approve/decline paths authorize in Core. Team only forwards authenticated requests.

#### Explicit Deny Cases

Inactive staff, wrong Center/scope, forged staff/workDate/status/generatedAssignmentId, stale request, missing permission, no BO entry, changed idempotency payload, or dependency failure deny.

### F3. Lifecycle and Time

- Lifecycle: REQUESTED -> APPROVED | DECLINED | CANCELLED.
- Staff creates REQUESTED; Manager approves/declines. CANCELLED is reserved for explicit future/self cancellation and is not required for initial Team UX.
- workDate is derived once at request boundary from canonical Center IANA timezone.
- Approval rechecks current Center-local date equals request workDate; date rollover makes request stale.
- requestedAt/approvedAt/declinedAt are UTC instants.

### F4. Mutation Safety, Idempotency, and Concurrency

- Request and approval/decline use lowercase SHA-256 idempotency key hash + request fingerprint through canonical command receipts.
- Same key/same fingerprint replays canonical result; changed payload conflicts.
- Unique active-request DB guard prevents concurrent duplicate requests.
- Approval uses a request mutation token/version predicate and D1 atomic batch. Assignment insertion, request transition, receipt and audits are all-or-nothing.
- Existing active-assignment overlap guard plus approval precondition prevents a second canonical assignment winner.

### F5. Audit and Change Provenance

Audited atomically: requested, approved, declined, and generated assignment creation. Approval audit includes requestId and generatedAssignmentId. Generated assignment row carries sourceKind/sourceId; WFM-TIME check-in audit later carries exact assignmentId. This yields request -> approval -> assignment -> TimekeepingSession lineage.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

Assignment-required check-in; self identity; Center-local workDate; canonical assignment creation; fail-closed stale/concurrency semantics; audit lineage.

#### `POLICY`

None required for F0-F5. Bounded cutoff/expiry may be future F6 policy only if a real operational need is approved.

#### `OPERATIONAL_DECISION`

Staff reason request; Manager approve/decline.

#### `DEPLOYMENT_CONFIG`

Existing D1/runtime bindings only.

### F7. Errors, Observability, and Operational Failure

Stable errors distinguish eligible assignment already exists, request already active, invalid reason, invalid Center/permission, stale request, request not found, idempotency conflict, and unavailable dependency. Request IDs remain available for diagnostics. Core unavailable fails closed in Team.

## Acceptance Criteria

- No assignment -> Staff can submit one governed request and sees canonical REQUESTED state.
- Approval creates exactly one canonical ACTIVE StaffShiftAssignment and binds it to the request in one transaction.
- Decline creates no assignment.
- Normal WFM-TIME check-in succeeds only after approval and stores the generated assignmentId.
- Duplicate/concurrent request and approval attempts have deterministic single-winner semantics.
- Assignment creation between request and approval prevents exception-generated duplicate.
- Staff inactive, wrong Center, date rollover, cancelled generated assignment, existing OPEN TimekeepingSession, stale BO detail, Core unavailable, and changed idempotency payload fail closed.
- Audit lineage proves request -> approval -> assignment -> TimekeepingSession.

## Non-goals

Shift self-registration/offering, weekly supply, ShiftTemplate CRUD, auto scheduling, payroll, leave/absence, manager timekeeping correction, generic exception framework, direct unassigned check-in, staging/production mutation, or Duty enforcement activation.

## Technical Readiness

Reuse `workforce_shift_assignments`, current ShiftTemplate model, existing command receipts, Access authorization and D1 atomic writer/audit patterns. Because ShiftAssignment requires a ShiftTemplate, approval resolves the smallest existing ACTIVE same-Center template that covers the approval local time; no magic ID or parallel exception template is introduced. If no canonical active template covers the current local time, approval fails closed instead of inventing schedule semantics.

## Related

- `docs/features/approved/workforce-timekeeping.md`
- `docs/features/approved/workforce-shift-operations.md`
- `docs/features/approved/workforce-staff-duty-lifecycle.md`
- `docs/features/approved/tos-access-control.md`
- `docs/adr/0028-workforce-timekeeping.md`
