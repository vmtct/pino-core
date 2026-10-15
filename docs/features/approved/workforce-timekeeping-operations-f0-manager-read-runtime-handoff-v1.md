---
title: Workforce Timekeeping Operations F0 Manager Read Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved F0 manager read instruction reconciled on 2026-09-06
parent_spec: docs/features/approved/workforce-timekeeping-operations.md
---

# Workforce Timekeeping Operations F0 Manager Read Runtime Handoff v1

## Purpose

Implement WFM-TIME-BO/F0-MANAGER-READ only within the current Jira Job and applicable Directives for the assigned WFM scope; live branch/worktree/PR/process facts must show no duplicate source ownership before material edits.

## Scope

Add a typed Workforce manager list query and private BO GET contract using existing BO transport conventions. Require centerId and workDate or startDate/endDate; support staffMemberId, OPEN|CLOSED, a maximum 31-day inclusive range and deterministic cursor pagination (default 50, maximum 100). Return the parent spec's explicit allowlisted projection. Reauthorize the requested Center for every page. No unbounded detail, export, global scan, or mutation endpoint.

## Non-goals

No F1+, Team UI, session/assignment mutation, corrections, payroll, policy/network evidence, checkout exception workflow, auth redesign, second timekeeping authority, merge, deployment or shared-state mutation.

## Dependencies and prerequisites

Reuse workforce-timekeeping, workforce-weekly-shift-planning, workforce-staff-records, tos-access-control and center-identity contracts present in this branch. Read their registered handoffs and relevant migrations/tests before runtime work. Governance registration is preparatory; branch-local readiness alone never grants authority. Before material edits, inspect exact current main, candidate/worktree cleanliness, dependency movement, active PR/process ownership, and the Jira Job/Directives. If those facts are ambiguous or show duplicate source ownership, stop and report the exact blocker without inventing or bypassing authority.

## Module and ownership boundary

Workforce service/repository contracts compose Workforce-owned session, Staff identity and assignment facts. WFM-TIME retains all actual-attendance authority; WFM-PLAN uses the same StaffShiftAssignment; WFM-DUTY remains checkout exception authority. Center metadata, if needed, uses Center-owned typed application contracts. BO transport validates/authenticates and invokes the service; no cross-module persistence shortcuts.

## Persistence and migration

No migration, table, column, backfill or snapshot. Add parameterized bounded reads over existing Workforce persistence using explicit columns. Inspect existing indexes and preserve deterministic ordering. Do not modify immutable history, nullable legacy rows, assignment-required insert triggers, or existing checkout CAS. Register the permission through the existing typed Access registry/synchronization contract, without manual grants or seed data.

## Access and trust boundary

Register `staff.timekeeping.view`, read, BO, GLOBAL/CENTER, following existing staff.timekeeping naming. Add the owning permission to the canonical Access spec/registry rather than checking ad-hoc strings. Require current Core authorization for both BO entry and this permission at the same Center before reading data. Keep self-view and planning grants separate. Use existing trusted private BO authentication paths under ADR 0040. Never add the contract to public fetch routing or accept caller principal/role claims as authority.

## Lifecycle and time

Project stored workDate and UTC instants unchanged. OPEN durationSeconds is null; CLOSED is exact elapsed UTC seconds without rounding. Include historical rows for inactive Staff. Null historical assignment is allowed in reads only. Assignment summary and optional anomaly/provenance follow the parent allowlist; no invented exception model. Canonical assignment cancellation does not cancel actual attendance. Live pagination is not a snapshot.

## Mutation safety, idempotency, and concurrency

Read-only; no business command receipts, state transitions, repairs or new transactions. Concurrent checkout may change live results; deterministic ordering and bounded cursor queries must remain safe. Reuse and regression-test existing write invariants, including assignment-required new check-in.

## Audit and provenance

No per-read business audit or attendance mutation event. Preserve existing attendance/assignment audits. Access registry sync retains its governed audit. Omit private reasons and any policy, network, credential or approval evidence. No dedicated assignment exception contract exists in inspected StaffShiftAssignment, so omit that optional summary; cancellation/replacement linkage is not an exception approval.

## Policy and configuration implications

No POLICY. Authorization, privacy, identity and attendance preservation are INVARIANT. Existing assignment and check-in/out actions remain OPERATIONAL_DECISION of their owners. Bindings and resource caps are technical configuration; add no environment values or policy resolution.

## Team Surface Decision

BO, Workforce management context. Core private read support only in this handoff; consuming Team UI is separate. No TOS applicability for manager permission and no surface entitlement changes.

## Errors and operational failure

Use existing controlled validation/forbidden/not-found/internal errors and sanitized request correlation. Invalid query fails before repository reads; storage failure must not look like empty attendance. Missing historical linkage may be null, but a failed repository cannot be silently swallowed. No sensitive logs or raw D1 error exposure.

## Required tests

Cover exact workDate/range endpoints, Staff/status filtering, invalid calendar dates/reversed/oversized ranges, page bounds/cursor ordering, GLOBAL/matching CENTER allow, foreign Center/PATH/RUNNING_CLASS deny, BO entitlement and read permission independently required, suspension/revocation, self/planning-only denial, public/TOS ingress denial, inactive Staff history, CLOSED duration versus OPEN null, null historical assignment, cancelled assignment preserving session, strict projection privacy, canonical-only provenance, no read-triggered mutation, and existing WFM-TIME assignment-required check-in/checkout regressions.

## Validation commands

Run focused manager-read and existing Timekeeping/BO authorization Vitest suites, `npm run verify:feature-contracts`, and full `npm run verify` after implementation. Report actual results; no audit command is authorized in this session. If live Jira/Git/dependency facts block runtime work before edits, run governance verification only and report implementation tests as not run.

## Rollout and rollback safety

Local additive Core work only. No production/shared D1, deployment, release preparation or merge. A later orchestrator owns release sequencing and consumer compatibility. No data rollback is needed because F0 adds no schema or writes.

## Implementation stop conditions

Stop for unrecognized branch-local governance, duplicate source ownership, ambiguous/destructive drift, new schema, new product semantics, F1+, second timekeeping authority or required private evidence exposure. Do not bypass Jira authority or weaken verifiers. Reconcile ordinary contract drift from exact current-main and dependency facts before continuing.

## Definition of Done

F0 query and private BO access are implemented, required tests and repository checks pass, and changed files, actual validation, migration impact and blockers are reported to the orchestrator. Leave changes uncommitted per the current instruction. Do not claim DEV_HANDOFF_READY without its immutable candidate/CI evidence.

## Independent audit

A later independent reviewer must compare approved spec/handoff to exact code/tests before merge. This session must not perform that audit, merge, release preparation or deployment.