---
title: Member Session Access
feature_id: member-session-access
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; legacy Explore/Booking ADRs are evidence only
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: docs/adr/0006-open-studio-delivery.md, docs/adr/0007-membership-access-booking.md
code_modules:
---

# Member Session Access

## Intent

Define canonical access decisions and participant/lifecycle boundaries for physical Sessions surfaced to authenticated members, while keeping Session family, eligibility, age fit, Booking, pre-canonical Registration, confirmation, capacity, cancellation, and Attendance distinct.

The governing doctrine proposed from the strongest current + legacy evidence is:

> Session family != access decision != age-fit decision != Booking != Registration != Confirmation != Attendance.

This feature is intentionally separate from Piner Explore presentation.

## Current-main versus legacy conflict

Current canonical main/ADR 0007 treats an admitted member Booking as confirmed inside the Booking transaction.

The pre-Governance Piner branch later introduced a materially different operating flow:

`eligible Parent request -> Booking(PENDING) -> Staff CONFIRMED | REJECTED | CANCELLED`

with temporary capacity hold, weekly Explore claim acquired at confirmation, and cancellation provenance.

That legacy ADR never became current-main governance authority. The conflict is now explicit and requires Founder re-approval before this feature can become `APPROVED`.

## Session families

Legacy product evidence distinguishes two physical experience families:

- `OPEN_STUDIO` -> compact learner-facing `Khám Phá`;
- `PREMIUM_SESSION` -> compact learner-facing `Premium`.

Recommendation: preserve these as canonical Session/access-offer family semantics without requiring Piner UI labels to become database identity.

Exact schema may be Session metadata or a canonical access-offer/session-family relation; technical readiness must fit current Session/access-offer architecture rather than copy legacy tables.

## Current-Student Booking path

Recommended future lifecycle for an authenticated Parent registering the currently authorized Student:

`eligibility -> Booking(PENDING) -> CONFIRMED | REJECTED | CANCELLED`

Attendance occurs later and remains separate.

Rules:

- the Parent request creates Booking directly; there is no separate durable `OpenStudioRequest` before Booking;
- `PENDING` is not confirmation;
- Booking is never physically deleted on reject/cancel;
- cancellation preserves actor/time/reason provenance;
- Parent may cancel their authorized Student's cancellable future Booking through member authorization;
- Staff confirm/reject/cancel uses TOS authorization;
- Attendance is never inferred from Booking confirmation.

## Capacity while pending

Recommendation:

- pending Booking may hold one seat through a temporary capacity hold;
- confirmation atomically confirms/reacquires capacity as needed;
- rejected/cancelled/expired pending Booking releases active hold;
- final-seat races remain database-authoritative under existing Session capacity doctrine.

Exact pending-hold expiry is operational/configuration policy, not learner entitlement.

## Explore weekly claim and active Booking

Recommended latest Piner semantics:

- weekly Explore claim is acquired at **Staff confirmation**, not pending creation;
- pending does not consume the confirmed weekly claim;
- a separate active-Booking invariant prevents disallowed multiple simultaneous pending/confirmed Explore Bookings where the access class requires it;
- cancellation before Session start releases claim/capacity according to policy;
- no-show retains the claim;
- Trial/Experience may intentionally allow multiple Bookings in the same weekly window subject to capacity/conflict/other constraints.

The active-Booking rule and the weekly claim are different constraints and must not be represented by one frontend counter.

## Proposed member access matrix

### Active Experience

Because Membership Continuity grants the Premium learning-access class during active Experience:

- Open Studio/Khám Phá may be registered when otherwise eligible;
- Premium Session may be registered when otherwise eligible;
- multiple member Bookings may be allowed in the same weekly window under Experience policy;
- capacity, schedule conflict, confirmation, cancellation, and Attendance rules still apply.

### Active paid Premium

Latest product evidence intentionally differs from Experience:

- Open Studio/Khám Phá remains registerable under applicable Explore eligibility/active-Booking rules;
- Premium Session remains visible to Piner but is **not bookable** under the current baseline;
- this access difference belongs to Member Session Access, not to generic Membership Continuity.

### Paused paid Premium — recommendation for Founder review

Treat Pause like current Premium-learning-inactive for this physical access projection:

- Khám Phá may remain available when its own eligibility permits;
- Premium Session remains locked/not bookable;
- historical Membership/Journey state is unchanged.

### Experience ended / paid Premium ended

- Khám Phá may remain available when canonical Explore eligibility permits;
- Premium Session remains locked/not bookable;
- lifecycle provenance remains owned by Membership Continuity.

### Never-Premium Explore state

- Khám Phá may be available under current Explore eligibility;
- Premium Session remains locked/not bookable;
- Piner may show the Premium family for discovery without granting access.

## Age-fit metadata and acknowledgement

Physical Session/access offer may expose canonical target-age metadata.

Age fit is a product safety/context decision, separate from eligibility/capacity.

### Active Experience + current Student mismatch

Legacy direction:

- warn clearly;
- require explicit Parent acknowledgement;
- allow the authorized current Student Booking flow to continue during Experience;
- preserve auditable evidence that mismatch was shown/acknowledged;
- acknowledgement does not change Student birth profile or claim pedagogical fit.

### Paid / Paused / Ended Premium mismatch

Legacy direction:

The Parent may intentionally register a different child/sibling instead of the current Student.

That branch:

