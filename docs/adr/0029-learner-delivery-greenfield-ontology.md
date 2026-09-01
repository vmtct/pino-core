# ADR 0029: Learner and delivery greenfield ontology

## Status

Accepted

## Context

The learner/delivery runtime currently expresses a mock prototype ontology built around automatic Trial activation, optional Enrollment, weekly Explore claims, regular Premium Booking, multi-weekday Running Classes, dated service ends, and the first Open Studio access model.

The Founder has declared all current learner/delivery D1 rows mock/dev and disposable. No legacy learner or Open Studio semantic compatibility is required. Before a runtime or D1 rebase, Core needs one canonical ontology that separates durable learner identity and House Membership, commercial recurring learning, delivery planning, participation truth, and universal Open Studio product-led growth.

Platform domains remain outside this rebaseline: Access Control and canonical Users/Roles/Permissions, Workforce, Shift Operations, Timekeeping, Policy Center foundation, Center Identity, Operating Cycle, audit infrastructure, generic command receipts/idempotency, canonical IDs, and media infrastructure unless later proven disposable.

## Decision

### Identity and House Membership

- `StudentProfile` is the canonical guardian-mediated child/youth learner identity. A Student is not an authenticated User.
- `ParentUser` is the authenticated guardian principal. Parent authentication remains separate from Membership.
- `HouseMembership` is a durable relationship attached to a Student. Product depth (`FREE -> PREMIUM -> SPECIALTY`) is not a set of mutually exclusive person types.
- The first qualifying attended learning Session may atomically promote an eligible Registration into Student identity, Guardian relationship, and Free House Membership.
- Booking confirmation and physical check-in do not create Membership. No automatic 14-day Trial is created from Attendance.

### Commercial recurring learning

- A `Subscription` is a Path-specific commercial agreement for a bounded quantity of recurring learning Service Units delivered at a weekly cadence.
- A Service Unit entitles the Subscription to one qualifying regular Premium Session occurrence within its Path. Units are Subscription- and Path-bound, not money, credit, or universal PINO currency.
- Service Units use an append-only movement ledger with only `PURCHASED`, `CARRY_IN`, `SERVICE_GRANT`, and `CONSUME`. Remaining balance is derived; no row is created per unit.
- Normal PRESENT or ABSENT regular delivery consumes one unit. Approved Pause, PINO cancellation/non-delivery, MAKE_UP, Open Studio, and PAID_EXTRA Free Member participation do not create the normal extra consumption described in the superseding feature contracts.
- Normal early renewal leaves the predecessor authoritative until its remaining units are consumed. Mid-term upgrade/downgrade supersedes the predecessor, carries all remaining units into the successor, changes cadence, and creates no monetary prorated credit. No automatic cross-Path transfer occurs.
- Projected Completion Date is derived. Actual Completion Date is historical truth. A manually entered service end date is not entitlement authority.

### Running Class and Enrollment

- A `RunningClass` is exactly one recurring weekly operational slot: one weekday, local start/end, and capacity semantics.
- An `Enrollment` assigns one Subscription into exactly one Running Class and owns a recurring seat. Enrollment is the regular Premium participation baseline, not an optional hint.
- Active recurring Enrollments for a Subscription may not exceed `weeklySessionCommitment`. That commitment means guaranteed placements/cadence, not a weekly Booking or consumption ceiling.
- Future-dated Enrollment reserves future capacity. Pause preserves Enrollment and recurring seat. A paid Subscription without placement is pending placement and has no schedule guarantee.

### Calendar, occurrence, capacity, and Session

- Running Class is recurring intent. `ProjectedOccurrence` is deterministically resolved future delivery from recurrence, Operating Calendar, and dated overrides without required persistence.
- `Session` is the canonical materialized dated delivery occurrence. A shared Occurrence Resolver drives projection, capacity planning, projected completion, and materialization.
- Materialization occurs from a configurable rolling operational horizon, a demand-triggered dated action, or an authorized operational dated override.
- Calendar Exclusion initially supports `HOUSE`, `PATH`, and `RUNNING_CLASS` and applies before normal materialization.
- Session lifecycle is `SCHEDULED -> DELIVERED | CANCELLED | INTERRUPTED`. Historical cancelled/replaced Sessions are not silently deleted; recovery is a new explicit Session.
- Capacity distinguishes `optimalCapacity` and optional `hardCapacity`, resolving `AVAILABLE`, `ABOVE_OPTIMAL`, or `HARD_BLOCKED`. Only true physical/resource hard capacity blocks. Temporary dated space does not sell the recurring seat owned by Enrollment.

### Participation, Attendance, Visit, and diary

- `Registration` is pre-canonical intake.
- `Booking` is a policy-bound one-occurrence discretionary participation outside recurring Enrollment. Regular Premium attendance does not require Booking.
- A narrow participation-basis concept explains identity, participation reason, commercial/policy consequence, and capacity consequence. Initial reasons include `RECURRING`, `EXPLORE`, `MAKE_UP`, `PAID_EXTRA`, `CAMPAIGN_EVENT`, `AUTHORIZED_EXCEPTION`, `OCCURRENCE_SWAP`, `ADVANCE_UNIT`, and `RENEWAL_GRACE`.
- `Attendance` is actual Session delivery truth with minimal states `PRESENT` and `ABSENT`; at most one canonical Attendance exists per Student and Session. Attendance status does not encode make-up, swap, free, or payment semantics.
- `StudentVisit` is one physical House-presence interval from check-in to checkout. One Visit may contain multiple Session participations. Check-in never creates Attendance.
- Every qualifying learning participation produces Attendance and Classroom Diary, independent of product/payment source. Each qualifying Session has one accountable Learning Owner.

