---
title: Open Studio
spec_status: RECONSTRUCTED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Reconstructed from current code and accepted ADRs; founder review required
surfaces: pino-web, pino-team-os
related_adrs: 0006, 0007, 0009, 0011, 0012
code_modules: src/modules/delivery, src/transport/http/routes/open-studio.ts, src/transport/founder/founder-transport.ts
---

# Open Studio

## Intent

Expose bounded, real PINO Session availability to families and accept public registrations without making the public website the owner of capacity, eligibility, or delivery rules.

## Behavior

- Public clients can list upcoming Open Studio Sessions and read a Session detail.
- A family can submit one Public Registration for a Session with an idempotency key.
- A successful submission creates a one-seat capacity hold.
- Founder Ops can inspect registrations, confirm or cancel them, and later record attended or no-show outcomes.
- Core membership/access policy separately owns canonical Explore eligibility/claims for canonical Students.

## Domain Rules

- Running Class expresses recurring schedule intent; Session is dated runtime truth.
- Session owns effective capacity and availability is derived rather than directly edited.
- D1 constraints/triggers are the authoritative final-seat concurrency boundary.
- Open Studio is a Session access offer, not a curriculum entity.
- Public Registration remains pre-canonical intake until eligible attendance promotes identity.
- Public surfaces must not duplicate Core-owned weekly Explore eligibility as frontend truth.

## Approved target extension not yet implemented

`docs/features/approved/open-studio-guest-eligibility.md` adds Founder-approved behavior that is still `NOT_STARTED`:

- after the guest enters a phone number, Core should pre-check the minimum weekly Free Open Studio eligibility before accepting another request;
- if a confirmed Free Open Studio booking already consumes the weekly allowance, the public flow should block a new request before submission;
- this specific pre-check does not require OTP but may reveal only the coarse weekly-limit outcome defined by ADR 0012;
- Staff confirmation remains a separate operational gate for otherwise eligible submitted requests.

Do not treat this approved target as already implemented merely because this reconstructed feature is otherwise `IMPLEMENTED`.

## UX Implications

- Public surfaces display only canonical Session availability returned by Core.
- Sold-out Sessions must not be presented as bookable.
- Registration submission must be retry-safe through idempotency.
- Founder UI should make holding, confirmed, cancelled, attended, and no-show outcomes distinguishable.
- Once the approved guest-eligibility extension is implemented, known weekly-limit conflicts should be stopped before request creation rather than sent to Staff for avoidable rejection.

## Acceptance Criteria

Current reconstructed behavior:

- Public Open Studio can list bounded future Sessions from Core.
- A valid registration can claim capacity without overbooking the Session.
- Duplicate network retries do not create duplicate logical registrations.
- Founder can confirm/cancel registrations and record attendance outcomes.

## Related

- `docs/features/approved/open-studio-guest-eligibility.md`
- `docs/features/current/membership-access-booking.md`
- ADR 0006 — Open Studio delivery and capacity.
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0009 — Running Class, Syllabus, and Session resolution.
- ADR 0011 — Founder read contract completion.
- ADR 0012 — Open Studio guest eligibility privacy exception.
