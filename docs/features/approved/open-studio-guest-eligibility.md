---
title: Open Studio Guest Eligibility
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: pino-web, pino-core, pino-team-os
related_adrs: 0007, 0012
code_modules:
---

# Open Studio Guest Eligibility

## Intent

Keep the public Open Studio flow low-friction while preventing a Free learner from submitting a booking request that Core already knows cannot be accepted under the current weekly Explore policy.

The public flow should check only the minimum eligibility needed to decide whether a new Open Studio request can proceed. It must not turn a phone-number lookup into general member authentication or member-data access.

## Current approved Free eligibility baseline

Core remains the canonical authority for Open Studio eligibility.

Current Free policy is one confirmed Open Studio participation per weekly eligibility window under the existing Core Explore policy.

If the entered phone number resolves to a Free learner who already has a confirmed Open Studio booking consuming the current weekly allowance, the guest flow must block creation of another Open Studio request before submission.

This pre-check is intended to avoid unnecessary Staff work and a poor guest experience where PINO accepts a request that is already known to be ineligible.

Existing Core lifecycle semantics remain authoritative, including claim release/retention behavior already defined by the active access policy. This spec does not invent a second pass ledger or duplicate eligibility state in `pino-web`.

## Guest flow

Conceptual flow:

`Select Open Studio Session -> enter phone -> Core eligibility pre-check -> continue request OR show weekly-limit state`

### Eligible

If Core reports that the weekly Free Open Studio allowance is not currently consumed by a confirmed booking:

- the guest may continue the normal Open Studio request flow;
- request submission does not itself bypass Staff confirmation;
- Staff remains responsible for the operational confirm/reject step for otherwise eligible requests.

### Weekly Free allowance already consumed

If Core reports that a confirmed Open Studio booking already consumes the current Free weekly allowance:

- do not create a new Open Studio request;
- explain concisely that this week's Free Open Studio has already been confirmed;
- offer a Premium-discovery CTA rather than inviting the family to submit a request that Staff must reject.

Recommended direction:

`Khám phá quyền lợi Premium`

The CTA must not promise a hard-coded Premium Open Studio quantity until that commercial entitlement policy is separately approved.

## Approved privacy exception

Open Studio guest eligibility is an explicit, narrow exception to the general Piner authentication rule that phone-number knowledge alone must not reveal member state before OTP.

For this guest flow only, PINO may evaluate the entered phone number without OTP and reveal the minimum coarse outcome required to prevent an invalid second weekly Free booking.

Allowed unauthenticated disclosure is limited to the equivalent of:

- `a new Free Open Studio request may proceed`, or
- `this week's Free Open Studio is already confirmed, so another Free request cannot be created`.

The guest flow must not reveal from phone alone:

- Student or sibling names;
- the confirmed Session/activity identity;
- booking date/time or other booking details;
- membership/account history;
- Journey, Collection, progress, attendance, payment, or entitlement records beyond the coarse weekly Open Studio eligibility outcome;
- general authenticated member actions.

This exception does not make phone number a credential and does not authorize Piner/member access.

Rate limiting, abuse detection, and enumeration resistance remain required implementation concerns even though OTP is intentionally not required for this specific pre-check.

## Relationship to Piner Authentication

Piner/member authentication still requires the approved authentication flow and PINO-owned member session.

This Open Studio exception applies only to anonymous/public guest eligibility pre-checking needed to decide whether a new Free Open Studio request can be accepted.

Phone alone still must not:

- establish a Parent session;
- authorize a Student context;
- expose general member data;
- create/cancel authenticated member bookings;
- modify canonical Student or Parent profile state.

## Staff confirmation boundary

Eligibility and operational confirmation are different concepts.

- Core answers whether the request is eligible to proceed under canonical access policy.
- Public UI prevents requests already known to be ineligible.
- Staff confirmation remains a separate operational decision for eligible submitted requests.

The guest flow should therefore not collapse `eligible`, `requested`, `confirmed`, and `attended` into one state.

## Premium discovery direction

When the weekly Free limit blocks a new request, the product should use the moment as a transparent Premium discovery opportunity rather than a rejection dead-end.

Near-term copy should describe Premium benefits generically and truthfully.

Future product direction may evolve toward a SaaS-like plan/pricing comparison surface where families can:

- compare Free and Premium benefits;
- understand which additional access/learning benefits Premium unlocks;
- upgrade in place when the corresponding pricing, payment, and entitlement policies are approved.

This future UX direction does not itself define Premium pricing, billing, Open Studio quantity, or payment architecture.

## Domain Rules

- Core is the canonical authority for weekly Open Studio eligibility.
- `eligibility != request != confirmation != attendance`.
- A public surface must not duplicate the weekly eligibility rule as local frontend truth.
- A known weekly-limit conflict must be blocked before request creation.
- No OTP is required for this narrowly scoped guest eligibility pre-check.
- The privacy exception exposes only the coarse weekly Open Studio eligibility outcome, not general member data.
- Staff confirmation remains an operational gate for otherwise eligible requests.
- Premium CTA copy must not invent unapproved entitlement quantities or pricing.

## Acceptance Criteria

- A guest can enter a phone number and receive a Core-backed Open Studio eligibility pre-check without OTP.
- If a confirmed Free Open Studio booking already consumes the current weekly allowance, no new request is created.
- The blocked state reveals no Student identity, Session detail, or broader member/account data.
- If the weekly allowance is available, the guest can continue to the normal request flow.
- An eligible request still requires the existing Staff confirmation lifecycle.
- The blocked state can direct the family toward Premium discovery without hard-coding unapproved Premium limits or pricing.
- Piner/member authentication remains unchanged outside this explicit guest-flow exception.

## Non-goals

- General phone-number member lookup.
- Passwordless Piner authentication without OTP.
- Defining Premium pricing or payment flows.
- Defining a separate Open Studio pass ledger when Core weekly eligibility already owns the rule.
- Automatically confirming an eligible Open Studio request.

## Related

- `docs/features/approved/piner-authentication.md`
- `docs/features/approved/piner-member-space.md`
- `docs/features/current/open-studio.md`
- `docs/features/current/membership-access-booking.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0012 — Open Studio guest eligibility privacy exception.
