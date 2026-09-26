---
title: Delivery Calendar Occurrence and Capacity
feature_id: delivery-occurrence-capacity
feature_kind: FOUNDATION
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved greenfield Running Class, occurrence resolution, Session lifecycle, calendar exclusion, and capacity contract
surfaces: pino-core, pino-team-os, piner, pino-web
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md, docs/adr/0026-operating-cycle-term-week-foundation.md
code_modules:
---

# Delivery Calendar Occurrence and Capacity

## Intent

Define one canonical delivery-planning model that can project future recurring learning, reserve recurring seats, materialize near-term operations, and preserve dated delivery history without making all future occurrences persistent.

Doctrine:

> Running Class is recurring intent, Projected Occurrence is deterministic resolution, and Session is materialized dated truth.

## Boundary

This feature owns Running Class weekly schedule intent, Calendar Exclusion, dated delivery overrides, the shared Occurrence Resolver, Projected Occurrence, Session materialization/lifecycle, recurring and temporary capacity resolution, and the delivery projections consumed by commercial completion and operations.

It does not own Subscription/Enrollment commercial lifecycle, discretionary Booking policy, Attendance, Visit, Classroom Diary, curriculum progression, Workforce shifts/timekeeping, Policy Center persistence, or application-surface layout.

## Running Class

- A `RunningClass` belongs to one Path, one Learning Space, and exactly one operational Center/House context.
- It represents exactly one recurring weekly slot: one weekday, one local start time, one local end time, one topology `FIXED_COHORT | FLEXIBLE_STUDIO | OVERLAPPING_COHORT`, and capacity semantics.
- Multi-weekday Running Class is not canonical. Multiple weekly commitments use multiple Running Classes/Enrollments.
- Schedule changes are effective-dated and do not rewrite already materialized Session timestamps or historical participation.
- Lifecycle must distinguish schedulable active intent from inactive/retired intent without deleting historical references.

## Operating calendar and occurrence resolution

`ProjectedOccurrence` is a deterministic, non-required-to-persist result identified from canonical recurrence context and local date. It resolves:

- Running Class recurrence/effective version;
- Center/House timezone;
- Operating Cycle/Term/TermWeek context when applicable;
- Calendar Exclusions;
- dated cancellations, interruptions, time/capacity changes, replacements, and authorized overrides;
- recurring Enrollment seat ownership;
- applicable effective Policy.

The shared Occurrence Resolver is the only canonical rule source for:

- future delivery projection;
- recurring/future capacity planning;
- projected Subscription completion;
- Session materialization inputs;
- dated participation eligibility context.

Consumers may cache projections but cannot create competing recurrence logic or identity.

### Calendar Exclusion

Calendar Exclusion v1 is a bounded whole-local-date range in the Center's canonical local calendar. The persisted `calendar_exclusions` shape is `id`, required `center_id`, `scope_type`, nullable `path_program_id`, nullable `running_class_id`, required `starts_on_local_date`, required `ends_before_local_date`, `reason`, nullable `reason_detail`, `status`, `version`, `created_by_user_id`, `created_at`, nullable `archived_by_user_id`, nullable `archived_at`, and nullable `archive_reason`.

The date range is exactly half-open, `[starts_on_local_date, ends_before_local_date)`. Both values are canonical local DATE values in SQLite/D1 ISO `YYYY-MM-DD` representation and must satisfy `starts_on_local_date < ends_before_local_date`. It is not a UTC instant range, recurring rule, partial-day closure, or weekly exclusion recurrence.

Scope shape is exact:

- `HOUSE`: `path_program_id` and `running_class_id` are null.
- `PATH`: `path_program_id` is required and references an existing Path; `running_class_id` is null. The Center/Path pair does not require an existing Running Class.
- `RUNNING_CLASS`: `running_class_id` is required and references a Running Class in the same Center; `path_program_id` is null because Path is derived from the Running Class.

Reasons are exactly `PUBLIC_HOLIDAY | HOUSE_CLOSURE | MAINTENANCE | STAFF_EVENT | ACADEMIC_BREAK | OTHER`; `reason_detail` is required for `OTHER` and optional otherwise. Status is exactly `ACTIVE | ARCHIVED`.

For projected local date `D`, an active exclusion matches when `starts_on_local_date <= D AND D < ends_before_local_date` and its scope applies. `HOUSE`, `PATH`, and `RUNNING_CLASS` scopes are additive, overlapping exclusions are allowed, and any match suppresses the entire normal recurring occurrence before materialization. There is no include rule or specificity override, so a narrower scope cannot re-enable a broader exclusion. Flexible Studio is likewise suppressed for its full Studio Window; Calendar Exclusion v1 does not create partial Studio Sessions.