### Continuity and flexibility

- Pause preserves Subscription, Enrollment, and recurring seat, and suppresses normal unit consumption for affected qualifying occurrences.
- Renewal Grace is explicit and policy-bounded. It does not move the predecessor completion boundary; if a successor is purchased, Grace occurrences settle against successor purchased units while retaining `RENEWAL_GRACE` provenance.
- Subscription Extension is provenance-bearing and distinguishes time extension from `SERVICE_GRANT`.
- Same-Path flexibility includes occurrence swap, advance unit, make-up, and atomic Schedule Transfer. Transfer acquires destination capacity before releasing the source seat.

### Open Studio

- Open Studio is a new universal PLG capability across `FREE -> PREMIUM -> SPECIALTY`, not the Free product layer and not a semantic continuation of current weekly Explore/access-offer state.
- Experience types are `KHAM_PHA`, `PREMIUM`, and `SPECIALTY`. Regular enrolled Premium learning remains Enrollment-driven and does not use Open Studio Booking.
- `OpenStudioPass` is a distinct entitlement: not a Service Unit, money/credit, Booking, or Session. Default policy is one monthly Path-scoped Pass per House Member per Path, with quantity/expiry/carry governed by Policy Center.
- Bring-a-Friend is a distinct sponsored, cross-Path Pass class for a new guest. A sibling or guest remains Registration/pre-canonical until qualifying Attendance promotion. Specialty exposure retains the actual Specialty linkage.

## Rationale

The decision gives each fact one owner: durable identity and membership, commercial entitlement, recurring schedule ownership, dated delivery, discretionary participation, actual attendance, physical presence, and PLG entitlement no longer stand in for each other. Derived occurrence and unit projections support future planning without manufacturing rows as authority. Append-only movements and provenance preserve commercial and learning explanations while the greenfield data authority removes accidental compatibility constraints from mock prototypes.

## Alternatives considered

- Evolve the existing Trial/weekly-claim/Booking schema in place: rejected because it preserves the wrong semantic boundaries.
- Treat Booking as a universal participation entity: rejected because recurring Premium participation is Enrollment-driven and Attendance is independent truth.
- Materialize every future occurrence and every purchased unit: rejected because deterministic projections and an append-only movement ledger provide authority with less row churn.
- Treat Open Studio as the Free tier or reuse weekly Explore claims: rejected because Open Studio is universal PLG across all product depths.
- Preserve multi-weekday Running Classes: rejected because recurring seat ownership and capacity require one exact weekly operational slot per class.

## Consequences

- Learner/delivery modules, persistence, transports, tests, and D1 schema require a later greenfield runtime rebase.
- Current learner/delivery rows may be erased in that later approved migration; no schedule ownership or legacy Open Studio semantics must be reconstructed.
- Existing opaque learner references in audit history may remain.
- Generic command receipts remain platform infrastructure, but the `command_receipt_registration_state` trigger must be removed or replaced before legacy Registration persistence is retired.
- Technical handoffs must define persistence, transaction boundaries, permissions, policy payloads, audit events, stable errors, cutover ordering, and destructive migration safeguards before runtime implementation starts.

## Invariants

- Student is not an authenticated User; Parent authentication is not Membership.
- Free House Membership persists independently of paid Subscription.
- Product depth is not person identity.
- Service Units are append-only, derived-balance, Subscription/Path-bound entitlements.
- Running Class has exactly one weekly slot; recurring Enrollment owns recurring capacity.
- Projected Occurrence and materialized Session remain distinct.
- Booking is discretionary one-occurrence participation outside recurring Enrollment.
- Attendance is minimal delivery truth; Visit/check-in is not Attendance.
- Open Studio Pass is distinct from Subscription units, money, Booking, and Session.
- Audit/platform domains remain preserved during the learner rebase.

## Migration / rollout

This ADR authorizes governance only. It does not authorize runtime edits, migrations, D1 deletion, deployment, or cross-repository implementation.

The later runtime rebase may erase current mock learner/delivery rows covering parents/students, registrations, trials, paths, syllabi, Running Classes/weekdays, Sessions, subscriptions/pauses, Enrollments, Bookings/access decisions, weekly Explore claims, learner capacity holds, Attendance, and mock Open Studio state. It must preserve platform domains listed in Context, preserve opaque audit history, explicitly decouple command receipts from legacy registrations, and pass a separate destructive-boundary review.

## Supersedes / superseded by

Supersedes ADR 0007 where its decisions conflict with this ADR, including optional Enrollment, automatic Trial, premium-home/weekly-Explore Booking semantics, weekly Booking quota interpretation, date-driven service end authority, and the old access model.

Also supersedes conflicting learner/delivery decisions in ADRs 0006, 0009, 0020, and 0022 while leaving their historical text intact. Unaffected authentication, canonical identity, audit, Access Control, media, Center, Operating Cycle, Workforce, and Policy Center decisions continue to apply.

ADR 0039 and the approved `TPP-OS` / `PLT-PARTICIPATION` bounded integration supersede this ADR only for `OPEN_STUDIO_DISCOVERY`: the shared `StudentVisit` is Center presence rather than proof of House Membership, discovery `PRESENT` creates canonical Participation/Attendance without Classroom Diary or Session Learning Owner, and first qualifying discovery Attendance may establish shared Student/Guardian truth without creating Free House Membership. All `HOUSE_PATH` learner-delivery, Diary/Learning Owner, Membership, and recurring-learning semantics in this ADR remain unchanged.
