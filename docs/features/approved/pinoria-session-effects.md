---
title: Pinoria Session Effects
feature_id: pinoria-session-effects
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
surfaces: pino-core, pino-team-os
---

# Pinoria Session Effects

## Scope classification
`PNR-EFX` is the bounded Pinoria capability for temporary, code-defined avatar mutations called Effects. An Effect changes how the current Pinoria character is presented and may later alter session-scoped game economy. Effects are not Ward items, Set members, owned inventory, or learner achievement rewards.

## Founder-approved product rules
1. Effects are random world/game mutations, not rewards for learning quality, attendance quality, homework, teacher judgement, or achievement.
2. An Effect exists for one learning Session only and wears out when that Session ends. There is no charge inventory, carry-over, transfer, equip, cleanse, or persistent ownership in v1.
3. A learner may have at most one active Effect in one Session in v1. Generic Effect stacking is not authorized.
4. Each Effect is implemented one-by-one in code. Do not create a generic visual/economy DSL that attempts to parameterize arbitrary Effects.
5. BO does not author or customize Effect behavior. BO eventually controls only live distribution inputs and shows a read-only Effect catalog/documentation/sample.
6. Effect behavior may intercept different presentation stages. Examples include composition masking, shaders, scale, locomotion, House presence, animation, and later economy hooks.
7. `RAINBOW` uses the learner's exact current resolved character/loadout only to form the silhouette; original item appearance is suppressed and animated chroma runs over that silhouette.
8. `GIANT` materially changes House mini presentation/locomotion: approximately 2x visual scale and slower, heavier movement. Exact implementation is code-owned, not BO-configurable.
9. Ward/Set identity remains meaningful under an Effect because the exact current appearance still determines silhouette/shape where relevant.
10. Initial delivery must build the Effect framework and visual application before distribution RNG, PLS multipliers, or Wish modifiers are integrated.

## Deferred distribution semantics
The following rules are approved product direction but are deliberately deferred until the corresponding live Session/PLS/Wish authorities are canonical and can be integrated against exact code:
- each eligible learner check-in is one Effect opportunity;
- a check-in opportunity is idempotent and never re-rolls after undo/re-check-in;
- BO will control `chance per check-in`;
- BO will control dynamic Effect density as `1 Effect slot per C expected learners`;
- effective Session cap is derived from expected participation, conceptually `ceil(expectedParticipation / C)` for positive participation and `0` for zero expected participation;
- quota/density is a hard cap, not a target; remaining check-ins stop rolling after the cap is consumed;
- Effect selection among eligible code-defined Effects uses BO-controlled weights;
- policy is snapshotted for the Session before Effect opportunities begin;
- PLS Effects apply only to the PLS harvest of that Session;
- Wish Effects apply only to Wishes made while that Session Effect is active.

These semantics MUST NOT be implemented in F0-F2. They require a later Founder/Engineering continuation against current live participation/session, PLS, and Wish authority.

## Initial Effect set
F0-F2 must prove heterogeneous code-defined behavior rather than color variants:
- `RAINBOW` — composition/silhouette + animated chroma presentation;
- `GIANT` — scale + House locomotion/presence mutation;
- `TINY` — inverse scale + fast locomotion mutation;
- `GHOST` — transparency/spectral presentation + floating locomotion.

`GOLDEN`, `LUCKY`, and other economy-bearing Effects may be catalogued later, but no PLS or Wish mechanic is authorized in the initial packets.

## BO behavior
BO has two distinct responsibilities:
- **Effect Catalog** — read-only documentation and live/sample rendering for code-supported Effects;
- **Effect Controller** — later live-ops distribution controls only (`enabled`, chance/check-in, density, eligible keys, weights).

BO must never expose controls such as `scale`, `walkSpeed`, shader parameters, PLS multiplier, Wish modifier, or arbitrary Effect script fields.

## Runtime model
Effect identity uses a stable code key and implementation version. The eventual Session assignment record may carry semantics equivalent to:
- `sessionId`;
- canonical learner/Pinoria identity;
- `effectKey`;
- `effectVersion`;
- assignment/expiry timestamps;
- active/expired lifecycle.

The initial F0-F2 packets do not create assignment persistence or RNG. They only establish supported code-defined Effect identity, catalog projection, renderer hooks, and preview/application capability.

## Platform Foundations Review
### F1. Domain Authority and Canonical Identity
Pinoria owns Effect identity and eventual Session Effect assignment/economy semantics. Core is canonical for stable Effect keys and future server-side assignment/economy. Team owns presentation implementation for full avatar and House mini surfaces only. Ward remains owner of loadout/items/Sets; Effect never becomes Ward inventory.

