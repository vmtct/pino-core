---
title: Workforce Unscheduled Check-in Exception Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-unscheduled-checkin-exception
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: F0-F5 implementation handoff subordinate to the approved WFM-EXC spec
parent_spec: docs/features/approved/workforce-unscheduled-checkin-exception.md
---

# Workforce Unscheduled Check-in Exception Runtime Handoff v1

## Purpose

Authorize bounded Core + Team implementation of WFM-EXC/F0-F5: self exception request authority, Manager review/approve/decline that creates a canonical assignment, TOS request UX, BO review UX, normal WFM-TIME handoff, and composed race/e2e coverage.

## Scope

Implement only the gap `no eligible assignment -> governed request -> Manager decision -> canonical StaffShiftAssignment -> normal check-in`. Preserve WFM-TIME assignment-required check-in and WFM-DUTY downstream gates. F0 and F2 may share one Core PR while remaining conceptually separated in service/tests.

## Non-goals

No Shift Offering/self-registration, weekly supply, ShiftTemplate CRUD, auto scheduling, payroll, leave/absence, manager Timekeeping correction, generic exception framework, second assignment authority, direct unassigned check-in, staging/production mutation, or Duty enforcement activation.

## Dependencies and prerequisites

Reuse `workforce-timekeeping`, `workforce-shift-operations`, `workforce-staff-duty-lifecycle`, `tos-access-control`, Center Identity/timezone, command receipts, D1 atomic writer, and audit infrastructure. WFM-SHIFT remains the only StaffShiftAssignment authority and WFM-TIME remains the only TimekeepingSession writer.

## Module and ownership boundary

Core implementation stays in `src/modules/workforce` plus bounded private Workforce transports. Team renders TOS/BO only and never stores request authority. `UnscheduledCheckInRequest` is new WFM-EXC state; generated assignment uses the existing `workforce_shift_assignments` table/service semantics. No foreign module persistence adapter may be imported directly.

## Persistence and migration

Add one ordered migration for `workforce_unscheduled_checkin_requests`, a unique partial guard for one REQUESTED row per `(staff_member_id, center_id, work_date)`, and bounded provenance columns on existing `workforce_shift_assignments`: nullable `source_kind`, nullable `source_id`, constrained so exception provenance is paired. Historical assignment rows remain valid with null provenance. Do not modify Timekeeping nullability/history semantics.

## Access and trust boundary

TOS self request/read requires canonical TOS surface entry, ACTIVE linked StaffMember, and existing `staff.timekeeping.record_self`; Staff target derives only from principal. Center is explicit input and is authorized/scoped. workDate is derived from canonical Center timezone. BO list/detail/approve/decline requires BO surface entry plus existing `workforce.assignment.assign` scoped to the request Center. Manager mutation accepts requestId/expectedVersion/idempotency evidence only; target Staff/Center/workDate come from the canonical request. No role-name checks or browser-selected target authority.

## Lifecycle and time

Request lifecycle is `REQUESTED -> APPROVED | DECLINED | CANCELLED`; initial implementation needs staff create/read plus Manager approve/decline. Staff request workDate is resolved at request boundary from canonical Center IANA timezone. Approval rechecks canonical Center-local current date equals request workDate; rollover makes request stale. Timestamps are UTC facts.

## Mutation safety, idempotency, and concurrency

Request, approve and decline require Idempotency-Key transformed to canonical lowercase SHA-256 key hash plus deterministic request fingerprint. Same key/same fingerprint replays canonical result; changed payload conflicts. Concurrent requests are fenced by partial unique guard. Approval is all-or-nothing: exact REQUESTED/version winner, ACTIVE staff, active Center/current request date, no eligible assignment, canonical active template resolution, assignment insert, request APPROVED/generatedAssignmentId update, command receipt, approval audit and assignment-created audit in one atomic batch. Two Managers or assignment-race yield one winner/no duplicate.

## Audit and provenance

Audit request creation, approval and decline atomically with state. Approval audit payload includes requestId and generatedAssignmentId. Generated assignment emits existing `WORKFORCE_SHIFT_ASSIGNMENT_CREATED` semantics plus provenance `sourceKind=UNSCHEDULED_CHECKIN_EXCEPTION`, `sourceId=requestId`. Later normal WFM-TIME audit carries exact assignmentId, yielding request -> approval -> assignment -> TimekeepingSession lineage. Never audit credentials/passwords/network evidence.

## Policy and configuration implications