- states current Student does not fit target age;
- requires acknowledgement that another child will attend;
- collects at minimum participant name + age;
- creates a durable pre-canonical `Registration` for that participant;
- does **not** create/mutate a Booking for the authorized current Student.

The new participant Registration is not an `OpenStudioRequest`; it uses the canonical pre-canonical Registration boundary where technically compatible.

Whether a never-Premium authenticated Parent should receive the same sibling branch is not yet approved and is listed as a Founder decision below.

## Registration path for another participant

Current main already establishes:

- Registration is pre-canonical and one-child-specific;
- Registration may hold capacity;
- Staff confirmation/cancellation and later Attendance are separate;
- eligible Attendance can participate in canonical identity promotion;
- Registration and Booking are different concepts.

Therefore the preferred reconciliation is to reuse/evolve the canonical Registration capability for a sibling/other child rather than invent a Piner-only participant object.

Technical readiness must verify that current public Registration lifecycle/fields can safely represent authenticated-member-origin Registration provenance without weakening pre-canonical identity rules.

## Access Control

### Parent/member

Current-Student reads/create/cancel require:

`valid member session -> canonical Parent -> authorized current Student -> owning Session/access policy -> Booking action`

A supplied Booking/Student/Session ID never proves ownership.

Other-child Registration does not make that child an authorized Student. It remains pre-canonical intake until normal canonical promotion rules apply.

### TOS permission proposal

Candidate keys:

- `session.booking.view`
- `session.booking.confirm`
- `session.booking.reject`
- `session.booking.cancel`
- `session.registration.view`
- `session.registration.confirm`
- `session.registration.cancel`

Proposed valid scopes: `GLOBAL | CENTER | PATH | RUNNING_CLASS`, provided the target Session/Booking/Registration resolves canonically inside the assignment scope.

Existing/future `session.attendance.submit` remains separate because confirmation is not Attendance.

Exact keys require Founder approval before this feature becomes authority.

## Platform Foundations Review

### F1 — IN_PROGRESS

Current canonical Session, access offer, Booking, Registration, capacity, Membership, and Parent/Student identities exist in main. Need exact reconciliation of Session-family metadata and member-origin Registration provenance.

### F2 — GAP

Need final member authorization, staff permissions/scopes/context, age-acknowledgement trust boundary, and explicit deny cases.

### F3 — GAP

Need approved Booking lifecycle, pending-hold expiry semantics, Registration lifecycle compatibility, weekly window/effective-time behavior, cancellation/no-show transitions, and age acknowledgement time/provenance.

### F4 — GAP

Need race-safe one-active-Booking constraint where applicable, confirmation/claim/capacity transaction, idempotent create/confirm/reject/cancel, cross-participant protection, and conflict rules.

### F5 — GAP

Material events include pending Booking creation, confirmation/rejection/cancellation, age-mismatch acknowledgement, other-participant Registration creation, and staff lifecycle actions with actor provenance.

### F6 — IN_PROGRESS

- Session family/access matrix = Member Session Access policy;
- weekly Explore claim/active Booking = access policy;
- capacity = Session invariant/current delivery policy;
- pending hold expiry = operational/config policy;
- Membership provenance = consumed, not duplicated;
- Piner labels = presentation/CMS.

### F7 — GAP

Need stable outcomes for access denied/locked, age mismatch requiring acknowledgement, active Booking conflict, weekly claim conflict, capacity full, stale Booking transition, unauthorized Student/Booking, Registration identity error, and dependency failure.

## Founder Review / Decisions Required

1. **Booking lifecycle conflict:** approve the Piner target `Booking(PENDING) -> Staff CONFIRMED/REJECTED` for member Open Studio/physical requests, superseding ADR 0007's direct-confirm timing for this flow, or retain direct-confirm?
2. Confirm weekly Explore claim begins at Staff confirmation while pending is governed by a separate active-Booking guard.
3. Confirm active Experience can book both Khám Phá and Premium Session, while active paid Premium cannot book Premium Session under v1.
4. Confirm Paused Premium uses the same physical-access projection as ended Premium: Khám Phá according to eligibility, Premium Session locked.
5. Confirm Trial/Experience age mismatch may proceed for the current Student after explicit auditable acknowledgement.
6. Confirm paid/paused/ended age mismatch may branch to canonical pre-canonical Registration for another child and must never mutate current Student Booking.
7. Decide whether the same sibling/other-child branch is available from a never-Premium authenticated Piner context, or whether that case routes to the separately governed public Open Studio registration flow.
8. Confirm the proposed TOS Booking/Registration permission decomposition/scopes.

## Technical Readiness

Not ready. After Founder approval, current-main design must define Session-family/access-offer representation, Booking state migration, capacity-hold/weekly-claim transitions, active-Booking constraint, Registration reuse/provenance, age metadata/ack evidence, member/TOS APIs, idempotency/concurrency, audit, errors, and regression coverage against current Registration/Attendance/Booking behavior.

Do not cherry-pick legacy ADR 0015 or branch persistence directly.

## Related

- `../approved/member-authentication.md`
- `../approved/membership-continuity.md`
- `../current/open-studio.md`
- `../current/membership-access-booking.md`
- `../current/registration-attendance.md`
- `../current/session-management.md`
- `../../adr/0006-open-studio-delivery.md`
- `../../adr/0007-membership-access-booking.md`

Legacy evidence:

- `feat/founder-docs-local-preview:docs/features/approved/piner-explore-session-types.md`
- `feat/founder-docs-local-preview:docs/adr/0015-open-studio-booking-lifecycle.md`
