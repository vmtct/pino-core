---
title: Workforce Timekeeping Operations
document_type: FEATURE_SPEC
feature_id: workforce-timekeeping
feature_kind: EXPERIENCE_SLICE
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved WFM-TIME-BO F0-F6 family contract on 2026-09-06
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0028-workforce-timekeeping.md, docs/adr/0027-workforce-shift-operations.md, docs/adr/0040-first-party-staff-password-authentication.md
code_modules: src/modules/workforce, src/transport/bo
---

# Workforce Timekeeping Operations

## Scope classification

WFM-TIME-BO is the historical delivery-family label for a supplemental WORKFORCE experience slice under canonical WFM-TIME, coordinated by PRJ-WFM. It is not a separate registered feature authority on current main. The Founder instruction above is reconciled here before runtime implementation. F0-MANAGER-READ, F2-CORRECTION-AUTHORITY, F4-MISSED-CHECKOUT and F5-SAFE-ANOMALIES are approved implementation packets under the Founder-approved family contract. Migrated implementation authority comes from the current Jira Job plus applicable Directives; live branch/worktree/PR/process facts are coordination evidence. Branch-local registration never grants execution authority by itself.

## Intent

Give authorized BO managers a bounded view of actual Staff attendance and a narrow append-only correction path for CLOSED attendance. WFM-TIME remains the sole canonical authority for TimekeepingSession and its writes. This slice creates no second timekeeping authority, aggregate, or attendance store. WFM-PLAN consumes the same Workforce StaffShiftAssignment facts; WFM-DUTY remains the separate checkout exception authority.

## Behavior

Require one canonical Center and either one workDate or an inclusive startDate/endDate range. Optional filters are staffMemberId and status OPEN|CLOSED. Reject conflicting date forms, invalid calendar dates, reversed ranges, and unsupported statuses. Bound ranges to 31 inclusive dates and pages to 100 rows maximum (default 50); these are technical query safeguards, not attendance policy. Use deterministic checkInAt descending, id descending pagination and reauthorize each page. Scope all queries before fetching rows; do not fetch all Centers then filter in memory.

Return only session id, StaffMember id/display label, Center id, workDate, assignmentId, bounded assignment summary, checkInAt, checkOutAt, status, and calculated durationSeconds for CLOSED intervals. OPEN duration is null, never a running or payable estimate. CLOSED duration is exact elapsed UTC seconds, without rounding or payroll meaning. Retain historical attendance for inactive Staff and inactive Centers when authorized; current Staff employment does not rewrite attendance.

Assignment summary contains canonical assignment id, shiftTemplateId, workDate, status, and replacesAssignmentId. Any template display label/local times must be explicitly current template metadata, not a historical snapshot. Historical null assignment remains visible as null. A non-null but unavailable or inconsistent assignment must never be replaced by an invented match.

Canonical assignment cancellation/correction provenance may be summarized using cancelledAt and replacesAssignmentId. Do not infer an assignment exception/override from cancellation or missing linkage. No dedicated assignment-exception provenance exists in the inspected StaffShiftAssignment contract, so omit that optional summary until canonical evidence exists. Do not repurpose WFM-DUTY checkout exceptions as assignment exceptions. Free-text cancellation reasons and approval/auth evidence are excluded from F0.

Optional anomaly flags are limited to directly provable missing historical assignment or unavailable referenced assignment; omit flags when not safely derivable. No late, early, overtime, missed-checkout threshold, absence, policy-compliance, or payroll inference is approved.

## Domain Rules

F0 performs no mutation. F2 may append `TimekeepingCorrection` for CLOSED sessions only. F4 may close one exact OPEN session with explicit checkout timestamp, mandatory reason, CAS, idempotency and audit; it never mutates Duty exception state or invents checkout time. New WFM-TIME check-in still requires an ACTIVE same-Staff/same-Center/same-workDate assignment. Later cancellation never changes attendance truth.

## UX Implications

BO Workforce may consume this read contract with Center/date/Staff/status filters. Display actual elapsed duration only for CLOSED rows and explicit historical missing linkage. App presentation is not authorization. This Core handoff does not implement Team UI or F1+.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core Workforce owns TimekeepingSession, StaffMember, and StaffShiftAssignment UUIDv7 identities. This read projection owns no new identity or persistence. Center identity belongs to Center and is consumed through typed contracts if metadata is needed. Workforce-owned repositories may compose their own records; cross-module table access and persistence imports are prohibited. Labels are display data only.

### F2. Access Control, Actor Context, and Trust Zone

Actors are ACTIVE canonical Users with BO entitlement and explicit manager-read authority; no Manager role-name checks or mandatory StaffMember link for BO. Register `staff.timekeeping.view` as the stable BO read permission and `staff.timekeeping.correct` as the bounded BO mutation permission; both use GLOBAL/CENTER scope and no role-name checks. Existing `staff.timekeeping.view_self` is TOS/self-only; `workforce.plan.view` grants planning, not actual attendance access, and neither is widened.

