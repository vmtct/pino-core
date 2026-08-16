# ADR 0015: Open Studio Booking lifecycle, Free active-booking guard, and cancellation provenance

## Status

Accepted

## Context

ADR 0007 established Booking as the canonical Student reservation for a Session, but the current implementation creates a Booking directly as `confirmed` and atomically confirms capacity plus the weekly Explore claim.

The approved Piner Open Studio experience now requires a Staff confirmation step after a Parent asks to join a Session. The Founder has resolved the ambiguity: the Parent request itself creates the canonical Booking, but that Booking begins in a pending state. A Free Student may hold only one active Open Studio Booking at a time. The family must also be able to cancel when plans change, and cancellation history must remain auditable rather than deleting the Booking.

This decision also needs to preserve the existing weekly Free Explore rule: a confirmed Open Studio participation consumes the weekly allowance, cancellation before Session start releases it, and no-show retains it.

The current persistence foundation already contains a `holding` Booking status and active/confirmed capacity-hold states, but the Booking service bypasses that state and creates `confirmed` rows directly. The new product behavior therefore changes the Booking command lifecycle without changing Booking ownership.

## Decision

### Request creates the canonical Booking

When an eligible Parent requests an Open Studio Session for a canonical Student, Core creates a canonical Booking immediately.

Learner-facing/domain semantics are `PENDING` until Staff resolves the request.

The existing persistence token `holding` may be used as the compatibility representation for `PENDING` during migration, but public/domain contracts must expose one unambiguous pending meaning. A later migration may rename the storage token if that produces a cleaner contract; the product invariant is the state semantics, not the historical token.

There is no separate durable `OpenStudioRequest` entity in front of Booking for this flow.

Conceptual lifecycle:

`ELIGIBLE -> Booking(PENDING) -> CONFIRMED | REJECTED | CANCELLED`

A confirmed Booking may later become `ATTENDED`, `NO_SHOW`, or `CANCELLED` according to the existing attendance/cancellation rules. A stale pending Booking may become `EXPIRED` under an operational expiry policy.

### One active Free Open Studio Booking per Student

For Free Explore, a Student may have at most one active Open Studio Booking at a time.

For this invariant, active means a Booking whose effective lifecycle is `PENDING` or `CONFIRMED` and which has not reached a terminal state.

While such a Free Booking exists, Core must reject creation of another Free Open Studio Booking for that Student, even if the Parent selects a different Session.

This active-booking guard is distinct from the weekly Explore claim. It prevents multiple simultaneous pending/confirmed Free Bookings; the weekly claim continues to govern whether a confirmed/attended/no-show participation has consumed that week's Free allowance.

The guard must be enforced with a database-authoritative, race-safe mechanism in the same atomic boundary as Booking creation. A frontend/service pre-check alone is not sufficient.

### Capacity while pending

A pending Booking may use the existing capacity-hold mechanism as a temporary active hold rather than a confirmed allocation.

Creation of a pending Booking should therefore create an `active` Booking capacity hold when capacity is being held for the request. Hold expiry remains an operational/configuration policy rather than a learner entitlement.

When Staff confirms:

- Core revalidates/reacquires capacity when necessary;
- the capacity hold becomes confirmed atomically with the Booking transition;
- if capacity is no longer available, confirmation must not partially succeed.

A rejected, cancelled, or expired pending Booking releases any active capacity hold.

### Weekly Explore claim begins at confirmation

A pending Free Booking does not by itself count as a confirmed weekly Open Studio participation.

For Free/Premium Explore reasons that consume weekly quota, the weekly Explore claim is acquired when Staff confirms the Booking, in the same atomic transition that confirms the Booking/capacity allocation.

This preserves the approved product meaning that the weekly Free allowance is consumed by confirmed participation, while the separate active-Free-Booking guard prevents multiple pending requests.

If a confirmed Booking is cancelled before Session start under the allowed cancellation policy, its weekly claim is released. `NO_SHOW` retains the claim, consistent with ADR 0007.

### Staff confirmation and rejection

Staff resolves a pending Booking from Team OS/authorized operations.

Supported semantic transitions include:

- `PENDING -> CONFIRMED`;
- `PENDING -> REJECTED`;
- `PENDING -> CANCELLED` when cancellation is the appropriate administrative action;
- `PENDING -> EXPIRED` under the configured stale-hold/booking policy.

`REJECTED` is distinct from cancellation: it means PINO did not accept the pending request. Rejection releases the active Free Booking guard and any pending capacity hold and does not consume the weekly confirmed allowance.

### Cancellation is a status transition, never deletion

A Booking is never physically deleted merely because a Parent or Staff cancels it.

Parent and authorized Staff may cancel while the Booking is cancellable under Session policy. The expected Piner use case is that a Parent can cancel a pending or confirmed future Booking when plans change. Staff can cancel operationally from Team OS.

Cancellation transitions the Booking to `CANCELLED` and preserves the durable record.

Cancellation provenance must be canonical and queryable:

- cancellation timestamp;
- actor type (`parent`, `staff`, or `system` when applicable);
- actor identifier where applicable;
- optional structured cancellation reason/reference;
- immutable audit event containing the same actor provenance.

