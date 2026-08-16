---
title: Open Studio
spec_status: RECONSTRUCTED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-web, pino-team-os, pino-core
related_adrs: 0006, 0007, 0009, 0011, 0012, 0015
code_modules: src/modules/delivery, src/transport/http/routes/open-studio.ts, src/transport/founder/founder-transport.ts
---

# Open Studio

## Intent

Expose bounded, real PINO Session availability to families and accept public registrations without making the public website the owner of capacity, eligibility, or delivery rules.

## Current implemented behavior

- Public clients can list upcoming Open Studio Sessions and read a Session detail.
- A family can submit one Public Registration for a Session with an idempotency key.
- A successful Public Registration submission creates a one-seat capacity hold.
- Founder Ops can inspect registrations, confirm or cancel them, and later record attended or no-show outcomes.
- Core membership/access policy separately owns canonical Explore eligibility/claims for canonical Students.

## Current domain rules

- Running Class expresses recurring schedule intent; Session is dated runtime truth.
- Session owns effective capacity and availability is derived rather than directly edited.
- D1 constraints/triggers are the authoritative final-seat concurrency boundary.
- Open Studio is a Session access offer, not a curriculum entity.
- Public Registration remains pre-canonical intake for a family/learner that has not yet resolved to the canonical Student Booking flow.
- Public surfaces must not duplicate Core-owned weekly Explore eligibility as frontend truth.

## Approved target extension not yet implemented

Approved Open Studio/Piner specs plus ADR 0015 now distinguish two intake situations that must not be collapsed:

### Pre-canonical guest intake

A genuinely new/unresolved public guest may continue to use Public Registration as pre-canonical intake until identity/Student resolution permits a canonical Booking flow.

The existing Public Registration model remains current implemented behavior for this case.

### Known canonical Student / Free learner

When the guest/member flow resolves to a canonical Student and Core says a Free Open Studio Booking may be created:

- Core pre-checks weekly eligibility and the one-active-Free-Booking invariant;
- final request submission creates canonical `Booking(PENDING)` rather than another durable request entity;
- Staff confirms/rejects that Booking;
- confirmed Booking acquires weekly Explore claim/capacity confirmation under ADR 0015;
- Parent/Staff cancellation changes Booking status and preserves actor/audit history rather than deleting the Booking.

For the anonymous phone-only guest pre-check, ADR 0012 still limits disclosure to coarse eligibility/blocker outcomes. Detailed active Booking information requires the appropriate authenticated/authorized member surface.

Do not treat this approved target as already implemented merely because this reconstructed Open Studio feature is otherwise `IMPLEMENTED`.

## UX implications

- Public surfaces display only canonical Session availability returned by Core.
- Sold-out Sessions must not be presented as bookable.
- Registration/Booking submission must be retry-safe through idempotency.
- Founder UI should make pending/holding, confirmed, rejected/cancelled, attended, and no-show outcomes distinguishable for canonical Bookings once ADR 0015 is implemented.
- Known eligibility/active-Booking conflicts should be stopped before creating another Booking.
- Pending Free Booking is primarily a manage/cancel-existing-booking state; confirmed weekly blocking may also surface Premium discovery.

## Acceptance Criteria

Current reconstructed behavior:

- Public Open Studio can list bounded future Sessions from Core.
- A valid Public Registration can claim capacity without overbooking the Session.
- Duplicate network retries do not create duplicate logical registrations.
- Founder can confirm/cancel registrations and record attendance outcomes.

Approved future cutover must preserve Public Registration for truly pre-canonical intake while routing known canonical Students through the pending Booking lifecycle rather than duplicating reservation entities.

## Related

- `docs/features/approved/open-studio-guest-eligibility.md`
- `docs/features/approved/piner-open-studio-request-flow.md`
- `docs/features/current/membership-access-booking.md`
- ADR 0006 — Open Studio delivery and capacity.
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0009 — Running Class, Syllabus, and Session resolution.
- ADR 0011 — Founder read contract completion.
- ADR 0012 — Open Studio guest eligibility privacy exception.
- ADR 0015 — Open Studio Booking lifecycle, Free active-booking guard, and cancellation provenance.
