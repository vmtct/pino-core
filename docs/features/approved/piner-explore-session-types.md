---
title: Piner Explore Session Types
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs: 0007, 0015
code_modules:
---

# Piner Explore Session Types

## Intent

Make the Explore surface show two distinct kinds of bookable physical experiences while preserving one canonical Booking lifecycle:

1. `OPEN_STUDIO`
2. `PREMIUM_SESSION`

Both may appear together in Piner Explore. They must be visually distinguishable because they express different access propositions even when both ultimately create canonical Bookings.

This spec extends the approved Piner Explore direction. It does not change the existing Free Open Studio Booking lifecycle in `piner-open-studio-request-flow.md`.

## Product doctrine

`Session type != Booking lifecycle`.

The learner-facing session type explains who the experience is for. Booking still uses the same durable lifecycle:

`REGISTER -> Booking(PENDING) -> CONFIRMED | REJECTED | CANCELLED -> attendance later`.

Cancellation retains the Booking and actor provenance according to ADR 0015.

## OPEN_STUDIO

Open Studio is the broad exploration product.

Piner should show Open Studio sessions as the accessible/exploratory family with a lighter visual treatment and an explicit `OPEN STUDIO` label.

The learner-facing primary CTA is:

`Đăng ký`

Admission remains canonical Core policy, not a frontend assumption.

For Free learners, the approved rules remain in force:

- one active Free Booking at a time;
- weekly Explore eligibility/claim semantics;
- Parent/Staff cancellation without deleting history;
- confirmed weekly claim behavior as defined by the approved Booking flow.

For Trial/Premium learners, Piner must still ask Core for the applicable Explore entitlement/eligibility instead of inventing local pass quantities.

## PREMIUM_SESSION

Premium Session is a member-oriented physical experience shown alongside Open Studio but visually distinct.

It should communicate that the experience is part of the Premium layer rather than general Free/Open Studio exploration.

The learner-facing primary CTA remains:

`Đăng ký`

If the current Student has valid Premium access, registration may proceed into the canonical Booking lifecycle.

If the Student does not currently have Premium access:

- do not create a Booking;
- show a clear access message explaining that the session is for Premium;
- provide a proportionate Premium upgrade/discovery CTA;
- keep ordinary Open Studio options visible and usable where the Student remains eligible.

The blocked interaction should feel like an entitlement boundary, not an error state.

## Trial behavior

PINO's current approved doctrine treats `TRIAL_PREMIUM` as real Premium product access rather than a demo shell.

Therefore, unless a later approved benefit policy explicitly excludes Trial from a specific Premium Session, Piner may treat active Trial Premium as valid Premium access for this session family.

Expired Trial/Premium is not active Premium access.

## Visual distinction

Both session kinds should remain inside one Explore information architecture while being immediately differentiable.

Recommended presentation semantics:

### Open Studio

- light / exploratory visual family;
- `OPEN STUDIO` badge;
- copy oriented around trying, exploring, and returning to PINO;
- eligibility governed by the current Explore policy.

### Premium Session

- stronger member/Premium visual family;
- `PREMIUM SESSION` badge;
- copy oriented around deeper or member-specific experiences;
- Premium entitlement required before Booking creation.

Do not hide Premium Sessions from non-Premium learners by default. Showing them can create truthful aspiration as long as clicking `Đăng ký` produces an explicit Premium-required message rather than a fake booking attempt.

## Registration CTA language

The previous learner-facing `Yêu cầu` wording is superseded for these Explore session cards.

Use:

`Đăng ký`

This does not collapse Booking(PENDING) into confirmation. After registration, the UI must still show that the Booking is waiting for PINO confirmation until Staff confirms it.

## Premium quantities and concurrency

This spec does **not** define:

- an unlimited Premium Session entitlement;
- a fixed number of Premium Sessions per week/month;
- a Premium pass ledger;
- a one-active-Premium-Booking rule;
- pricing or payment behavior.

Those remain Core entitlement-policy decisions and must not be inferred from the UI.

The existing `one active Booking at a time` rule approved for Free applies to Free Open Studio semantics only unless later authority explicitly extends it.

## Canonical implementation gate

Current Core reconstructed access-offer storage predates this explicit learner-facing `PREMIUM_SESSION` family.

Production implementation must give this access class a canonical Core representation rather than storing it only as a Piner/TOS label.

Before runtime implementation, reconcile the final Core representation with:

- Session / access-offer modeling;
- Premium entitlement evaluation;
- Booking access-decision evidence;
- capacity allocation;
- any future Premium quantity/concurrency policy.

The visual prototype may proceed before that schema decision, but frontend labels must not become the source of truth.

## Acceptance Criteria

- Explore shows both Open Studio and Premium Session cards in one upcoming-session surface.
- The two session families are visually distinguishable.
- Every session card uses `Đăng ký` as the primary registration CTA.
- Eligible Open Studio registration continues to use canonical Booking lifecycle semantics.
- A Student with valid Premium access can begin registration for a Premium Session.
- A Student without Premium access who taps `Đăng ký` on a Premium Session sees a Premium-required message and upgrade/discovery CTA; no Booking is created.
- Non-Premium learners can still see and use eligible Open Studio options.
- `PENDING` remains distinct from `CONFIRMED` after registration.
- Cancellation/rejection retain Booking history and actor provenance.
- Piner does not invent Premium Session quota, concurrency, pricing, or payment rules.
- Production implementation does not encode Premium Session eligibility purely in frontend presentation metadata.

## Prototype

V13 of the local Piner prototype validates:

- mixed Open Studio + Premium Session listing;
- distinct visual treatment;
- `Đăng ký` CTA for both;
- Premium access gate with upgrade CTA;
- Booking(PENDING) flow for eligible registration;
- existing Free active-booking/weekly blocker semantics for Open Studio;
- cancellation/rejection history semantics.

The prototype remains mock state only and performs no Core/TOS writes.

## Related

- `piner-member-space.md`
- `piner-home-state-engine.md`
- `piner-open-studio-request-flow.md`
- `piner-membership-lifecycle.md`
- `../current/membership-access-booking.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0015 — Open Studio Booking lifecycle, Free active-booking guard, and cancellation provenance.