### F2. Access Control, Actor Context, and Trust Zone
Initial catalog is read-only staff/BO information and must use the existing BO/private trust path if served from Core. Initial renderer has no privileged mutation. Later Controller/assignment work must use canonical Access permission/scope and server authority; browser-provided effect keys must never create a canonical assignment.

### F3. Lifecycle and Time
An Effect is Session-scoped. Later assignment becomes active only for the exact Session and expires at Session end. Reopen/attendance correction must not silently create a second gameplay run. F0-F2 have no persisted lifecycle.

### F4. Mutation Safety, Idempotency, and Concurrency
F0-F2 are read/presentation-only and create no canonical Effect assignment. Later check-in roll and density-cap claim must be server-side, idempotent, concurrency-safe, and fail without breaking attendance/check-in.

### F5. Audit and Change Provenance
Code-defined Effect key/version is the stable provenance boundary. F0-F2 require no noisy learner audit. Later assignment/distribution must retain bounded decision/version evidence sufficient to explain the applied Effect without exposing raw RNG to normal staff UI.

### F6. Policy, Configuration, and Decision Ownership
Effect behavior, visual identity, rarity, implementation version, PLS/Wish semantics and movement constants are code-defined product behavior. BO live distribution inputs are operational/live-ops configuration, not an Effect authoring DSL. The initial packets introduce no Founder Policy Center integration.

### F7. Errors, Observability, and Operational Failure
Unknown/unsupported Effect keys fail closed to normal unmutated presentation and diagnostic evidence; they never fall back to another Effect. Effect rendering failure must not break attendance, Session authority, Ward state, or House presence. Later invalid/empty distribution pools must skip Effect processing without breaking check-in.

## Delivery packets
- `PNR-EFX/G0-GOVERNANCE` — canonical spec, registry and implementation handoff.
- `PNR-EFX/F0-CODE-CATALOG` — stable code-defined Effect keys/catalog metadata/version and read-only Core projection; no persistence, RNG or economy.
- `PNR-EFX/F1-BO-CATALOG-PREVIEW` — BO read-only Effect catalog with actual code-driven full/mini previews; no customization controls.
- `PNR-EFX/F2-RENDER-RUNTIME` — reusable full-avatar/House-mini Effect host plus `RAINBOW`, `GIANT`, `TINY`, `GHOST` implementations; accept an explicit already-resolved Effect key but create no canonical assignment source.
- `PNR-EFX/F3-DISTRIBUTION` — deferred: check-in opportunity, chance, dynamic density, weights, snapshot, atomic cap.
- `PNR-EFX/F4-PLS` — deferred until exact live PLS harvest authority is canonical.
- `PNR-EFX/F5-WISH` — deferred until exact live Wish authority is canonical.
- `PNR-EFX/F6-COMPOSED-E2E` — final Session lifecycle and economy composition.

Initial authorized implementation scope is **F0-F2 only**. F0-F2 may be developed as dependent stacked candidates on the exact G0 head before G0 merges, but they must not be treated as independent authority or merge before G0 becomes canonical. F3-F6 are explicitly deferred.

## Acceptance criteria for F0-F2
1. Registry exposes stable `RAINBOW`, `GIANT`, `TINY`, `GHOST` keys and implementation versions without DB-authored behavior.
2. BO catalog is read-only and documents actual supported behavior/capabilities with previews.
3. Rainbow derives a mask/silhouette from the exact current composed character and suppresses original item appearance while active.
4. Giant visibly enlarges House mini presence and slows locomotion without allowing scene escape/clipping beyond House safety bounds.
5. Tiny visibly shrinks House mini presence and increases locomotion cadence/speed within House safety bounds.
6. Ghost uses spectral/translucent presentation and floating locomotion without creating a second actor/path authority.
7. Full and mini surfaces may use different optimized implementations while preserving the same Effect identity.
8. Unknown Effect keys fail closed to normal presentation.
9. No F0-F2 code introduces RNG, density/quota, PLS mutation, Wish mutation, manual production grant, persistent ownership, or cross-session carry.
10. Existing House/Pinoria/Ward presentation regressions remain green.

## Non-goals for initial delivery
No Effect distribution controller, chance calculation, expected-participation calculation, SessionEffect persistence, PLS multiplier, Wish odds/pity/drop modification, Effect inventory, generic stacking, generic DSL, production grant button, staging/production deployment, or production data mutation.

## Related authority
- `PNR-HOUSE` — current House presence/projection substrate.
- `PNR-HOUSE-VIS` — Pinoria House presentation direction.
- `PNR-WARD` — current/resolved character appearance and loadout authority; overlap but not an F0-F2 merge prerequisite.
- `PNR-WISH` — future Wish integration only; deferred from F0-F2.