Every private BO request must resolve current Core principal and enforce both `team.bo.access` and `staff.timekeeping.view` against the same requested Center. Both grants must cover that Center. Deny missing/invalid auth, inactive User, missing/revoked/expired entitlement or feature grant, foreign Center, PATH/RUNNING_CLASS-only grants, TOS/public ingress, and client-forged roles/surface claims. Scoped BO entry alone never widens feature authority. Reuse current private BO authentication composition under ADR 0040; no auth redesign or legacy bypass.

Projection excludes policy evidence, raw IP/network data, secrets/tokens/credential proofs, payroll semantics, Staff contact/HR/documents, and unrelated source payloads. UI visibility follows effective access but server authorization is mandatory on every read.

### F3. Lifecycle and Time

No lifecycle transition. OPEN/CLOSED, UTC instants, and stored Center-local workDate come directly from WFM-TIME. Query historical workDate without recalculating it using a changed timezone. Duration uses CLOSED endpoints only. Pagination is a live read, not a historical snapshot: concurrent checkout may change subsequent results; refresh starts a fresh view. No hard deletion or historical normalization.

### F4. Mutation Safety, Idempotency, and Concurrency

F0 is read-only. F2 uses append-only `TimekeepingCorrection`, mandatory idempotency receipts, stale lineage fencing, DB-enforced single-successor concurrency, and atomic correction + audit + receipt. Preserve every existing D1 check-in/checkout and assignment constraint. Parameterized bounded reads and deterministic pagination are required. A read must not trigger repair, seed, assignment creation, policy activation, or checkout. Ordinary canonical Access registry synchronization remains owned by Access.

### F5. Audit and Change Provenance

F0 adds no per-read business audit. F2 emits `WORKFORCE_TIMEKEEPING_CORRECTION_CREATED` for each successfully appended correction and retains manager/reason/lineage provenance without changing raw attendance. Existing WFM-TIME check-in/out and WFM-PLAN assignment audit remains intact. Access permission synchronization uses its existing ACCESS_PERMISSION_REGISTRY_CHANGED contract where applicable. Only canonical bounded assignment linkage/cancellation metadata is projected; no inferred approval, no copied raw audit payload, no private reason/auth evidence.

### F6. Policy, Configuration, and Decision Ownership

- INVARIANT: single attendance authority, assignment-required new check-in, bounded private read, scoped authorization, privacy, immutable history, exact CLOSED elapsed duration.
- POLICY: none introduced, resolved, exposed, or activated. Existing Timekeeping eligibility remains its owning contract; this view cannot infer compliance or configure policy.
- OPERATIONAL_DECISION: existing check-in/out, assignments and cancellation remain owned by WFM-TIME/Workforce assignment services; checkout exception orchestration remains WFM-DUTY. F0 makes none.
- DEPLOYMENT_CONFIG: existing service/D1 bindings; query/page caps are technical resource safeguards, not Founder-configurable business policy. No new binding or environment variable.

### F7. Errors, Observability, and Operational Failure

Reuse controlled validation, forbidden, not-found and dependency/internal failure conventions. Return an empty successful page only for a valid authorized query with no sessions, not for failed storage. Missing historical assignment is bounded null metadata, while storage failure is an error, not invented empty history. Suppress raw D1 responses, stack traces, credentials, IP/network evidence and Staff PII. Preserve established request correlation and sanitized private diagnostics. No external dependency or new health endpoint.

## Acceptance Criteria

Tests prove filters/range bounds/pagination, GLOBAL and matching CENTER access, cross-Center and all explicit deny cases, revoked current grants, Staff privacy, OPEN null duration and CLOSED exact duration, inactive Staff historical visibility, null legacy assignment, cancellation preserving attendance, no unsafe anomaly inference, no mutation/public route, and unchanged assignment-required check-in regressions.

## Non-goals

F5+ anomalies/composed acceptance, assignment-link correction, void/reopen, approval workflow, exports, payroll, attendance-policy compliance, WFM-DUTY exception redesign, network evidence, merge, audit execution, shared/production state, deployment.

## Technical Readiness

Registered F0 handoff: `docs/features/approved/workforce-timekeeping-operations-f0-manager-read-runtime-handoff-v1.md`. Registered F2 handoff: `docs/features/approved/workforce-timekeeping-operations-f2-correction-authority-runtime-handoff-v1.md`. Registered F4 handoff: `docs/features/approved/workforce-timekeeping-operations-f4-missed-checkout-runtime-handoff-v1.md`. Dependencies: workforce-timekeeping, workforce-weekly-shift-planning, workforce-staff-records, tos-access-control and center-identity. F0-MANAGER-READ, F2-CORRECTION-AUTHORITY, Core F4-MISSED-CHECKOUT and F5-SAFE-ANOMALIES are implemented locally. F2 adds append-only migration 0082; F4 adds no migration and preserves WFM-DUTY ownership. F6 composed acceptance is implemented locally; the family is complete for Engineering handoff through PRE-INDEPENDENT-AUDIT. Further runtime work requires exact entry/care gates to pass. Stop if canonical remote governance cannot recognize the new branch-local slice.