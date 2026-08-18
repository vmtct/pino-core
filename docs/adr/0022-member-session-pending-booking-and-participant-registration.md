# ADR 0022: Member Session requests use pending Booking and canonical Registration for another child

## Status

Accepted

Date: 2026-08-18

## Context

ADR 0007 established Booking as the canonical Student reservation for one Session and described admitted Bookings as confirmed inside the access/capacity transaction. Later Piner product work introduced a materially different member operating flow in which a Parent request requires Staff confirmation before becoming a committed visit.

That later work also exposed a participant-identity distinction: an authenticated Parent may sometimes intentionally register a different child/sibling when the currently authorized Student does not match the target age. The current Student is canonical and therefore uses Booking; the different child is not yet an authorized Student and must remain in the existing pre-canonical Registration boundary.

Governance reconciliation under issue #12 has now re-approved these decisions against current `main` rather than importing the legacy ADR/runtime.

## Decision

### 1. Current-Student member request creates Booking(PENDING)

For the governed authenticated member physical-session flow, an eligible Parent request for the currently authorized Student creates the canonical Booking immediately in a pending semantic state.

Conceptual lifecycle:

`ELIGIBLE -> Booking(PENDING) -> CONFIRMED | REJECTED | CANCELLED`

Attendance remains separate and occurs later.

There is no separate durable `OpenStudioRequest` entity in front of Booking for the current Student.

### 2. Staff confirmation is explicit

A pending Booking does not represent a committed/confirmed visit.

Authorized Staff may confirm, reject, or cancel according to domain policy. Confirmation is a privileged server action and must use canonical TOS authorization.

### 3. Capacity may be held while pending

A pending Booking may create a temporary active capacity hold. Confirmation atomically confirms/reacquires capacity as needed. Reject/cancel/operational expiry releases the pending hold.

Final-seat admission remains database-authoritative under the existing delivery/capacity architecture.

### 4. Weekly Explore claim begins at confirmation

For access routes that consume the weekly Explore claim, a pending Booking does not consume the confirmed weekly claim.

The claim is acquired at Staff confirmation in the same correctness-sensitive boundary as Booking confirmation/capacity.

A separate active-Booking guard prevents disallowed multiple simultaneous pending/confirmed Bookings where the applicable access policy requires it. The active-Booking guard and weekly claim are different constraints.

### 5. Experience and paid Premium may have different physical-session access

Member Session Access may distinguish Experience-specific physical benefits from generic Premium learning access.

Approved v1 baseline:

- active Experience may register both `OPEN_STUDIO` and `PREMIUM_SESSION` when otherwise eligible;
- active paid Premium may register eligible `OPEN_STUDIO` but not `PREMIUM_SESSION`;
- paused/ended/never-Premium states may use eligible `OPEN_STUDIO` but cannot book `PREMIUM_SESSION` under v1.

This feature-specific matrix does not redefine Membership Continuity's generic learning-access class.

### 6. Experience age mismatch may continue for the current Student after acknowledgement

For active Experience, an Open Studio target-age mismatch may continue on the current Student Booking path only after explicit Parent acknowledgement. The acknowledgement is auditable and does not mutate birth/profile data.

### 7. Another child uses canonical pre-canonical Registration

For paid, paused, ended, or never-Premium authenticated member contexts, an age mismatch may branch to intentional registration of another child/sibling.

That path:

- collects at least participant name and age;
- creates a durable pre-canonical `Registration`;
- records acknowledgement/provenance as required;
- does not create or mutate a Booking for the current authorized Student;
- does not auto-create a Student, guardianship, or canonical relationship.

The authenticated origin may be recorded, but the participant remains pre-canonical until the normal trusted Registration/Attendance/identity-promotion process resolves identity.

### 8. Cancellation/rejection preserve history

Booking and Registration lifecycle changes use status transitions rather than destructive deletion. Actor/time/reason provenance and audit are preserved where material.

## Rationale

A pending Booking preserves one canonical reservation identity from the moment the Parent asks to join while still distinguishing Parent intent from Staff acceptance.

Keeping the weekly claim at confirmation preserves its meaning as confirmed participation/access consumption, while a separate active-Booking guard solves the different problem of multiple in-flight requests.

Reusing canonical Registration for another child avoids creating a Piner-only sibling entity and preserves the existing pre-canonical identity boundary. An authenticated Parent is not sufficient evidence to treat a different named child as an already authorized Student.

## Alternatives considered

### Keep direct-confirm Booking from ADR 0007

Rejected for this governed member-request flow because it collapses Parent intent and Staff acceptance and does not match the approved operating model.

### Create a separate OpenStudioRequest before Booking

Rejected. It duplicates reservation identity for the current canonical Student.

### Consume weekly claim at pending creation

Rejected. Pending request and confirmed weekly participation are separate concepts. The active-Booking guard handles in-flight exclusivity.

### Create a PinerSibling or guest object for another child

Rejected. Current Core already has a pre-canonical Registration boundary suited to one-child intake and later identity promotion.

### Auto-match/create sibling Student from name + age

Rejected. It weakens identity and guardianship trust rules and risks silent merge/duplication.

## Consequences

- current direct-confirm Booking runtime is not the approved future behavior for this member flow;
- implementation needs an explicit pending Booking state/contract and Staff confirm/reject operations;
- confirmation transaction must coordinate Booking state, capacity, weekly claim, command idempotency, and audit where applicable;
- a race-safe active-Booking guard is required independently from weekly claim;
- Piner may show locked Premium Sessions without granting booking access;
- member-origin other-child Registration must preserve pre-canonical identity semantics;
- current historical confirmed Bookings remain historical facts and are not rewritten merely because future flow changes.

## Invariants

- Booking is canonical from current-Student request submission.
- `PENDING` is not `CONFIRMED`.
- Booking confirmation is not Attendance.
- Weekly claim and active-Booking guard are separate constraints.
- Another child uses Registration, not current-Student Booking.
- Authenticated Parent origin does not auto-authorize the other child as a canonical Student.
- cancellation/rejection do not erase durable lifecycle history.
- capacity correctness remains database-authoritative.
- UI labels/visibility never substitute for access or authorization.

## Migration / rollout

Implementation must occur from current canonical `main` through a future `READY_FOR_CODEX` handoff.

Technical readiness must define:

- storage/domain representation of `PENDING` and `REJECTED` against current Booking schema;
- compatibility for existing confirmed historical Bookings;
- pending capacity-hold lifecycle/expiry;
- active-Booking database guard;
- confirmation transaction and weekly-claim timing;
- cancellation provenance;
- authenticated-member-origin Registration provenance;
- age-fit metadata/acknowledgement evidence;
- Parent and TOS APIs/authorization;
- idempotency/concurrency and regression tests.

Do not cherry-pick legacy ADR 0015, legacy migrations, or branch runtime wholesale.

## Supersedes / superseded by

This ADR supersedes only the **direct Booking confirmation timing and related claim/capacity timing for the governed authenticated member-request flow** in ADR 0007.

ADR 0007 remains authoritative for its unaffected Subscription/Enrollment model, Explore-week definition, broader access architecture, no-show claim retention, renewal overlap rules, and Pause semantics unless separately superseded.

ADR 0006 remains authoritative for the existing canonical Registration/pre-canonical intake, capacity, Attendance, and identity-promotion boundaries unless separately superseded.

## Related

- `0006-open-studio-delivery.md`
- `0007-membership-access-booking.md`
- `../features/approved/member-session-access.md`
- `../features/approved/membership-continuity.md`
- `../features/current/registration-attendance.md`
