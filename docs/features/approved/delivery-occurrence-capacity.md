---
title: Delivery Calendar Occurrence and Capacity
feature_id: delivery-occurrence-capacity
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: APPROVED_NOT_HANDOFF_READY
canonical_repo: pino-core
authority: Founder-approved greenfield Running Class, occurrence resolution, Session lifecycle, calendar exclusion, and capacity contract
surfaces: pino-core, pino-team-os, piner, pino-web
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0026-operating-cycle-term-week-foundation.md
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

- A `RunningClass` belongs to one Path and exactly one operational Center/House context.
- It represents exactly one recurring weekly slot: one weekday, one local start time, one local end time, and capacity semantics.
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

Initial exclusion scopes are `HOUSE`, `PATH`, and `RUNNING_CLASS`. Exclusion applies before normal materialization. More specific dated operational overrides may create explicit recovery/replacement delivery only through an authorized decision with provenance; exclusion is never bypassed silently.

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

Exact new permission keys and scope mapping are technical readiness. Existing `GLOBAL`, `CENTER`, `PATH`, and `RUNNING_CLASS` scopes remain preserved platform concepts.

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

COMPLETE at product-contract level. Public/member/staff/Founder projections and mutations are separated and protected server-side; exact permission additions remain technical readiness.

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

`APPROVED_NOT_HANDOFF_READY`. A handoff must define resolver identity/version inputs and DTOs, calendar/exclusion persistence, materialization uniqueness, Session schema/transitions, future-capacity query/transaction strategy, exact permissions, Policy payloads, audit/error keys, destructive migration ordering, current command-receipt decoupling impacts, tests, and rollback verification.
