---
title: Workforce Staff Duty Lifecycle
document_type: FEATURE_SPEC
feature_id: workforce-staff-duty-lifecycle
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved WFM-DUTY lifecycle direction on 2026-09-03
surfaces: pino-core, pino-team-os
code_modules: src/modules/workforce
---

# Workforce Staff Duty Lifecycle

## Intent and authority

`WFM-DUTY` governs staff duties across the working lifecycle around the existing Workforce Timekeeping session. It is not a second attendance or timekeeping authority.

`WFM-TIME` remains the sole owner/writer of `TimekeepingSession`, CHECK_IN creation, and `OPEN -> CLOSED` CHECK_OUT mutation. WFM-DUTY evaluates duty obligations at lifecycle gates and milestones; it never creates or closes a TimekeepingSession.

Learning remains sole authority for learner Participation, Attendance, Visit, Classroom Diary, and their business records. WFM-DUTY consumes only completion/settlement references and orchestration metadata.

## Canonical staff duty lifecycle

The lifecycle has three operational phases:

1. **CHECK_IN — Know & Acknowledge.** Before TimekeepingSession creation, staff receive the work briefing for the day/shift: assignment, role, classes, operational notices, exceptions, or other required notices. Blocking acknowledgement obligations must be satisfied before CHECK_IN when enforcement is enabled.
2. **TIMED_MILESTONE — Do & Submit on time.** During an OPEN TimekeepingSession, obligations may become required, due, and eventually blocking at configured instants or named milestones. Examples include Attendance settlement after a Session, Classroom Diary completion by a pedagogical deadline, readiness/cleanup evidence, or incident handoff.
3. **CHECK_OUT — Prove & Close.** Before TimekeepingSession close, staff submit outstanding work/evidence/handoff required for closeout. Unresolved timed obligations may carry forward and remain blockers at CHECK_OUT. CHECK_OUT is therefore a final enforcement boundary, not the origin of every duty.

Classroom Diary is explicitly **not a checkout-owned task**. It is a Learning-owned obligation with its own deadline; CHECK_OUT only verifies unresolved completion state when applicable.

## Canonical model

A gate evaluation is scoped by `CHECK_IN | TIMED_MILESTONE | CHECK_OUT`, StaffMember, Center, Center-local `workDate`, trusted `now`, optional ShiftAssignment, optional named `milestoneRef`, policy mode `ADVISORY | ENFORCED`, and typed source-domain obligation snapshots.

CHECK_IN occurs before a TimekeepingSession exists and therefore must not carry `timekeepingSessionId`. TIMED_MILESTONE and CHECK_OUT occur inside an existing OPEN TimekeepingSession and require its identity.

An obligation contains orchestration metadata only: stable `obligationId`, originating `action`, `kind`, `type`, `sourceDomain`, opaque `sourceRef`, `status` (`PENDING | SATISFIED | WAIVED | BLOCKED`), `blocking`, `requiredBy`, optional `requiredAt`, `dueAt`, `blockingAt`, optional `milestoneRef`, optional `resolvedAt`, and optional opaque `resolutionRef`.

Canonical obligation kinds are `ACKNOWLEDGEMENT`, `SETTLEMENT`, `SUBMISSION`, `EVIDENCE`, and `HANDOFF`.

Initial obligation types are `SHIFT_BRIEFING_ACKNOWLEDGEMENT`, `SHIFT_ASSIGNMENT_ACKNOWLEDGEMENT`, `START_OF_SHIFT_READINESS`, `LEARNING_SESSION_ATTENDANCE_SETTLEMENT`, `CLASSROOM_DIARY_COMPLETION`, `WORK_SUBMISSION`, `CLEANUP_EVIDENCE`, `INCIDENT_HANDOFF`, and `SHIFT_HANDOFF_NOTE`.

WFM-DUTY must not copy briefing bodies, Classroom Diary free text, learner evidence, incident content, cleanup media, or source-domain business payloads into Workforce. Future UI retrieves detail from the owning source through bounded reads.

## Timing and gate semantics

`requiredAt` means the obligation becomes expected. `dueAt` is its policy deadline. `blockingAt` is the earliest instant an unresolved blocking obligation may deny an ENFORCED gate. These timestamps are orchestration timing only; source domains retain semantic ownership of the underlying work event.

