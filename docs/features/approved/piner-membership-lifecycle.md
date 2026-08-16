---
title: Piner Membership Lifecycle Continuity
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs: 0007
code_modules:
---

# Piner Membership Lifecycle Continuity

## Intent

Define how Piner behaves as one Student moves through Trial, access expiry, and later Premium re-enrollment without confusing commercial access state with learner identity or learner history.

The core doctrine is:

> Access state may change. Student identity and vested learner history continue.

A Trial ending or a Subscription changing must not create a new learner, reset a Path, duplicate achievements, or erase durable learner-owned outcomes.

## Canonical separation

Piner must treat these as separate concepts:

- Student identity;
- Parent ↔ Student authorization;
- Path/Journey history;
- current Trial/Subscription/access state;
- current Practice Resource access/unlocks;
- durable Collection/Achievement/Artifact ownership;
- Explore eligibility/Booking state.

Membership lifecycle changes access to future/current learning behavior. They do not redefine who the Student is or rewrite historical facts.

## Trial Premium

Trial uses the real Premium learning experience while the Trial entitlement is active.

During Trial:

- Home behaves primarily like active Premium and prioritizes real Path continuation;
- Journey uses the canonical Path progression rather than a demo copy;
- valid progress, Evidence, Assessment, Achievement, and curated Collection outcomes are real Student history;
- Practice Resources use normal active access/unlock rules for the Trial entitlement;
- Trial timing remains Parent-legible but should not turn every learner surface into an upsell screen;
- Explore remains a separate entitlement/eligibility concern and must not be represented as a locally invented pass counter.

A lightweight `Trial` provenance indicator may be shown where useful, especially in Parent-facing membership context or Collection detail.

## Trial expiry / expired Premium

When Trial or Premium learning access expires, Piner must not reset the Student or erase vested history.

### Home

Home should shift from active Path continuation toward retained value, Free/Explore re-entry where eligible, and a clear Premium-continuation route.

It should avoid a punitive full-screen paywall when useful retained learner value exists.

### Journey

Journey remains visible as historical learner state.

- completed/vested progress remains visible;
- current historical level/checkpoint remains visible;
- new Premium progression is blocked until learning access is restored;
- Piner must not move the learner backward merely because access ended.

For the currently approved PianoHouse expired-Trial practice example, the previously practiced resource keeps Page 1 viewable while Page 2+ is gated until Premium resumes, as defined in `piner-practice-resources.md`.

### Collection

Owned historical Collection content remains accessible according to privacy/safety policy.

Examples include:

- artwork already created/curated;
- recording already vested as learner-facing history;
- milestone/Achievement already earned;
- durable Artifact already owned.

Future/unowned Premium outcomes remain locked. `Previously owned` and `future Premium` are different states.

### Explore

Expired Premium learning access does not itself erase Free Explore eligibility.

If Core reports the Student currently satisfies the Free Open Studio policy, Piner may offer that return-to-PINO route even while Premium learning progression is expired.

Explore eligibility remains canonical Core truth and is not inferred from expiry alone.

## Premium re-enrollment / resume

When an expired learner later re-enrolls into Premium, access resumes on the same Student continuity.

Re-enrollment must preserve:

- the same Student identity;
- the same Path history;
- the last valid Journey position/checkpoints;
- vested Achievements;
- vested Collection items/media;
- durable Artifacts;
- historical attendance/Evidence/Assessment records.

Re-enrollment must not:

- create a replacement Student for product convenience;
- reset the learner to the start of the Path;
- copy historical Collection into duplicate items;
- re-award existing Achievements;
- retroactively mark future progression complete;
- automatically create future Collection outcomes merely because access is active again.

The learner resumes from canonical current state and proceeds normally under the new active entitlement/unlock rules.

## Direct Trial conversion

If Trial converts directly to active Premium before expiry, the same continuity rules apply without an expired-access gap.

The commercial layer may create/activate/link a Subscription according to Core architecture, but Piner should present one continuous learner Journey rather than a visible migration between duplicated learner states.

## Subscription boundary

Subscription records are commercial/access records, not learner identity.

