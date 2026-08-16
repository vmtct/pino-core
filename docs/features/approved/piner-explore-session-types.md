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

This spec extends the approved Piner Explore direction. It does not change the existing Free Open Studio Booking lifecycle in `piner-open-studio-request-flow.md` except where this document explicitly defines Trial/Premium booking policy.

Canonical session-type names remain internal. Learner-facing compact access-type tags are governed by `piner-ui-language-and-journey-context.md`:

- `OPEN_STUDIO` -> `Khám Phá`
- `PREMIUM_SESSION` -> `Premium`

`Open Studio` remains an intentional activity/product name and may still appear in the session title or explanatory copy.

## Product doctrine

`Session type != Booking lifecycle`.

The learner-facing session type explains who the experience is for. Booking still uses the same durable lifecycle:

`REGISTER -> Booking(PENDING) -> CONFIRMED | REJECTED | CANCELLED -> attendance later`.

Cancellation retains the Booking and actor provenance according to ADR 0015.

## OPEN_STUDIO

Open Studio is the broad exploration product.

Piner should show Open Studio sessions as the accessible/exploratory family with a lighter visual treatment. The compact learner-facing access badge is `KHÁM PHÁ`, while `Open Studio` may remain in the activity name or description where it identifies the product format.

The learner-facing primary CTA is:

`Đăng ký`

Admission remains canonical Core policy, not a frontend assumption.

For Free learners, the approved rules remain in force internally:

- one active Free Booking at a time;
- weekly Explore eligibility/claim semantics;
- Parent/Staff cancellation without deleting history;
- confirmed weekly claim behavior as defined by the approved Booking flow.

Learner-facing UI presents this access tier as `Khám Phá`, not `Free` or `Miễn phí`.

For Trial/Premium learners, Open Studio participates in the Trial/Premium booking policy defined below rather than inheriting the Free rule automatically.

## PREMIUM_SESSION

Premium Session is a member-oriented physical experience shown alongside Open Studio but visually distinct.

It should communicate that the experience is part of the Premium layer rather than general Explore/Open Studio access.

The compact learner-facing access badge is:

`PREMIUM`

The learner-facing primary CTA remains:

`Đăng ký`

If the current Student has valid Premium access, registration may proceed into the canonical Booking lifecycle.

If the Student does not currently have Premium access:

- do not create a Booking;
- show a clear access message explaining that the session is for Premium;
- provide a proportionate Premium upgrade/discovery CTA;
- keep ordinary Open Studio options visible and usable where the Student remains eligible.

The blocked interaction should feel like an entitlement boundary, not an error state.

Expired Trial/Premium is not active Premium access.

## Trial booking policy

Active Trial Premium is intentionally more permissive for Explore participation.

During an active Trial weekly window:

- the Student may register multiple Bookings;
- both `OPEN_STUDIO` and `PREMIUM_SESSION` may be booked when otherwise eligible;
- there is no one-booking shared quota for Trial;
- each registration still creates its own canonical Booking and still requires normal confirmation/capacity handling;
- cancellation/rejection preserves Booking history.

This policy does not imply unlimited capacity, permission to violate schedule-conflict rules, or automatic confirmation. Those remain separate canonical constraints where applicable.

Trial remains real Premium product access rather than a demo shell.

## Active Premium booking policy

For active paid Premium, including a learner who re-enrolls after Trial, Explore uses one shared Booking quota per weekly window.

Approved baseline:

- maximum one active Explore Booking in the weekly window;
- `OPEN_STUDIO` and `PREMIUM_SESSION` use the same quota;
- a Booking occupies that quota from `PENDING` through `CONFIRMED`;
- attempting to register another session while one Booking is active is blocked regardless of session type;
- `CANCELLED` or `REJECTED` Bookings remain in history but no longer occupy the active quota slot.

This prevents a learner from holding one Open Studio Booking plus one Premium Session Booking simultaneously and treating them as separate allowances.

The exact future relationship between attendance/no-show and any consumed-week semantics may be refined separately. The current product invariant is the shared one-active-Booking weekly quota.

## Visual distinction

Both session kinds should remain inside one Explore information architecture while being immediately differentiable.

Recommended presentation semantics:

### Open Studio / Khám Phá

- light / exploratory visual family;
- compact access badge `KHÁM PHÁ`;
- `Open Studio` may remain in the activity title or descriptive context;
- copy oriented around trying, exploring, and returning to PINO;
- eligibility governed by the current Explore policy.

