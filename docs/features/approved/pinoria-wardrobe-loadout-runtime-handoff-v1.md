---
title: Pinoria Wardrobe & Loadout Runtime Handoff v1
feature_id: pinoria-wardrobe-loadout
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-wardrobe-loadout.md
---

# PNR-WARD Runtime Handoff v1

## Authorized implementation
Add bounded Core persistence/contracts for owned wearable inventory and five-slot loadout, then add the staff TOS inventory/equip surface. Use existing canonical wearable variant IDs. Reconcile the shared Wish catalog slot taxonomy to `HEAD/HAIR`, `FACE`, `HEADWEAR`, `OUTFIT`, `BACK` (including `WINGS` → `BACK`) without extending Wish draw, pity, banner, or release semantics.

## Core scope
- additive ownership plus slot-driven loadout persistence;
- authorized inventory read and equip/unequip command;
- explicit grant provenance and safe MVP seed/grant path;
- character/House read projection with HEAD/HAIR, FACE, HEADWEAR, OUTFIT, BACK loadout;
- audit, idempotency, optimistic version, and fail-closed ownership/slot checks.

## Team scope
- selected learner Wardrobe panel;
- five slot tabs/groups: HEAD/HAIR, FACE, HEADWEAR, OUTFIT, BACK;
- owned-item choices plus `None`;
- layered preview and explicit Apply;
- no Shop, price, purchase, Wish trigger, or learner-side authority.

## Parallel-work boundary
Core wardrobe persistence/contracts may be built in parallel with `PNR-HOUSE-VIS` Team TV/House scene work. Delay shared TOS Pinoria component integration until both branches have stable contracts, or keep it in a separate final integration commit/worktree.

## Required tests
- duplicate grant idempotency;
- owned vs unowned equip;
- slot compatibility and empty slot;
- optimistic-version and idempotency mismatch conflict;
- actor/Center/learner authorization denial;
- exact loadout projection into House character DTO;
- Team inventory grouping, preview, Apply, and persistence after reload.

## Stop conditions
Stop if implementation requires Shop/economy, duplicate wearable catalog authority, direct D1 access from Team, or changing Wish pity/draw semantics.

## Definition of done
Core exact head has migrations/contracts/tests green; Team exact head has lint/typecheck/tests/build and browser validation; five-slot loadout composes into House projection; no production mutation occurs.

## Purpose
Deliver canonical learner wearable possession and persistent five-slot loadout for the House MVP without extending Wish economy.

## Scope
Core ownership/loadout persistence, grant provenance, inventory read, equip/unequip, House projection enrichment, and bounded staff TOS Wardrobe UI.

## Non-goals
No Shop, purchase, trading, gifting, salvage, duplicate conversion, new rarity economy, Wish draw/release/pity changes, learner self-service, or production promotion.

## Dependencies and prerequisites
Consume `pinoria-house-rollout` at `LOCAL_INTEGRATED`, the existing `pinoria-wish-management` wearable catalog contract, and `tos-access-control` authorization contract. Wish execution itself is not a runtime prerequisite for equip/list.

## Module and ownership boundary
`PNR-WARD` owns learner possession and HEAD/HAIR, FACE, HEADWEAR, OUTFIT, BACK loadout. Existing Wish catalog remains the MVP wearable-definition source. House/TV consumes read-only projection and never owns inventory truth.

## Persistence and migration
Use additive Core migration(s) for owned wearable and loadout records, with unique learner+variant ownership, one loadout per learner/character, slot-compatible references, versions, timestamps, and explicit acquisition provenance.

## Access and trust boundary
All reads/mutations resolve current authenticated staff, Center scope, learner context, and permission server-side. Browser-supplied ownership, actor, or learner IDs are never authority.

## Lifecycle and time
Ownership is durable from grant until a future explicit lifecycle is approved. Loadout persists across visits and changes only through equip/unequip; UTC timestamps record grants and mutations.

## Mutation safety, idempotency, and concurrency
Grant/equip commands require idempotency keys and optimistic versions. Same key/fingerprint replays; mismatch conflicts. Ownership and slot compatibility are protected by Core constraints plus domain validation.

## Audit and provenance
Audit grants and loadout changes with actor, learner, variant, slot, provenance, request/idempotency identifiers, and no unnecessary child-private data.

## Policy and configuration implications
Three MVP slots are invariant. Seeded common-item set and presentation ordering are operational configuration; no Founder business-policy runtime is introduced.

## Errors and observability
Stable failures cover unowned item, wrong slot, missing/inactive learner, forbidden scope, stale version, replay mismatch, duplicate grant, and unavailable catalog reference.

## Validation commands
Core: focused tests, `npm run verify`, and fresh isolated migrations. Team: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, plus browser validation of inventory grouping/preview/apply/reload.

## Rollout and rollback safety
Additive migrations and implementation may reach staging only under normal release governance. Production promotion requires separate explicit approval; rollback must preserve already-granted ownership evidence.

## Implementation stop conditions
Stop if work requires duplicate wearable catalog authority, Wish pity/draw changes, direct Team D1 access, Shop/economy, destructive migration, or production/shared mutation.

## Independent audit
A fresh reviewer must inspect Core and Team exact-head diffs, migration invariants, authorization, overlap with Wish catalog/ownership effects, House projection, tests, and production exclusions before merge/release.