No new policy is required for F0-F5. Assignment-required check-in, principal-derived self identity, Center-local workDate, canonical assignment creation and fail-closed stale/concurrency behavior are invariants. Staff reason and Manager decision are operational decisions. Future expiry/cutoff/reporting may be F6 only if separately justified.

## Errors and observability

Stable domain failures must distinguish eligible assignment already exists, request already active, invalid reason, invalid Center/permission, stale request, request not found, idempotency conflict, no resolvable canonical ShiftTemplate, and unavailable dependency. Team fails closed when Core is unavailable. Preserve requestId in failure responses and redact private diagnostic material.

## Core request contract

Self POST accepts `{centerId, reason}` plus Idempotency-Key. Core derives StaffMember/workDate. Self GET status accepts Center only and derives current Center-local workDate. If an eligible ACTIVE assignment exists, return a stable `eligible assignment already exists` outcome so TOS returns to normal check-in.

## Core Manager contract

BO queue/detail expose bounded request state. Approve/decline accept requestId, expectedVersion and Idempotency-Key; decline may include bounded reason. Approval never writes TimekeepingSession. Because StaffShiftAssignment requires ShiftTemplate, approval resolves existing ACTIVE same-Center template covering current Center-local time. If there is no unique operationally valid template, fail closed; never use magic IDs or create a parallel exception session/template.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: MOBILE

tos:
  app_family: CA_LAM
  entry_context: existing /check-in
  footer_items: []
  theme: inherit existing check-in shell
  primary_action: request unscheduled check-in only after canonical no-assignment state
  capture_requirements: bounded reason

bo:
  sidebar_group: Workforce
  subnavigation: Check-in Exceptions
  primary_layout: SPLIT_VIEW

shared:
  permission_context: TOS self via staff.timekeeping.record_self; BO via team.bo.access + workforce.assignment.assign at canonical request Center
  cross_domain_links: generated StaffShiftAssignment -> normal WFM-TIME check-in

founder_layout_review: APPROVED
```

## Duty and Timekeeping preservation

WFM-EXC never creates TimekeepingSession and does not introduce `checkInWithException`. After approval TOS refetches canonical status/assignment then uses the existing check-in transport. Existing WFM-DUTY briefing acknowledgement, network/policy checks, assignment ownership/date/Center validation, and one-global-OPEN session remain unchanged.

## Required tests

Cover request happy path, Center-local workDate, inactive staff, permission boundary, reason bounds, exact replay, changed-payload conflict, duplicate/concurrent request, approval/decline, concurrent Managers, assignment appears before approval, date rollover, template-resolution failure, provenance, audit atomicity, cancelled generated assignment before check-in, wrong Center, existing OPEN TimekeepingSession, stale BO detail and Core unavailable. Composed coverage must prove `request.id -> approval audit -> StaffShiftAssignment.id -> TimekeepingSession.assignmentId`.

## Validation commands

Run `npm run pino:resume -- --feature workforce-unscheduled-checkin-exception --project PRJ-WFM` before runtime edits. Then focused Vitest, `npm run typecheck`, `npm run lint`, `npm run verify:feature-contracts`, `npm run verify:module-boundaries`, migration portability, and `npm run verify` as proportional. Team runs its resume gate against exact Core candidate, focused route/component tests and mobile Playwright 390x844 where practical. Report only executed tests.

## Rollout and rollback safety

Engineering does not deploy. Migration is additive: one new request table/index and nullable assignment provenance fields. Rollback of runtime before production use leaves inert additive schema. No production or staging mutation is authorized in this packet.

## Implementation stop conditions

Stop and report architecture conflict if implementation requires redesigning StaffShiftAssignment authority, a second assignment table/writer, optional Timekeeping assignment, client-selected Staff/workDate authority, direct Manager Timekeeping override, magic ShiftTemplate IDs, a generic exception framework, or bypass of WFM-DUTY/network/policy checks.

## Definition of Done

F0-F5 code and tests match approved spec; Core and Team candidates are pushed in dependency order with PRs open; exact HEAD/base/dependencies, schema impact, validation and composed-e2e evidence are recorded; status is PRE-INDEPENDENT-AUDIT. Engineering stops before independent audit, ready-for-review, merge, staging or production.

## Independent audit

Not executed by Engineering. Merge Tower later owns exact-head independent PRE-MAIN audit, freshness/reconciliation, merge readiness and merge. CI/local green does not substitute for that audit.