### Premium Session / Premium

- stronger member/Premium visual family;
- compact access badge `PREMIUM`;
- copy oriented around deeper or member-specific experiences;
- Premium entitlement required before Booking creation.

Do not hide Premium Sessions from non-Premium learners by default. Showing them can create truthful aspiration as long as clicking `Đăng ký` produces an explicit Premium-required message rather than a fake booking attempt.

## Registration CTA language

The previous learner-facing `Yêu cầu` wording is superseded for these Explore session cards.

Use:

`Đăng ký`

This does not collapse Booking(PENDING) into confirmation. After registration, the UI must still show that the Booking is waiting for PINO confirmation until Staff confirms it.

## Expired access CTA

When an expired Trial/Premium learner taps `Đăng ký` on a Premium Session:

- no Booking is created;
- Piner shows the Premium-required state;
- the continuation CTA must open the Premium continuation/re-enrollment flow rather than silently failing or routing to an inert control.

The learner may still use eligible Open Studio under the approved Free policy while Premium learning access remains expired. Learner-facing copy labels that non-Premium access as `Khám Phá`.

## Canonical implementation gate

Current Core reconstructed access-offer storage predates this explicit learner-facing `PREMIUM_SESSION` family and the Trial/Premium shared quota policy.

Production implementation must give these access classes and quota decisions a canonical Core representation rather than storing them only as Piner/TOS labels.

Before runtime implementation, reconcile the final Core representation with:

- Session / access-offer modeling;
- Trial versus active paid Premium entitlement evaluation;
- Booking access-decision evidence;
- weekly quota evaluation;
- capacity allocation;
- cancellation/rejection release behavior.

The visual prototype may proceed before that schema decision, but frontend labels and counters must not become the source of truth.

## Acceptance Criteria

- Explore shows both Open Studio and Premium Session cards in one upcoming-session surface.
- The two session families are visually distinguishable.
- Learner-facing access badges use `KHÁM PHÁ` and `PREMIUM`; do not expose `OPEN STUDIO`, `PREMIUM SESSION`, `Free`, or `Miễn phí` as compact access-type tags.
- `Open Studio` may remain in activity names or explanatory copy where it identifies the actual product format.
- Every session card visibly renders `Đăng ký` as the primary registration CTA.
- Eligible Open Studio registration continues to use canonical Booking lifecycle semantics.
- A Student with valid Premium access can begin registration for a Premium Session.
- A Student without Premium access who taps `Đăng ký` on a Premium Session sees a Premium-required message and upgrade/continuation CTA; no Booking is created.
- Expired Premium continuation CTA opens a real continuation/re-enrollment interaction rather than doing nothing.
- Non-Premium learners can still see and use eligible Open Studio options.
- Trial Premium can create multiple Bookings in the same weekly window across Open Studio and Premium Session.
- Active paid Premium, including re-enrolled learners, can hold at most one active Booking in the weekly window across both session types.
- A second paid-Premium registration attempt is blocked whether the existing active Booking is Open Studio or Premium Session.
- Cancelled/rejected Booking history remains retained while no longer occupying the active paid-Premium quota slot.
- `PENDING` remains distinct from `CONFIRMED` after registration.
- Cancellation/rejection retain Booking history and actor provenance.
- Production implementation does not encode Premium Session eligibility or booking quota purely in frontend presentation metadata.

## Prototype

V13 of the local Piner prototype validates:

- mixed Open Studio + Premium Session listing;
- distinct visual treatment;
- visible `Đăng ký` CTA for both;
- Premium access gate with working expired continuation CTA;
- Booking(PENDING) flow for eligible registration;
- multiple concurrent Trial bookings in one week;
- one shared active Booking quota for active paid Premium across Open Studio + Premium Session;
- existing Free active-booking/weekly blocker semantics for Open Studio;
- cancellation/rejection history semantics.

V21 supersedes only the compact learner-facing type-label presentation from V13: the cards now present the two access families as `KHÁM PHÁ` and `PREMIUM` while retaining canonical `OPEN_STUDIO` / `PREMIUM_SESSION` semantics underneath.

The prototype remains mock state only and performs no Core/TOS writes.

## Related

- `piner-member-space.md`
- `piner-home-state-engine.md`
- `piner-open-studio-request-flow.md`
- `piner-membership-lifecycle.md`
- `../current/membership-access-booking.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0015 — Open Studio Booking lifecycle, Free active-booking guard, and cancellation provenance.