- `ADVISORY`: unresolved, overdue, malformed, ambiguous, or source-unavailable state is surfaced but does not deny the gate.
- `ENFORCED`: unresolved blocking obligations deny once `blockingAt` is reached; if `blockingAt` is absent, they block immediately at the evaluated gate.
- Invalid timing metadata, invalid gate/session scope, unavailable source state, unknown obligation type, false source provenance, or conflicting duplicate snapshots fail closed in ENFORCED mode.
- Timing order must be monotonic when values exist: `requiredAt <= dueAt <= blockingAt`.
- Exact logical replay is idempotent by `(action, type, sourceDomain, sourceRef)`.
- `SATISFIED` and `WAIVED` are resolved. `PENDING` and `BLOCKED` are unresolved.
- A TIMED_MILESTONE obligation may be evaluated again at CHECK_OUT for the same TimekeepingSession so unfinished in-shift work cannot disappear after its original milestone.
- Override is outside F0. F1 may add bounded checkout-exception orchestration: required staff reason plus separately authorized Manager approval with fresh credential verification. An approved exception never marks the underlying duty SATISFIED or WAIVED.

## Check-in briefing and acknowledgement

CHECK_IN is primarily a briefing/acknowledgement gate, not a work-submission gate. F1 may compose the briefing from owned sources such as ShiftAssignment, delivery/session responsibilities, operational notices, exceptions, or other role-specific required information. WFM-DUTY records/evaluates acknowledgement status only; it does not become owner of those source records.

## Timed duties

TIMED_MILESTONE is first-class. It can represent a named operational milestone or a generic evaluation at `now`. A timed obligation can be visible before its deadline, overdue after `dueAt`, and blocking only from `blockingAt`. The eventual runtime may remind/escalate without waiting for CHECK_OUT.

Attendance settlement and Classroom Diary completion should normally use their actual operational/pedagogical deadlines rather than being invented as end-of-shift work.

## Checkout closeout

CHECK_OUT collects closeout-specific submissions plus unresolved timed obligations still applicable to the open TimekeepingSession. Typical closeout obligations include work submission, Classroom Diary/Attendance still outstanding, cleanup evidence, incident handoff, and shift handoff note.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Workforce owns TimekeepingSession and duty orchestration. Source domains retain ownership of assignments, learning records, incidents, evidence, and content. WFM-DUTY carries opaque references and completion/timing metadata only.

### F2. Access Control, Actor Context, and Trust Zone

F0 adds no transport, permission, manager override, or new actor authority. Future staff/BO surfaces must derive StaffMember from canonical principal or explicit BO-authorized target rules. WFM-TIME remains sole CHECK_IN/CHECK_OUT mutation authority.

### F3. Lifecycle and Time

F0 adds no persisted DutySession. CHECK_IN evaluates pre-session context; TIMED_MILESTONE and CHECK_OUT bind to an OPEN TimekeepingSession. Trusted `now` is explicit input. Timing metadata is validated and controls when unresolved work becomes blocking.

### F4. Mutation Safety, Idempotency, and Concurrency

F0 is pure/read-only and has no migration. Exact replay deduplicates; conflicting replay, scope mismatch, provenance mismatch, or malformed timing is ambiguous and fails closed in ENFORCED mode.

### F5. Audit and Change Provenance

F0 persists no audit. Future CHECK_IN/CHECK_OUT enforcement audits through WFM-TIME. Future timed milestone submission/reminder audit must exclude sensitive source content and media.

### F6. Policy, Configuration, and Decision Ownership

- `INVARIANT`: source ownership, opaque references, lifecycle/session scope, timing validation, provenance, normalization, fail-closed ENFORCED semantics.
- `POLICY`: Center mode, applicable role/context duties, deadlines, blocking instants, reminders/escalations.
- `OPERATIONAL_DECISION`: actual Timekeeping CHECK_IN/CHECK_OUT remains WFM-TIME; source domains remain writers of their own work/submission records.
- `DEPLOYMENT_CONFIG`: runtime bindings only.

F0 publishes no policy and cannot newly block production behavior.

### F7. Errors, Observability, and Operational Failure

Stable blockers cover unresolved obligation, unknown type, conflicting duplicate, unavailable source, invalid gate context, invalid obligation scope, invalid timing, and source provenance mismatch. Source record content is never leaked through blocker payloads.

## Delivery slices

### F0 — Lifecycle contract and evaluator

Register the three-phase lifecycle; define typed acknowledgement/submission/evidence/settlement/handoff obligations; implement pure/read-only CHECK_IN, TIMED_MILESTONE, and CHECK_OUT evaluation; validate timing and fail-closed invariants; support carry-forward of unresolved timed obligations into CHECK_OUT; add tests; make no migration, transport, Timekeeping mutation, Team OS wiring, scheduler, notification delivery, or production action.

### F1 — Source adapters, staff duty surface, and checkout exception orchestration

Compose role/context-specific CHECK_IN briefing sources and acknowledgements; bind timed Learning/operations obligations through typed source contracts; expose the staff duty timeline/checklist with due/overdue state; accept source-owned submissions/evidence through their owning commands; and add bounded checkout-exception request/approval orchestration for unresolved duties. The exception requires a staff reason and separately authorized Manager credential verification, binds the exact open TimekeepingSession plus unresolved obligation references, and never resolves the underlying duties.

