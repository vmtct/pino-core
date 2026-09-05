---
title: Workforce Staff Duty Lifecycle Runtime Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-duty-lifecycle
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved F1 continuation reconciled with merged WFM-TIME Center Network Presence
parent_spec: docs/features/approved/workforce-staff-duty-lifecycle.md
completed_predecessor: docs/features/approved/workforce-staff-duty-lifecycle-runtime-handoff-v1.md
---

# Workforce Staff Duty Lifecycle Runtime Handoff v2

## Purpose

Authorize bounded F1 implementation of source adapters, acknowledgement persistence, duty projections, and TOS-facing read/action seams for the three-phase Staff Duty Lifecycle.

F1 composes with merged `WFM-TIME/F1-CENTER-NETWORK`; it does not own or reinterpret Center presence verification.

## Scope

Implement CHECK_IN briefing composition/acknowledgement, TIMED_MILESTONE duty projections, CHECK_OUT closeout projection, source-domain adapters, and bounded manager checkout-exception request/approval orchestration.

Keep production CHECK_IN/CHECK_OUT enforcement OFF. WFM-TIME remains the sole Timekeeping mutation authority.
## Non-goals

No duplicate DutySession; no Attendance/Diary writes; no raw Center IP or QR/SSID presence semantics in WFM-DUTY; no universal task manager; no payroll; no production enforcement; no secret/password persistence; no automatic completion of unresolved duties after override.

## Dependencies and prerequisites

- `workforce-timekeeping` is LOCAL_INTEGRATED and owns `TimekeepingSession`, CHECK_IN/CHECK_OUT, Center Network Presence anchor persistence and presence verification.
- `participation-attendance-visit-diary` is LOCAL_INTEGRATED and owns Attendance, Visit and Classroom Diary.
- PLT-TOS owns the center-button/scanner/interaction shell; WFM-DUTY exposes bounded application contracts only.

Presence proof is a WFM-TIME policy input, never a StaffDutyObligation.

## Module and ownership boundary

Implement Workforce orchestration in `src/modules/workforce`; source adapters call typed application contracts, never foreign persistence adapters.

WFM-DUTY owns briefing acknowledgement facts, duty timing/projection, and checkout-exception orchestration metadata. Source domains retain their own content and completion records.

## Persistence and migration

F1 may add minimal immutable acknowledgement and checkout-exception audit persistence only if required by the approved contract. It must not persist copies of source-domain duties or Center network evidence.

## Access and trust boundary

Staff self actions derive the StaffMember from the authenticated principal. Manager exception approval requires a separately authorized Manager actor and fresh credential verification through the canonical authentication boundary; WFM-DUTY must never receive or persist a reusable password value.

The staff request reason is required before manager approval. The approval record must bind the exact open TimekeepingSession and exact unresolved obligation references being excepted.

F4 manager review is exposed only through the BO trust boundary. The canonical permission contracts are `workforce.duty_exception.view` and `workforce.duty_exception.approve`, each scoped to `GLOBAL` or `CENTER` and applicable only to BO. The approval transport must re-verify the authenticated Manager's own current password in Access Control before mutation. Only the resulting `{ managerUserId, verifiedAt, proofRef }` proof crosses into WFM-DUTY; re-verification must not mint a new Staff password session, and password material must not appear in Workforce state or audit payloads.

The BO approval command is bounded to the existing `REQUESTED -> APPROVED` transition. No reject transition is authorized by this handoff. Center scope, exception version, exact open TimekeepingSession, and unresolved-obligation hash must all remain valid before approval commits.

## Lifecycle and time

CHECK_IN composition order is: briefing projection -> acknowledgement state -> WFM-TIME Center Presence verification -> WFM-TIME CHECK_IN mutation when enforcement is eventually enabled.

TIMED_MILESTONE duties remain independent of Center Network Presence and continue to use `requiredAt`, `dueAt`, `blockingAt`, and optional `milestoneRef`.

CHECK_OUT composition evaluates unresolved duty state and WFM-TIME Center Presence independently. A manager exception may authorize the Timekeeping close despite unresolved duties, but must not mutate those duties to SATISFIED or WAIVED.

## Mutation safety, idempotency, and concurrency

Acknowledgement is immutable/idempotent per staff + briefing revision. Checkout-exception request/approval is replay-safe and must bind expected TimekeepingSession/open-state plus the unresolved obligation set observed at approval.

If the session closes, obligation set changes materially, or manager authorization becomes invalid before commit, approval fails closed and must be re-evaluated.

## Audit and provenance

Persist only bounded orchestration evidence: staff acknowledgement identity/revision/time and checkout-exception reason, manager actor, approval time, TimekeepingSession reference, and unresolved obligation references.

Never log manager credential material, raw Center IP, briefing bodies, Diary text, incident content, or cleanup media.

## Policy and configuration implications

F1 remains ADVISORY by default. Center Network Presence policy remains WFM-TIME-owned. Duty applicability/deadlines remain WFM-DUTY policy inputs sourced from role/context.

Manager exception eligibility is an explicit authorization policy and is not equivalent to completing, waiving, or editing the underlying duty.

## Errors and observability

Expose stable states for briefing-unacknowledged, source unavailable, duty overdue, checkout exception required, manager authorization denied, stale exception context, and Timekeeping/Presence dependency unavailable.

Do not collapse a WFM-TIME presence failure into a Duty blocker code; preserve source ownership in diagnostics.

## Required tests

Cover: briefing acknowledge; presence-pass + duty-ready composition; presence-fail + duty-ready; presence-pass + briefing-unacknowledged; timed duties unaffected by Center presence; checkout all-complete; checkout unresolved requiring reason; manager auth required; approved exception leaves duties unresolved; stale session/obligation-set approval rejected; source unavailable; provenance/timing invariants.

## Validation commands

Run `npm run pino:resume -- --feature workforce-staff-duty-lifecycle --project PRJ-WFM`, focused WFM-DUTY/WFM-TIME integration tests, `npm run typecheck`, `npm run lint`, `npm run verify:feature-contracts`, and `npm run verify:module-boundaries`. Exact-head CI remains required.

## Rollout and rollback safety

F1 may ship read/projection/acknowledgement/exception-orchestration code only with production enforcement OFF. WFM-TIME Center Network Presence enforcement and CHECK_IN/CHECK_OUT denial remain separately controlled.

Rollback must be able to remove F1 surfaces without changing TimekeepingSession or source-domain records.

## Implementation stop conditions

Stop if implementation requires WFM-DUTY to verify raw network presence, store password/secret material, mutate Attendance/Diary, directly write foreign D1, mark unresolved duties complete after override, create a second Timekeeping writer, or activate production enforcement.

## Definition of Done

F1 source adapters and lifecycle projections are integrated; acknowledgement and exception orchestration satisfy replay/audit boundaries; composition with WFM-TIME Center Presence is explicit; focused and repository validation pass; exact candidate is ready for independent PRE-MAIN audit.

## Independent audit

Fresh independent PRE-MAIN review must verify domain ownership, manager credential boundary, unresolved-duty preservation after exception, WFM-TIME presence separation, and no production enforcement drift. CI does not substitute for independent review.