A re-enrollment may be represented in Core by a new/successor Subscription according to approved commercial architecture, but the learner-facing continuity key is the existing Student plus canonical Path/Journey history.

Piner must not use `subscriptionId` as the identity of Journey, Collection, Achievement, or learner ownership.

## Home lifecycle behavior

The approved Home modes remain the Home State Engine authority:

- `TRIAL_PREMIUM` — real Premium Journey with light Trial notice;
- `EXPIRED_PREMIUM` — retained value / re-entry, no new Premium progression;
- `ACTIVE_PREMIUM` after re-enrollment — normal Path continuation from retained canonical state.

A successful re-enrollment should allow Home to return to the normal active Path continuation priority without requiring historical outcomes to be recreated.

## Practice lifecycle behavior

Practice Resource access must consume canonical access/unlock state.

- active Trial: normal active access according to Trial entitlement;
- expired Trial: approved retained-history rule applies, including Page 1 retention / Page 2+ lock for the current Piano example;
- re-enrolled Premium: normal access is restored according to canonical Journey unlocks.

Restoring access does not itself submit practice, level up, award Achievement, or curate Collection.

## Collection lifecycle behavior

Collection identity and ownership cross membership boundaries.

A learner-facing outcome that existed before expiry remains the same logical item after re-enrollment.

Piner may change access/provenance presentation from `Trial` → `Retained` → normal active owned presentation as lifecycle state changes, but it must not duplicate the underlying learner-owned outcome.

Future/unowned content still requires its normal creation/achievement/curation event after re-enrollment.

## Explore lifecycle behavior

Learning membership lifecycle and Explore eligibility are related only through explicit Core policies.

Piner must not assume:

- expired learner means ineligible for Free Open Studio;
- active Premium means an invented number of Open Studio passes;
- re-enrollment automatically changes Booking history.

Read canonical entitlement/eligibility and render the result.

## Parent-facing language

Membership state should be clear without using internal domain/storage vocabulary.

Recommended concepts:

- `Trial Premium`;
- `Trial đã hết hạn` / `Premium đã hết hạn`;
- `Premium đã tiếp tục`;
- `Lịch sử vẫn được giữ`;
- `Tiếp tục từ L4` or equivalent Path-native continuity copy.

Avoid implying that historical learner work is being held hostage to force conversion.

## Acceptance Criteria

- Trial uses the real Premium Journey rather than a demo learner state.
- Trial expiry does not create a new Student or reset Path history.
- Expired Home foregrounds retained value/re-entry instead of pretending Premium continuation is still active.
- Expired Journey remains visible while new Premium progression is blocked.
- Expired Collection keeps vested historical outcomes accessible while future/unowned content remains locked.
- Expired learners can still use Free Explore when Core says they are eligible.
- Re-enrollment restores active learning access on the same Student continuity.
- Re-enrollment resumes from canonical Journey state instead of restarting the Path.
- Re-enrollment does not duplicate historical Collection/Achievement/Artifact records.
- Re-enrollment does not automatically award future progress or future Collection outcomes.
- Practice access changes with entitlement while practice submission/progress/curation semantics remain separate.
- Piner never treats Subscription identity as learner/Journey ownership identity.
- Direct Trial conversion follows the same continuity principles without an artificial reset.

## Prototype

V12 of the local Piner prototype provides a same-learner lifecycle lab for Leo/PianoHouse:

`TRIAL -> EXPIRED -> RE-ENROLLED`.

The prototype validates Home, Journey, Collection, Explore, and Piano Practice behavior across those states. It uses mock scenario state only and does not write Subscription/access changes to Core.

## Non-goals

- Defining Premium price or checkout.
- Defining billing/invoice architecture.
- Defining cancellation/refund policy for paid subscriptions.
- Defining pause policy beyond the already approved Home/access semantics.
- Replacing canonical Subscription/Trial architecture in Core.

## Related

- `piner-member-space.md`
- `piner-home-state-engine.md`
- `piner-journey-architecture.md`
- `piner-journey-surface-semantics.md`
- `piner-collection-access.md`
- `piner-practice-resources.md`
- `../current/identity-trial.md`
- `../current/membership-access-booking.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