Scope, date-range, or reason correction archives the old exclusion and creates a new active exclusion. Archived exclusions are not ordinarily reactivated, optimistic versioning protects archive/concurrency behavior, and no hard-delete business operation exists. A later exclusion never deletes, changes lifecycle, or rewrites the occurrence identity of an already materialized Session; that Session requires an explicit later operational reconciliation or cancellation. More specific dated operational overrides may create explicit recovery/replacement delivery only through an authorized decision with provenance; exclusion is never bypassed silently.

## Session materialization and lifecycle

`Session` is the canonical materialized dated occurrence. Materialization triggers are:

1. configurable rolling operational horizon;
2. demand-triggered dated action;
3. authorized manager/operational dated override.

Materialization is idempotent for one resolved occurrence identity/version and snapshots enough resolver/calendar/policy provenance to explain the dated result.

Session lifecycle:

- `SCHEDULED`;
- `DELIVERED`;
- `CANCELLED`;
- `INTERRUPTED`.

Cancelled/interrupted/replaced Sessions remain historical. Recovery or replacement is a new explicit Session linked by reason/provenance. Near-term TOS operations consume materialized Sessions only; they do not operate directly on projections as though persisted.

### Open Studio discovery compatibility mode

A separately approved child-discovery integration may use the same canonical Session identity without inventing a House Path. Delivery owns the bounded dual-mode contract:

- `session_context_kind = HOUSE_PATH | OPEN_STUDIO_DISCOVERY`; every existing Session is/backfills to `HOUSE_PATH`;
- `HOUSE_PATH` preserves the current required `path_program_id`, Running Class/legacy Syllabus rules, recurrence, and House commercial semantics unchanged;
- `OPEN_STUDIO_DISCOVERY` requires `path_program_id = null`, `running_class_id = null`, `running_class_version = null`, `resolver_version = null`, `delivery_topology = null`, and legacy `primary_syllabus_id = null`;
- `OPEN_STUDIO_DISCOVERY` requires one exact `learning_syllabus_version_id` resolved through the shared Syllabus owner contract plus canonical Center, local/UTC timing, Learning Space, positive optimal capacity, and a hard concurrent capacity not below optimal;
- the shared Syllabus version is immutable publication truth for the discovery occurrence; Delivery stores only the canonical reference and must not edit catalog state;
- this mode is non-recurring and cannot establish Subscription, House Enrollment, recurring seat, Service Unit, Toppi Enrollment/LevelPackage, or Toppi-native Session/Attendance authority.

For TPP-OS F0, the referenced shared Syllabus owner must be `TOPPI_PROGRAM`. `PLT-PARTICIPATION` continues to use the ordinary Session ID for Registration/Booking, dated physical demand, `EXPLORE` participation, and Attendance. This compatibility mode is therefore a Delivery-owned consumer seam, not a second occurrence aggregate.

The implementation migration may rebuild `sessions` to relax legacy `path_program_id NOT NULL` only when it preserves every existing row/ID as `HOUSE_PATH`, preserves all foreign-key references, and enforces the mode checks above. No existing House row is converted to discovery mode automatically.

## Capacity model

Running Class/delivery capacity distinguishes:

- `optimalCapacity` — pedagogically/operationally preferred threshold;
- optional `hardCapacity` — true physical/resource maximum.

Resolution states:

- `AVAILABLE` — projected participation is at or below optimal capacity;
- `ABOVE_OPTIMAL` — above optimal but not beyond hard capacity;
- `HARD_BLOCKED` — hard capacity would be exceeded.

Only `HARD_BLOCKED` prevents admission solely for capacity. Above-optimal state is visible operational evidence, not a silent denial.

Recurring Enrollment owns a recurring seat for every applicable projected occurrence, including future-effective placement. Pause preserves that seat. A dated absence/Pause may expose temporary occurrence space for discretionary participation without selling or reassigning the recurring seat.

Capacity planning must resolve future projected occurrences, not only materialized Sessions or current `capacity_holds`. Temporary holds may protect a dated discretionary action but never become the recurring capacity authority.

## Dated overrides and recovery

Authorized dated operations may cancel, interrupt, adjust time/capacity within hard constraints, or create replacement/recovery lineage. An override records actor, reason, effective local date/time, source occurrence/session, and applicable policy/version.

