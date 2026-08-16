---
title: Open Studio Guest Eligibility
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: pino-web, pino-core, pino-team-os
related_adrs: 0007, 0012, 0015
code_modules:
---

# Open Studio Guest Eligibility

## Intent

Keep the public Open Studio flow low-friction while preventing a Free learner from creating a Booking that Core already knows cannot proceed under the current Explore policy.

The public flow should check only the minimum eligibility needed to decide whether a new Open Studio Booking can be created. It must not turn a phone-number lookup into general member authentication or member-data access.

## Current approved Free eligibility baseline

Core remains the canonical authority for Open Studio eligibility.

Two distinct constraints apply to the approved Free flow:

1. **one active Free Open Studio Booking at a time** — an existing `PENDING` or `CONFIRMED` Free Booking blocks creation of another active Free Booking;
2. **weekly confirmed participation allowance** — a confirmed/retained weekly Explore claim can block another Free Booking in that weekly window according to the existing Core policy.

The active-booking guard and weekly claim are different canonical rules and must not be collapsed into a frontend counter.

If the entered phone number resolves to a Free learner who is already blocked by either rule, the guest flow must stop before creating another Booking.

## Guest flow

Conceptual flow:

`Select Open Studio Session -> enter phone -> Core eligibility/active-booking pre-check -> create Booking(PENDING) OR show blocked state`.

### Eligible

If Core reports that the learner is eligible and no active Free Booking blocks creation:

- the guest may continue the normal Open Studio request flow;
- final request submission creates the canonical Booking in pending semantics under ADR 0015;
- pending does not mean confirmed;
- Staff remains responsible for the operational confirm/reject step.

The exact canonical identity-resolution path needed to create a Booking for a guest/free learner is an implementation concern; this feature does not make phone number a general authentication credential.

### Existing pending Booking

If the Free learner already has a pending Open Studio Booking:

- do not create another Booking;
- explain only that another Free Open Studio request cannot be created while an existing request is still pending;
- because this is the unauthenticated guest flow, do not reveal the Session/activity/date/time or Student identity;
- direct the family to the appropriate member/contact flow to manage the existing Booking rather than exposing booking details from phone alone.

This pending blocker is primarily booking management, not automatically a Premium upsell moment.

### Weekly Free allowance already consumed / confirmed Booking

If Core reports that a confirmed Booking/weekly Explore claim blocks another Free participation:

- do not create a new Booking;
- explain concisely that this week's Free Open Studio has already been confirmed/used under the current policy;
- offer a Premium-discovery CTA rather than inviting the family to submit a request that cannot be accepted.

Recommended direction:

`Khám phá quyền lợi Premium`

The CTA must not promise a hard-coded Premium Open Studio quantity until that commercial entitlement policy is separately approved.

## Approved privacy exception

Open Studio guest eligibility is an explicit, narrow exception to the general Piner authentication rule that phone-number knowledge alone must not reveal member state before OTP.

For this guest flow only, PINO may evaluate the entered phone number without OTP and reveal the minimum coarse outcome required to prevent an invalid Free Booking.

Allowed unauthenticated disclosure is limited to the equivalent of:

- `a new Free Open Studio Booking may proceed`;
- `an existing Free Open Studio request/Booking is still active, so another cannot be created`; or
- `this week's Free Open Studio is already confirmed/consumed, so another Free Booking cannot be created`.

The guest flow must not reveal from phone alone:

- Student or sibling names;
- the active/confirmed Session/activity identity;
- booking date/time or other booking details;
- membership/account history;
- Journey, Collection, progress, attendance, payment, or entitlement records beyond the coarse Open Studio eligibility outcome;
- general authenticated member actions.

This exception does not make phone number a credential and does not authorize Piner/member access.

Rate limiting, abuse detection, and enumeration resistance remain required implementation concerns even though OTP is intentionally not required for this specific pre-check.

## Relationship to Piner Authentication

Piner/member authentication still requires the approved authentication flow and PINO-owned member session.

This Open Studio exception applies only to anonymous/public guest eligibility pre-checking needed to decide whether a new Free Open Studio Booking may be created.

Phone alone still must not:

- establish a Parent session;
- authorize a Student context;
- expose general member data;
- reveal or manage the detailed active Booking;
- modify canonical Student or Parent profile state.

## Booking and Staff confirmation boundary

Eligibility and Booking lifecycle are different concepts.

- Core answers whether a new Booking may be created under canonical access and active-booking policy.
- Final guest request submission creates `Booking(PENDING)` when identity resolution permits.
- Staff confirmation/rejection remains a separate operational decision.
- Booking is never silently deleted when later rejected/cancelled; lifecycle history is retained under ADR 0015.

The guest flow must not collapse `eligible`, `pending`, `confirmed`, and `attended` into one state.

## Premium discovery direction

When the weekly confirmed Free limit blocks a new Booking, the product should use the moment as a transparent Premium discovery opportunity rather than a rejection dead-end.

Near-term copy should describe Premium benefits generically and truthfully.

Future product direction may evolve toward a SaaS-like plan/pricing comparison surface where families can compare Free and Premium benefits and upgrade in place when pricing/payment/entitlement policies are approved.

This future UX direction does not itself define Premium pricing, billing, Open Studio quantity, or payment architecture.

## Domain Rules

- Core is the canonical authority for Open Studio eligibility and active Free Booking uniqueness.
- `eligibility != pending Booking != confirmation != attendance`.
- A public surface must not duplicate eligibility/active-booking rules as local frontend truth.
- A known blocker must stop Booking creation before submission completes.
- No OTP is required for this narrowly scoped guest eligibility pre-check.
- The privacy exception exposes only coarse eligibility/blocker outcome, not detailed Booking/member data.
- Final eligible request creates canonical pending Booking under ADR 0015 rather than a second durable request entity.
- Staff confirmation remains an operational gate.
- Premium CTA copy must not invent unapproved entitlement quantities or pricing.

## Acceptance Criteria

- A guest can enter a phone number and receive a Core-backed Open Studio pre-check without OTP.
- If another active Free Booking exists, no second Booking is created and no detailed booking data is disclosed.
- If a confirmed/retained weekly Free claim blocks participation, no new Booking is created.
- If eligible, final request submission can create canonical `Booking(PENDING)` through the approved identity-resolution path.
- Pending remains distinct from confirmed.
- Staff confirmation/rejection follows the canonical Booking lifecycle.
- The blocked weekly state can direct the family toward Premium discovery without hard-coding unapproved Premium limits or pricing.
- Piner/member authentication remains unchanged outside this explicit guest-flow exception.

## Non-goals

- General phone-number member lookup.
- Passwordless Piner authentication without OTP.
- Defining Premium pricing or payment flows.
- Defining a separate Open Studio pass ledger when Core eligibility already owns the rule.
- Automatically confirming an eligible Open Studio Booking.
- Revealing active Booking details in the anonymous phone-only flow.

## Related

- `docs/features/approved/piner-authentication.md`
- `docs/features/approved/piner-member-space.md`
- `docs/features/approved/piner-open-studio-request-flow.md`
- `docs/features/current/open-studio.md`
- `docs/features/current/membership-access-booking.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0012 — Open Studio guest eligibility privacy exception.
- ADR 0015 — Open Studio Booking lifecycle, Free active-booking guard, and cancellation provenance.