The existing audit log remains required even if actor/timestamp fields are materialized on Booking for read/reporting convenience.

For a pending cancellation:

- release the active Free Booking guard;
- release any active capacity hold;
- there is no confirmed weekly claim to retain.

For a confirmed cancellation before Session start:

- release the confirmed capacity allocation as allowed by current capacity policy;
- release the weekly Explore claim as already defined by ADR 0007;
- release the active Free Booking guard.

Attendance/no-show remain separate downstream facts and are not rewritten into cancellation.

### Transaction boundaries

The lifecycle transitions must remain transaction-sensitive.

At minimum:

**Create pending Booking** atomically commits the Booking, access-decision snapshot, active Free Booking guard when applicable, temporary capacity hold when applicable, command receipt, and audits.

**Confirm Booking** atomically commits the Booking transition, capacity confirmation/reacquisition, weekly Explore claim when applicable, command receipt, and audits.

**Reject/cancel/expire pending Booking** atomically commits the terminal transition, release of active Free Booking guard/capacity hold, command receipt, and audits.

**Cancel confirmed Booking** atomically commits cancellation plus release of capacity/weekly claim where policy permits, provenance, command receipt, and audits.

## Rationale

Using Booking as the durable record from the moment a Parent requests keeps the domain simpler than introducing a second reservation-like entity whose only purpose is to become a Booking later.

It also matches the existing persistence foundation, which already anticipated a holding/confirmed lifecycle and active/confirmed capacity holds. The main drift is in the current service command, not in the ownership model.

Separating the active-Free-Booking guard from the weekly Explore claim keeps two different business constraints explicit:

- only one Free reservation may be in flight at a time;
- confirmed participation is still limited by the weekly Explore policy.

Preserving cancelled/rejected rows plus actor provenance provides operational history, supportability, and auditable Parent-vs-Staff actions without relying on destructive deletes.

## Alternatives considered

### Separate OpenStudioRequest entity before Booking

Rejected. It duplicates reservation identity and complicates transition/capacity/audit ownership when the Founder has defined the request itself as a Booking.

### Continue creating Bookings directly as confirmed

Rejected. It collapses Parent intent and Staff acceptance into one state and contradicts the approved operating flow.

### Let frontend prevent a second Free pending Booking

Rejected. It is race-prone and allows another client/surface to violate the invariant.

### Consume weekly Explore quota at pending creation

Rejected as the primary semantic rule. Pending blocks another Free Booking through the active-booking guard, while weekly quota remains tied to confirmation/participation semantics.

### Delete cancelled Bookings

Rejected. It destroys audit history and makes Parent/Staff cancellation provenance impossible to reconstruct reliably.

## Consequences

- Booking creation APIs/services must stop returning `confirmed` immediately for this Open Studio flow.
- Core needs an explicit Staff confirm/reject command surface.
- Core needs a race-safe one-active-Free-Booking guard.
- Existing capacity-hold infrastructure can be reused in its active state before confirmation.
- Weekly Explore claim creation moves to the confirmation transaction for this flow.
- Cancellation must support Parent and Staff actors and record provenance.
- TOS must surface pending Bookings and Staff actions.
- Piner can manage/cancel the authorized Student's pending/confirmed Booking and render who cancelled when relevant.
- Existing confirmed historical Bookings remain valid and do not need to be rewritten.

## Invariants

- Booking is canonical from the moment an eligible Open Studio request is submitted.
- `PENDING` is not `CONFIRMED`.
- A Free Student has at most one active Open Studio Booking at a time.
- The active-Free-Booking guard and weekly Explore claim are separate constraints.
- Weekly Free allowance is not considered confirmed-consumed merely because a Booking is pending.
- Booking cancellation/rejection never deletes the Booking row.
- Cancellation actor/time provenance is canonical and audited.
- Parent and Staff cancellation are distinguishable.
- Capacity and weekly-claim side effects transition atomically with Booking state.
- Attendance remains distinct from Booking confirmation/cancellation.

## Migration / rollout

Do not edit historical migration `0004_membership_enrollment_access_booking.sql` in place.

A future migration/implementation slice should:

1. reconcile the current `holding` storage token with the approved `PENDING` contract;
2. add/support `REJECTED` if it is not already represented canonically;
3. add canonical cancellation actor/reason metadata or an equivalent queryable projection while retaining immutable audit events;
4. add a race-safe one-active-Free-Booking constraint/guard;
5. change Booking creation to pending + temporary capacity hold rather than direct confirmation;
6. add Staff confirm/reject commands;
7. move weekly Explore claim acquisition to the confirmation transition for this flow;
8. extend cancellation to pending and Staff-originated actions;
9. update read contracts/tests for lifecycle and history.

Exact table/index names are implementation details, but the invariants above are not.

## Supersedes / superseded by

This ADR supersedes only the Booking creation/confirmation/capacity/weekly-claim timing and cancellation-lifecycle portions of ADR 0007 for the approved Open Studio request flow.

ADR 0007 remains authoritative for the broader Subscription/Enrollment/Access Policy model, Explore week definition, no-show claim retention, and other unaffected membership rules.
