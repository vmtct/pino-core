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

Make Free versus Premium Collection value legible without violating the durable-ownership doctrine for items a learner has already earned or created.

Collection is not a raw Evidence feed. It is the learner-facing record of intentionally surfaced creations, recordings, milestones, moments, and durable Artifacts.

## Two visible lanes

Piner Collection should distinguish at least conceptually between:

- Free Collection; and
- Premium Collection.

This is a product/access distinction, not a requirement for two separate storage systems.

Core may store one canonical item/ownership model with entitlement/provenance metadata while Piner renders the appropriate lanes.

## Free learner

A learner who has only Free/Open Studio access can open owned Free Collection items normally.

Premium Collection may be previewed as an aspirational lane, but unowned Premium content must appear locked and must not be represented as if the learner already owns it.

A locked Premium preview may route to a moderate Premium-discovery CTA.

Free Collection must remain useful on its own rather than being visually dominated by locks.

## Active Trial Premium

Trial uses real Premium product behavior rather than a demo shell.

Premium Collection items legitimately created/earned during Trial are accessible and should carry a light Trial indicator where useful for parent comprehension.

The Trial screen may include a moderate Premium continuation CTA, but the CTA must not falsely imply that already earned durable achievement will be deleted if the family does not convert.

## Active Premium

Active Premium can access owned Free and Premium Collection items according to normal visibility/privacy policy.

## Expired Trial / expired Premium

Expiry blocks new Premium progression and future entitlement-gated unlocks, but it does not revoke durable ownership of previously earned/created Collection items.

Therefore:

- owned prior Premium/Trial items remain viewable;
- future/unowned Premium previews remain locked;
- the screen should explicitly communicate that progression/access has ended;
- a clear Premium continuation CTA may be shown.

Doctrine remains:

> Access expires. Achievement does not.

`locked future Premium content` and `owned historical Premium item` are different states and must not be conflated.

## Item provenance

A learner-facing Collection item should be able to retain semantics equivalent to:

- learner owner;
- Free or Premium provenance/access lane;
- source Path/Session/Journey context when relevant;
- whether the item was created during Trial when useful for UX/audit interpretation;
- durable ownership status;
- relation to Evidence/Achievement/Artifact where applicable.

Exact schema names remain implementation work.

## CTA behavior

Premium CTAs should remain proportional to context:

- Free: explicit but non-hostile discovery CTA;
- Trial: light continuation CTA;
- Expired: clearer resume/continue CTA because progression is visibly locked;
- Active Premium: no unnecessary upsell inside normal Collection use.

Future plan/pricing comparison may follow a SaaS-style comparison and in-place upgrade pattern when pricing/payment policy is approved.

## Acceptance Criteria

- Free owned items remain fully usable without Premium.
- Unowned Premium preview content appears locked for Free learners.
- Trial-created Premium items are accessible during Trial and may carry a light Trial badge.
- Expired Trial/Premium still exposes owned historical Premium items while new/future Premium progression remains locked.
- Premium locking never hides a learner-owned historical Achievement merely because current access expired.
- Collection does not expose raw internal staff Evidence/audit workflow as learner content.

## Related

- `piner-member-space.md`
- `piner-journey-architecture.md`
- `piner-journey-surface-semantics.md`
- `piner-home-state-engine.md`
