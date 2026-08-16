---
title: Piner Collection Access
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs:
code_modules:
---

# Piner Collection Access

## Intent

Make Free versus Premium Collection value legible without fragmenting one learner outcome into separate Free/Premium sections and without violating durable ownership for content the learner has already earned or created.

Collection is not a raw Evidence feed. It is the learner-facing record of intentionally surfaced creations, recordings, milestones, moments, and durable Artifacts.

## Group by learner item / outcome

The primary Collection grouping is the learner-facing item/outcome, not the access tier.

Examples:

- one artwork;
- one Open Studio creation;
- one project;
- one performance/recording milestone;
- one meaningful Little Piner moment.

A single Collection item may contain multiple learner-facing representations/media.

Example:

`Chú cá màu cam`

may contain:

- artwork photo — Free;
- learner-with-artwork photo — Free;
- curated portfolio photo / richer representation — Premium.

Piner should show these as one Collection item. Access gating is applied inside the item at representation/media level.

This explicitly supersedes the prior UI direction of rendering separate `Free Collection` and `Premium Collection` lanes as the primary grouping.

Free/Premium remains valid entitlement/provenance metadata; it is not the information architecture of the Collection screen.

## Item and representation semantics

Conceptually separate:

### Collection Item

The durable learner-facing outcome/context.

It may retain semantics such as:

- learner owner;
- title/type;
- source Path/Session/Journey context;
- date/time;
- relationship to Artifact/Achievement where applicable;
- durable ownership/history state.

### Collection Representation / Media

A renderable child belonging to that item, for example:

- image;
- curated image;
- recording;
- video;
- detail photo;
- portfolio treatment;
- future physical/digital representation.

Each child representation may carry access/provenance semantics equivalent to:

- Free-access;
- Premium-access;
- created/unlocked during Trial;
- durable/retained after access expiry where ownership has already vested;
- preview/locked when not currently entitled.

Exact schema names remain implementation work.

## Free learner

A Free learner can open Free-access representations inside an item normally.

Premium representations inside the same item may remain visible as locked previews when that creates useful aspiration.

The entire item must not be hidden or duplicated merely because one child representation is Premium.

A locked Premium child may route to a moderate Premium-discovery CTA.

Free Collection must remain useful and understandable without being visually dominated by locks.

## Active Trial Premium

Trial uses real Premium product behavior rather than a demo shell.

Premium representations legitimately available during Trial are accessible and may carry a light `Trial` indicator where useful for Parent comprehension.

The Trial screen may include a moderate Premium continuation CTA, but it must not imply that already earned durable outcomes will be deleted if the family does not convert.

## Active Premium

Active Premium can access Free and Premium representations according to canonical entitlement, ownership, visibility, and privacy policy.

Access tier does not require duplicating the parent Collection item.

## Expired Trial / expired Premium

Expiry blocks new Premium progression and future entitlement-gated content, but it does not revoke durable ownership of previously earned/created Collection content.

Therefore:

- owned historical item context remains visible;
- previously vested Premium representations remain viewable;
- future/unowned Premium representations remain locked;
- the screen explicitly communicates that new progression/access has ended;
- a clear Premium continuation CTA may be shown.

Doctrine remains:

> Access expires. Achievement does not.

`locked future Premium representation` and `owned historical Premium representation` are different states and must not be conflated.

## Relationship to Evidence

Evidence remains operational/canonical proof of what occurred.

Collection consumes intentionally learner-facing outcomes and media; it does not expose raw Staff evidence queues, approval notes, audit logs, or every uploaded file automatically.

One Collection item may be composed from one or more approved source Evidence records without making those Evidence records the user-facing information architecture.

## Practice submission promotion boundary

A home-practice recording submitted from a Practice Resource is not automatically a Collection item or Collection representation.

Initial semantics remain:

`Practice submission -> Evidence candidate`.

The recording may stay internal/operational indefinitely and never appear in Collection.

If PINO intentionally chooses that recording as a learner-facing outcome, a separate curation/publish decision promotes or references it into Collection semantics.

Conceptual flow:

`Practice submission -> Evidence candidate -> optional Staff/system curation decision -> learner-facing Collection item/representation`.

The curation step must preserve the distinction between:

- the raw learner submission/evidence record;
- staff review/assessment/audit state; and
- the learner-facing Collection projection.

Collection must not surface internal review notes, rejection reasons, evidence queues, or audit history merely because the underlying media came from a practice submission.

A decision to keep a submission as `Evidence only` is a valid terminal product outcome for Collection purposes: the recording remains useful operationally, while the learner's Collection does not change.

If a practice recording is curated into Collection, the learner-facing item should retain meaningful context such as song/resource, practice page/section, date, and relevant Journey context where useful, without implying automatic curriculum progression.

Curation into Collection does not itself increase a Journey level or create an Achievement unless those separate canonical rules also occur.

## CTA behavior

Premium CTAs should remain proportional to context:

- Free: explicit but non-hostile discovery CTA when a Premium child is locked;
- Trial: light continuation CTA;
- Expired: clearer resume/continue CTA because new access is visibly locked;
- Active Premium: no unnecessary upsell inside normal Collection use.

Future plan/pricing comparison may follow a SaaS-style comparison and in-place upgrade pattern when pricing/payment policy is approved.

## Prototype direction

V11 of the local Piner prototype validates two concerns together:

1. richer item-detail rendering for mixed Free/Premium, Trial, active Premium, and retained expired history; and
2. the Practice Submission -> Evidence Candidate -> optional Collection curation boundary.

The prototype includes a Staff-boundary control only for product review. That control is not intended as the final Team OS UI.

## Acceptance Criteria

- Collection is grouped by learner item/outcome rather than separate Free/Premium lanes.
- One item can contain both Free and Premium representations.
- A Free learner can open Free representations while Premium representations inside the same item remain locked.
- Trial can open Premium representations with a light Trial indicator where useful.
- Expired Trial/Premium still exposes previously vested historical Premium representations while new/future Premium content remains locked.
- Premium locking never hides a learner-owned historical Achievement merely because current access expired.
- Collection does not expose raw internal Staff Evidence/audit workflow as learner content.
- A Practice submission begins as an Evidence candidate and does not automatically appear in Collection.
- Keeping a Practice submission as Evidence-only leaves Collection unchanged.
- An explicit curation/publish decision may surface a Practice recording as learner-facing Collection media/item.
- Curating a recording into Collection does not automatically level up Journey or award an Achievement.

## Related

- `piner-member-space.md`
- `piner-journey-architecture.md`
- `piner-journey-surface-semantics.md`
- `piner-home-state-engine.md`
- `piner-practice-resources.md`