Schedule Transfer and recurring placement remain commercial operations, but they call the same future capacity resolver and must acquire destination recurring capacity atomically before releasing source capacity.

## Access and trust

- Public/member projections expose only intentionally public opportunity, time, age/fit, and availability fields.
- Learner-specific recurring-seat or participation projections require Parent/member authorization for the Student.
- Staff creation/edit/materialization/override/cancel/interruption operations require Access Control Permission + Scope + canonical Center/Path/RunningClass/Session context.
- Policy management remains Founder/Policy Center protected.
- Workforce shift/timekeeping identity does not grant delivery authority automatically; Learning Owner assignment uses explicit governed context.

Staff schedule/materialization/cancellation authority uses `delivery.schedule.manage`; roster projections use `session.roster.view`. Scope mapping uses existing `GLOBAL`, `CENTER`, `PATH`, and `RUNNING_CLASS` contexts. `learning.policy.manage @ GLOBAL` protects the typed delivery Policy streams.

## Lifecycle and time

- Recurrence and capacity changes are effective-dated.
- Center Identity supplies the IANA timezone; local recurrence/date decisions are converted through one deterministic time abstraction.
- Projected occurrence time, materialization record time, Session scheduled time, delivery/cancellation/interruption time, and override record/effective time remain distinct.
- Operating Cycle/TermWeek provides shared calendar context but does not become recurrence identity or impose a universal 12-week cap.
- Historical Session timestamps and lifecycle facts are never recomputed from later schedule or Policy changes.

## Mutation safety and concurrency

Implementation must guarantee:

- one canonical materialization per resolved occurrence identity/version;
- concurrent horizon/demand/manual materialization is idempotent;
- recurring seat counts include current and future-effective Enrollments;
- final hard-capacity admission is database-authoritative;
- recurring transfer acquires destination before source release;
- dated temporary space never mutates recurring ownership;
- schedule/capacity changes cannot invalidate existing hard allocations without an explicit authorized resolution;
- cancellation/interruption/replacement and audit commit consistently;
- stale recurrence/override versions fail rather than materializing contradictory Sessions.

## Audit and provenance

Material events include Running Class create/effective schedule change/retirement, Calendar Exclusion publish/change, materialization, dated override, Session cancellation/interruption/replacement, hard-capacity override where permitted, and privileged correction.

Audit records actor/system source, Center/Path/RunningClass/occurrence/Session context, recurrence/calendar/policy version, local and UTC time interpretation, reason, prior/resulting state, and correlation ID. Routine deterministic projection reads require observability but not business audit.

## Policy and configuration classification

### `INVARIANT`

- one Running Class equals one weekly slot;
- resolver is shared canonical recurrence authority;
- Projected Occurrence is distinct from Session;
- historical Sessions are not silently deleted/recomputed;
- only true hard capacity blocks solely for capacity;
- recurring Enrollment owns recurring seat, including during Pause.

### `POLICY`

- rolling materialization horizon;
- default optimal/hard capacity rules and authorized exception constraints;
- Calendar Exclusion applicability and precedence where not invariant;
- temporary dated-space eligibility;
- dated override authorization/limits.

Delivery owns policy payload validation, effective-time resolution, composition, and runtime meaning; Policy Center stores/governs versions.

### `OPERATIONAL_DECISION`

Running Class assignment/configuration within policy, materialization outside the horizon, dated override, cancellation, interruption, recovery, and accountable Learning Owner assignment.

### `DEPLOYMENT_CONFIG`

Bindings, endpoints, clock/test wiring, and infrastructure environment. Materialization horizon is business Policy, not an environment variable.

## Errors and observability

Stable failures include invalid recurrence, timezone/calendar resolution failure, exclusion conflict, occurrence not projectable, stale schedule/override version, duplicate materialization, invalid Session transition, hard capacity blocked, recurring capacity unavailable, destination acquisition failure, unauthorized context, policy unavailable, and dependency unavailable.

Operational metrics should expose projection/materialization latency, horizon coverage, resolver conflicts, capacity states, duplicate suppression, and failed transitions without child PII. Public/member errors remain bounded and do not expose private occupancy, staff, or policy internals.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Delivery owns Running Class, exclusions/overrides, projected occurrence identity rules, and Session; it consumes canonical Center, Path, Operating Cycle, Enrollment, and Policy contracts.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Public/member/staff/Founder projections and mutations are separated and protected server-side; exact permission additions, surface applicability, scopes, and context are materialized in the shared plan and handoff.