F1 composes with WFM-TIME Center Network Presence for CHECK_IN/CHECK_OUT but does not own presence verification. Presence proof is not a StaffDutyObligation. DURING_SHIFT duties remain independent of Center presence. F1 remains ADVISORY by default and does not activate production denial.

### F2 — Enforcement, reminders, and escalation

Publish explicit Center-scoped policies. Have WFM-TIME compose its authoritative Center Network Presence result with WFM-DUTY CHECK_IN/CHECK_OUT decisions through the existing policy boundary. Add timed reminder/escalation behavior for overdue milestones, hard-gate activation, full audit, and browser E2E. F1-defined checkout exceptions become enforcement-capable only when this policy is explicitly activated.

## Non-goals

No duplicate DutySession persistence, Attendance/Visit/Diary writes, Diary content model, incident content model, cleanup media ownership, class scheduling ownership, payroll, correction workflow, raw Center Network Presence ownership, password/secret persistence, shared D1 mutation outside approved F1 orchestration persistence, deployment, or production enforcement. F0 contains no manager override; F1 may only orchestrate bounded manager checkout exceptions as specified above.

## PAP-461 space-aware extension — 2026-10-11

Founder-approved PAP-461 extends the implemented F0/F1 duty lifecycle with Space-aware operational responsibility and deterministic duty materialization. This amendment is additive: existing WFM-DUTY lifecycle, WFM-TIME ownership, source-owned completion, and checkout-exception boundaries remain canonical.

The extension consumes RunningClass operational responsibility from Workforce and exact Session facts from Delivery. For any Space-targeted duty, `sessions.learning_space_id` is the immutable Space source of truth. Current RunningClass room/space state, labels, Path metadata, or UI configuration must never be used to infer or rewrite a historical Session Space.

PAP-463 owns the read/projection resolver from one active RunningClass responsibility + ShiftAssignment to eligible Sessions on the exact Center-local work date and within the exact ShiftTemplate interval. Eligible Sessions must match RunningClass, Center and work date, must not be cancelled, and must carry a non-null `learning_space_id`. Missing Session or Space produces no target rather than an inferred target. Replacement Sessions are distinct identities and carry their own immutable Space snapshot; cancellation affects future resolution but not already-materialized historical provenance.

Downstream PAP-464 may materialize deterministic SPACE-targeted DutyInstance projections using stable SHIFT_SPACE identity and must retain contributing RunningClass/Session provenance. It may not create a second DutySession, generic task manager, StaffSpaceAssignment authority, or source-domain completion writer. PAP-465/PAP-466 may project this truth into TOS/BO while preserving source-owned completion and PAP-404-r1 BO language. PAP-467 owns legacy TEACHER→SESSION compatibility convergence plus governed Production/E2E closure. PAP-468 prototype is explicitly non-blocking.

### Space-aware foundation delta

- **F1 Authority/identity:** Delivery remains authority for RunningClass, Session and LearningSpace; Workforce owns operational responsibility and duty orchestration only.
- **F2 Trust:** PAP-463 adds an internal application projection only; later BO/TOS surfaces remain on private canonical authorization boundaries.
- **F3 Lifecycle/time:** exact Center-local workDate + ShiftTemplate containment governs eligibility; Session Space is immutable provenance; replacement/cancellation never rewrites history.
- **F4 Safety:** resolver is read-only; later materialization must be deterministic/idempotent and use protected persistence invariants rather than JS-only uniqueness.
- **F5 Provenance:** downstream duty state must retain exact ShiftAssignment, RunningClass, Session, Space, Center and workDate provenance without copying foreign business payloads.
- **F6 Classification:** Session Space provenance is an INVARIANT; responsibility assignment is an OPERATIONAL_DECISION; duty applicability/timing remains POLICY; runtime bindings remain DEPLOYMENT_CONFIG.
- **F7 Failure:** wrong Center/date/class, cancelled Session, outside-shift time, or missing Session Space fail closed by exclusion and must never trigger guessed targets.

Implementation authority for the current extension is defined by `workforce-staff-duty-lifecycle-runtime-handoff-v7.md`; v1-v6 remain historical/supplemental handoff evidence for their completed slices.
## Acceptance and readiness

F0 requires focused lifecycle tests, feature-contract verification, typecheck/lint, module-boundary verification, exact-head CI, and independent PRE-MAIN review before merge. F0 completion does not authorize F1/F2 runtime enforcement or production rollout.

## Station Shift lifecycle extension (PAP-3177)

Founder-approved M2 station opening/closing is governed by the bounded [Station Shift handoff](workforce-staff-duty-station-shift-handoff-v8.md). It does not change personal TimekeepingSession lifecycle or existing DutyInstance ownership.
