---
title: Piner Membership Lifecycle Provenance
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs: 0007
code_modules:
---

# Piner Membership Lifecycle Provenance

## Intent

Distinguish **why** Premium learning access ended from the broad access result shown by Piner.

This spec narrows and supersedes only the wording in `piner-membership-lifecycle.md` that previously grouped `Trial expiry / expired Premium` into one undifferentiated lifecycle state.

The continuity doctrine remains unchanged:

> Access state may change. Student identity and vested learner history continue.

## Two distinct ended-access provenance states

### Trial Expired

`Trial Expired` means:

- the Student had an active Premium Trial;
- the Trial entitlement reached its end;
- the family did not convert/continue into active Premium at that point.

Parent-facing language should make the Trial provenance explicit, for example:

- `Trial đã hết hạn`;
- `Thời gian dùng thử đã kết thúc`;
- `Tiếp tục Premium`.

This is not the same commercial history as a learner who previously held a paid Premium membership.

### Attrition

`Attrition` means:

- the Student previously had active paid Premium access;
- the paid Premium package/subscription ended or was not continued;
- the family is currently no longer continuing Premium.

`Attrition` is primarily an internal lifecycle/provenance term. Parent-facing UI should normally use clearer Vietnamese language such as:

- `Premium đã kết thúc`;
- `Gói Premium đã hết`;
- `Gia đình chưa tiếp tục gói mới`;
- `Tiếp tục Premium`.

Do not label a paid Premium attrition case as `Trial đã hết hạn`.

## Access result versus provenance

Trial Expired and Attrition may both project to the same broad learner-access result where appropriate:

- no new Premium progression;
- retained Journey history remains visible;
- vested Achievement / Collection / Artifact ownership remains;
- Free Explore may still be available when Core eligibility allows it.

However, Core/read models must preserve enough lifecycle provenance to let Piner, Team OS, analytics, and future policy distinguish the two cases.

Do not infer provenance only from the current generic access state.

## Journey package context

The current-package context should default expanded when learning access has ended, whether the cause is Trial Expired or Attrition, because the Parent needs to understand the ended period and the continuation route.

The collapsed/expanded component must show one package heading only. Expanding the package must not duplicate `Gói hiện tại`, `Giai đoạn dùng thử`, or `Gói đã hết hạn` headings.

## Practice access

The existing approved PianoHouse rule that an **expired Trial** may retain Page 1 of a previously practiced resource while Page 2+ is locked is specifically an expired-Trial rule from `piner-practice-resources.md`.

Do **not** automatically generalize that retained Page-1 behavior to Attrition merely because both states have ended Premium access.

Until a separate Attrition practice-retention policy is approved, Piner should treat Premium practice access after Attrition as inactive while continuing to preserve vested learner history elsewhere.

## Re-entry / re-enrollment

A Student may later resume Premium from either provenance state.

In both cases:

- use the same Student identity;
- preserve canonical Path/Journey history;
- preserve vested Collection/Achievement/Artifact ownership;
- do not duplicate historical outcomes;
- resume progression from canonical learner state under the new active entitlement.

The Parent-facing continuation copy may differ because `Trial Expired -> Premium` and `Attrition -> Premium` represent different commercial histories.

## Prototype expectations

The Piner lifecycle lab should expose at least these review states separately:

- `Trial`;
- `Expired` — specifically Trial Expired;
- `Attrition` — previously active paid Premium, now not continued;
- `Re-enrolled` / active Premium continuation.

The holistic audit matrix should also list Attrition as its own case rather than hiding it under generic Expired.

## Acceptance Criteria

- Piner does not use one generic `Expired` label to imply the same lifecycle provenance for Trial and paid Premium.
- `Expired` in the lifecycle lab is understood as Trial Expired.
- `Attrition` exists as a separate lifecycle-lab review case.
- Parent-facing Attrition copy does not say `Trial đã hết hạn`.
- Both ended-access cases preserve learner identity and vested history.
- Ended-access package context defaults expanded and does not duplicate its heading when expanded.
- The expired-Trial Page-1 practice retention rule is not silently applied to Attrition.
- Re-entry from either state resumes the same learner continuity rather than creating a new Student.

## Related

- `piner-membership-lifecycle.md`
- `piner-practice-resources.md`
- `piner-journey-surface-semantics.md`
- `piner-ui-language-and-journey-context.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