### F3. Lifecycle and Time

COMPLETE. Effective recurrence, Center-local time, projection, materialization, Session lifecycle, dated override, and historical snapshot semantics are explicit.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE at product-contract level. Materialization uniqueness, capacity races, recurring transfer, stale versions, and atomic history/audit invariants are defined.

### F5. Audit and Change Provenance

COMPLETE. Material schedule/calendar/materialization/Session/capacity decisions retain actor, version, time, reason, and correlation provenance.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Stable delivery invariants, domain-owned Policy, dated operational decisions, and deployment config are separated.

### F7. Errors, Observability, and Operational Failure

COMPLETE at product-contract level. Stable failures, private diagnostics, metrics, redaction, and safe public/member behavior are defined.

## Acceptance criteria

- one Running Class has exactly one weekday/time slot;
- resolver produces deterministic projected occurrences without required persistence;
- the same resolver drives projection, capacity, completion, and materialization;
- exclusions apply before normal materialization;
- materialization is idempotent from all three approved triggers;
- Session history survives cancellation/interruption/replacement;
- recurring seats and future-effective Enrollments participate in future capacity;
- optimal and hard capacity resolve the three canonical states;
- temporary dated space never sells a recurring seat;
- near-term TOS operates on materialized Sessions only.

## Non-goals

- Subscription/Service Unit persistence;
- Booking/Attendance/Visit/Diary;
- detailed curriculum/Journey semantics;
- Workforce scheduling or timekeeping redesign;
- runtime schema/migration;
- application UI design.

## Supersession and greenfield authority

This target supersedes conflicting behavior in `running-classes-current` and `session-management-current`, including multi-weekday classes and capacity based only on materialized Sessions/holds. Current Syllabus persistence is also disposable; future curriculum definition remains governed separately by Learner Journey and later technical readiness.

Current learner/delivery rows may be erased in the later approved rebase. Center, Operating Cycle, Workforce, Policy, Access, audit, command receipts, and media infrastructure remain preserved.

## Technical readiness

`READY_FOR_IMPLEMENTATION` for the bounded Calendar Closure E2E continuation in `delivery-occurrence-capacity-runtime-handoff-v3.md`; the v3 handoff preserves the completed v2 House shared-Syllabus binding authority. The v1 runtime remains locally integrated and preserved; F2 adds only dated `HOUSE_PATH` Session -> exact published shared SyllabusVersion binding required by the separately governed PINO House syllabus-content consumers. It does not reopen v1 occurrence/capacity semantics or authorize TOS content projection, local authoring, Media ingestion, discovery-mode Session changes, staging, or production.

## Technical materialization amendments

- `learning_spaces` is the narrow Center physical-capacity primitive; it is not a generic resource engine.
- `running_classes` carries one Learning Space, weekday/window, delivery topology, optional default participation minutes, optimal/hard concurrent capacity, lifecycle status, and revision.
- `running_class_blocks` carries `LEARNING | BRIDGE | TRANSITION` offsets. Shared Bridge keys explain intentional overlap but do not create Sessions or bypass space capacity.
- `FLEXIBLE_STUDIO` recurring placement contributes its planned learner interval to maximum concurrent occupancy; the Session remains the larger Studio Window.
- Recurring Session identity is exactly Running Class + local date. A projected-occurrence table is not introduced by default.
- Calendar Exclusion scopes are `HOUSE | PATH | RUNNING_CLASS`; reasons are `PUBLIC_HOLIDAY | HOUSE_CLOSURE | MAINTENANCE | STAFF_EVENT | ACADEMIC_BREAK | OTHER`.
- Session has nullable `primary_syllabus_id` and lifecycle exactly `SCHEDULED | DELIVERED | CANCELLED | INTERRUPTED`; materialization never implies Booking, Attendance, Diary, unit consumption, or access.
- Typed Policy streams are `delivery.materialization.v1` and `delivery.future_reservation.v1` with exact payloads in the shared plan.

## Related implementation authority

- `docs/features/approved/delivery-occurrence-capacity-runtime-handoff-v3.md` — active bounded Calendar Closure E2E continuation
- `docs/features/approved/delivery-occurrence-capacity-runtime-handoff-v2.md` — preserved House shared-Syllabus binding predecessor
- `docs/features/approved/delivery-occurrence-capacity-runtime-handoff-v1.md` — completed predecessor
- `docs/features/approved/learner-delivery-greenfield-technical-readiness-plan-v1.md`
