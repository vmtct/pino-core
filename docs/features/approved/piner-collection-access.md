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

## CTA behavior

Premium CTAs should remain proportional to context:

- Free: explicit but non-hostile discovery CTA when a Premium child is locked;
- Trial: light continuation CTA;
- Expired: clearer resume/continue CTA because new access is visibly locked;
- Active Premium: no unnecessary upsell inside normal Collection use.

Future plan/pricing comparison may follow a SaaS-style comparison and in-place upgrade pattern when pricing/payment policy is approved.

## Acceptance Criteria

- Collection is grouped by learner item/outcome rather than separate Free/Premium lanes.
- One item can contain both Free and Premium representations.
- A Free learner can open Free representations while Premium representations inside the same item remain locked.
- Trial can open Premium representations with a light Trial indicator where useful.
- Expired Trial/Premium still exposes previously vested historical Premium representations while new/future Premium content remains locked.
- Premium locking never hides a learner-owned historical Achievement merely because current access expired.
- Collection does not expose raw internal Staff Evidence/audit workflow as learner content.

## Related

- `piner-member-space.md`
- `piner-journey-architecture.md`
- `piner-journey-surface-semantics.md`
- `piner-home-state-engine.md`
