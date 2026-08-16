---
title: Piner Practice Family Access
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs: 0007
code_modules:
---

# Piner Practice Family Access

## Intent

Define the learner-facing practice families and their access behavior across Free, Trial, Premium, Trial Expired, Attrition, and re-enrollment.

This spec **narrowly supersedes** the `Expired Trial page retention` section and its related acceptance criterion in `piner-practice-resources.md`, and the expired-Trial Page-1 retention statement in `piner-membership-lifecycle-provenance.md`.

The new approved model is family-based rather than retaining one Premium Journey page after access ends.

## Three learner-facing practice families

The shared Practice Resource contract continues to use the canonical family values:

- `STARTER`
- `JOURNEY`
- `SPECIALTY`

The approved learner-facing Vietnamese labels are:

- `STARTER` -> **Khởi Hành**
- `JOURNEY` -> **Hành Trình**
- `SPECIALTY` -> **Chuyên Đề**

These are three families inside one shared practice system, not three separate technical products.

## Khởi Hành

Khởi Hành is the open/freemium practice layer.

Its purpose is to let a learner continue a familiar/simple melody without granting the full Premium learning system.

When the learner does not currently have Premium access:

- the Khởi Hành resource remains open;
- notation/right-hand practice remains usable;
- the worksheet remains visually connected;
- left-hand guidance remains gated by the approved Premium left-hand overlay;
- the right-hand portion remains readable;
- the Premium discovery CTA remains contextual rather than hiding the entire sheet.

This applies to a Free learner, Trial Expired learner, and Attrition learner unless a later policy explicitly changes the Starter entitlement.

## Hành Trình

Hành Trình is Premium practice material tied to the canonical main PianoHouse Journey/repertoire progression.

It requires active Premium learning access in addition to its normal canonical Journey unlock/progress requirements.

When Premium learning access ends:

- the resource may remain visible for a learner who previously had it, so historical continuity remains legible;
- the practice content itself is locked;
- opening/selecting it should show a clear Premium continuation state rather than exposing a retained first page;
- re-enrollment restores normal access according to canonical Journey unlocks.

## Chuyên Đề

Chuyên Đề is Premium practice material tied to a separately mapped specialty track.

It uses the same practice player but its own specialty entitlement/progress context.

When Premium learning access ends:

- a previously visible/used Chuyên Đề resource may remain visible as historical context;
- its practice content is locked;
- re-enrollment restores access only when the corresponding canonical specialty entitlement/unlock still permits it.

## Access matrix

### Free learner who has never had Premium

- Khởi Hành: visible/open, with left-hand guidance gated.
- Hành Trình: not fabricated merely to show a lock.
- Chuyên Đề: not fabricated merely to show a lock.

A never-Premium learner does not have historical Hành Trình/Chuyên Đề resources simply because Piner supports those families.

### Active Trial Premium

Trial is real Premium access while active.

- Khởi Hành: open.
- Hành Trình: open according to canonical Journey unlocks.
- Chuyên Đề: open according to canonical specialty entitlement/unlocks.
- left-hand Premium guidance: available according to active Trial entitlement.

### Active Premium

- Khởi Hành: open.
- Hành Trình: open according to canonical Journey unlocks.
- Chuyên Đề: open according to canonical specialty entitlement/unlocks.
- left-hand Premium guidance: available.

### Trial Expired

Trial Expired is a **historical subset of a learner who previously had Premium Trial access**, not the same surface as a never-Premium Free learner.

- Khởi Hành: remains open.
- Khởi Hành left-hand guidance: gated behind Premium.
- previously present Hành Trình resources: remain visible where useful for continuity but are locked.
- previously present Chuyên Đề resources: remain visible where useful for continuity but are locked.
- the old `Trang 1 remains viewable` rule for an expired Trial Journey resource is superseded by this policy.

### Attrition

Attrition means the learner previously had paid Premium and is no longer continuing it.

The practice-family result matches Trial Expired while preserving different lifecycle provenance:

- Khởi Hành: remains open.
- Khởi Hành left-hand guidance: gated behind Premium.
- previously present Hành Trình resources: visible where useful but locked.
- previously present Chuyên Đề resources: visible where useful but locked.

Piner must not invent Hành Trình/Chuyên Đề history that did not actually exist for that Student.

### Re-enrolled Premium

Re-enrollment restores normal active access on the same Student continuity.

- Khởi Hành: open.
- Hành Trình: normal canonical Journey access resumes.
- Chuyên Đề: normal canonical specialty access resumes where entitled.
- left-hand Premium guidance: available.
- no historical resource, Achievement, or Collection item is duplicated merely because access returned.

## Historical subset principle

Ended-access learners are not equivalent to never-Premium Free learners.

A Trial Expired or Attrition learner may still see the names/cards of Hành Trình and Chuyên Đề resources that actually existed in their prior Premium history, but those resources are locked while Premium is inactive.

A learner who never had Premium should not be given fake Hành Trình or Chuyên Đề cards simply as upsell inventory.

This preserves a clean mental model:

- **Free-only history** -> Khởi Hành only.
- **Former Premium history** -> Khởi Hành open + previously real Premium families visible/locked.
- **Active Premium** -> all actually entitled/unlocked families available.

## Shared player and left-hand gate

All three families continue to use the shared practice-player contract from `piner-practice-resources.md`.

The existing fixed worksheet grammar remains approved:

- worksheet left 50% = left-hand guidance;
- when left-hand guidance is not currently entitled, most of that left-half area is covered by the Premium discovery modal;
- current presentation baseline remains approximately 90% width x 80% height of the left-hand half with 6px backdrop blur;
- right-hand guidance remains readable.

Khởi Hành is therefore not a separate simplified technical player. It is the same player with a more limited entitlement projection.

## Acceptance Criteria

- Piano practice can represent Khởi Hành, Hành Trình, and Chuyên Đề together using one shared resource/player contract.
- Learner-facing family labels use `Khởi Hành`, `Hành Trình`, and `Chuyên Đề`.
- A never-Premium Free learner does not receive fabricated Hành Trình/Chuyên Đề history.
- Khởi Hành remains open without active Premium, but left-hand guidance remains Premium-gated.
- Active Trial can use real Hành Trình/Chuyên Đề according to normal canonical unlocks.
- Trial Expired keeps Khởi Hành open but locks previously present Hành Trình/Chuyên Đề resources.
- Attrition keeps Khởi Hành open but locks previously present Hành Trình/Chuyên Đề resources.
- Trial Expired and Attrition remain distinct lifecycle provenance even when their practice-family access projection is similar.
- The former expired-Trial `Page 1 retained / Page 2+ locked` Journey rule is no longer authoritative.
- Re-enrollment restores canonical Premium practice access without duplicating learner history.

## Related

- `piner-practice-resources.md`
- `piner-membership-lifecycle.md`
- `piner-membership-lifecycle-provenance.md`
- `piner-member-space.md`
