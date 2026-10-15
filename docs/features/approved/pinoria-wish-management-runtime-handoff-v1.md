---
title: Pinoria Wish Management Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: pinoria-wish-management
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Pinoria Wish Management spec
parent_spec: docs/features/approved/pinoria-wish-management.md
---

# Pinoria Wish Management Runtime Handoff v1

## Purpose

Authorize the remaining Team OS Back Office composition for canonical Wish Release Phase management. Core 0058 behavior already exists and is staging-proven; this handoff does not authorize reimplementing or weakening Core invariants.

## Scope

In `pino-team-os`, extend the existing `/bo/pinoria-wish` desktop management page so an authenticated Founder/control-plane actor can:

- list release phases and load phase detail including assigned slots;
- create a `LIMITED_WARDROBE` DRAFT phase with exactly two featured slots;
- edit a DRAFT phase using `expectedVersion`;
- validate and publish a DRAFT phase;
- assign DRAFT banners to featured slot 1 or 2 with `NEW | RERUN | SEASONAL` release role and `expectedBannerVersion`;
- show phase key, status, exact rule version/hash, window, slot occupancy, banner role/status, and optimistic version;
- retire a PUBLISHED phase only through the canonical Core lifecycle;
- keep existing catalog/banner management on the same BO Wish surface and refresh canonical projections after writes.

Use the existing private `/api/founder/[...path]` Team facade and `PINO_CORE` service binding. Do not add Team persistence or duplicate Core validation.

## Non-goals

No new Core schema/migration/domain rule; no new Wish permission; no Manager/general staff delegation; no TOS navigation change; no Companion banner; no new family/pity behavior; no TV redesign; no Energy Seed purchase; no Policy Center migration; no production rollout.

## Dependencies and prerequisites

- Parent `PNR-WISH` spec is APPROVED and this handoff is registered READY_FOR_IMPLEMENTATION.
- Core current main contains `FounderWishReleasePhaseService`, 0058 migration, Founder release-phase transport routes, versioned Wish rules, and banner lifecycle.
- Existing Team OS main contains `/bo/pinoria-wish`, `CatalogManager`, canonical BO shell placement, `/api/founder/[...path]`, Founder authentication/staging actor, and private `PINO_CORE` binding.
- `tos-access-control` domain contract remains available for TOS Wish execution. This Team management slice does not expand operational permissions.

## Module and ownership boundary

Core `src/modules/wish` remains the sole owner of release phase, rule, banner, slot, pity, and draw semantics. Team OS owns only the React management composition and private transport adaptation already established by the Founder facade. Team code must not query D1, import Core repositories/services, infer overlap/slot validity, or locally rewrite phase authority.

## Canonical model and contracts

Team UI may call only the existing Founder Wish release-phase contracts:

```text
GET  pinoria/wish/release-phases
POST pinoria/wish/release-phases
GET  pinoria/wish/release-phases/:phaseId
PATCH pinoria/wish/release-phases/:phaseId
GET  pinoria/wish/release-phases/:phaseId/validation
POST pinoria/wish/release-phases/:phaseId/publish
POST pinoria/wish/release-phases/:phaseId/retire
POST pinoria/wish/release-phases/:phaseId/assign
```

Create input:

```text
phaseKey
familyKey = LIMITED_WARDROBE
startsAt / endsAt ISO instants
rulesVersion = exact published rule key
maxFeaturedSlots = 2
```

Edit adds `expectedVersion` and cannot change `phaseKey`. Assignment body is exactly `{ bannerId, expectedBannerVersion, featuredSlot, releaseRole }`.

Phase detail projection includes `id`, `key`, `familyKey`, `status`, window, `rulesVersion`, `rulesHash`, `maxFeaturedSlots`, `version`, lifecycle timestamps, and `slots[]` with banner ID/key/display name, featured slot, release role, and banner status.

## Persistence and migration

No Team or Core migration is authorized. Existing 0058 tables/triggers and current Wish schema remain the persistence boundary. Team OS stores no canonical release state. Browser component state is transient UI state only.

## Access and trust boundary

This slice is Founder/control-plane only. The existing Team Founder facade authenticates the Founder actor before forwarding to the private Core Founder transport. A visible BO route, `team.bo.access`, a Manager role, staging URL knowledge, or client-selected actor data never authorizes these writes.

Do not introduce a temporary `pinoria.wish.manage` permission or broaden `/api/founder/**`. If Founder configuration cannot remain on the existing private Founder path, stop and return to an Access-governed delegation spec rather than inventing authority.

TOS Wish view/draw remains independently authorized by existing Center-scoped `pinoria.wish.view` / `pinoria.wish.draw` and is not changed by this handoff.

## Lifecycle and time

Render and preserve Core lifecycle exactly: rule `DRAFT -> PUBLISHED -> RETIRED`, phase `DRAFT -> PUBLISHED -> RETIRED`, banner `DRAFT -> SCHEDULED -> ACTIVE -> RETIRED`. Team UI may format ISO instants for `vi-VN` / `Asia/Ho_Chi_Minh`; submitted values must serialize back to ISO instants. Do not infer publishability or retirement eligibility client-side beyond affordance filtering; Core remains authoritative.

## Mutation safety, idempotency, and concurrency

Every phase edit/publish/retire includes the currently projected `expectedVersion`. Every assignment includes current `expectedBannerVersion`. On stale/overlap/slot/invalid-state conflict, surface the Core error and refresh rather than retrying with a guessed version. No local pre-check substitutes for Core constraints. Release-phase writes are not given client-generated domain IDs.

This UI does not change draw idempotency. Existing TOS draw replay evidence remains authoritative and must continue to be tested in the broader Wish feature.

## Audit and provenance

Do not create Team-side audit state. Core Founder services continue to emit canonical release-phase and banner-assignment lifecycle/audit evidence atomically with their mutations. Team UI only surfaces success/failure and canonical version/hash metadata.

## Policy and configuration implications

The UI selects existing versioned Wish-domain `POLICY` (economy rule) and records release window/slot/banner `OPERATIONAL_DECISION`. It must not edit a PUBLISHED rule in place or reinterpret policy locally. Two-slot capacity, family-shared pity, earned-only currency, and release-role semantics remain `INVARIANT`. Bindings/hosts/secrets remain `DEPLOYMENT_CONFIG`.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP

tos:
  app_family: NONE
  entry_context: NONE
  footer_items: []
  theme: NONE
  primary_action: NONE
  capture_requirements: NONE

bo:
  sidebar_group: Pinoria
  subnavigation: existing /bo/pinoria-wish
  primary_layout: FORM

shared:
  permission_context: Founder/control-plane configuration only; TOS operational permissions remain separate
  cross_domain_links: Core Wish catalog, rules, release phases, banners, Activity/TOS execution, TV reveal projection

founder_layout_review: APPROVED
```

The implementation inherits the existing BO Pinoria navigation slot. Do not add a new sidebar group, TOS app family, footer item, theme, or cross-surface composition.

## Errors and observability

Preserve Core structured errors and bounded messages. Show clear loading, empty, success, stale/conflict, invalid-state, and unavailable states. Do not expose tokens, stack traces, raw binding failures, D1 details, or unnecessary learner data. On Core/facade failure, fail closed and retain no local authoritative fallback.

## Required tests

- Team existing app-boundary/auth tests remain green.
- Targeted lint/typecheck covers the Release Phase component and integration into `WishBoView`.
- Full Team unit suite passes.
- Next production build passes and `/bo/pinoria-wish` remains a BO dynamic route.
- Source review verifies all release-phase requests use `/api/founder/**`; there is no D1/Notion/direct Core public fetch.
- UI shows exactly two featured slots for `LIMITED_WARDROBE`; role choices are exactly NEW/RERUN/SEASONAL.
- Assignment uses current DRAFT banner version; phase lifecycle uses current phase version.
- Existing staging phase can be rendered with both assigned slots without writing new state.
- If a bounded staging write proof is performed, it must use a non-overlapping synthetic future DRAFT phase or another explicitly safe fixture and must not mutate production.
- Broader Wish staging evidence must retain two active same-phase banners, family-shared pity before/after draw, one Energy Seed spend, and exact replay idempotency.

## Validation commands

Core governance branch: `npm run features:index`, `npm run verify:feature-contracts`, then `npm run verify` before merge readiness.

Team OS implementation: re-attest exact current Core main, candidate/worktree cleanliness and live ownership facts, then run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `git diff --check`.

## Rollout and rollback safety

Source implementation and staging deployment only. No production deployment is authorized. No migration is required. Rollback is Team code deployment rollback; canonical Core release-phase state remains intact. Staging smoke should prefer read-only rendering of the already-proven synthetic phase; do not create overlapping published phases merely to prove the UI.

## Implementation stop conditions

Stop if PNR-WISH is not READY_FOR_IMPLEMENTATION on current Core main; current Team main materially changes BO Wish/founder facade contracts; the implementation would require a new permission, new schema, new release family, or new product rule; Founder transport would need to be exposed to ordinary BO users; a phase rule/hash/slot invariant cannot be delegated to Core; or any step requires production mutation.

## Definition of Done

- Core registry/spec/handoff are aligned and governance verify passes.
- Team entry gate resolves `PNR-WISH` as implementation-authorized on current mains.
- Release Phase Manager is integrated into existing `/bo/pinoria-wish` without navigation invention.
- Required Team lint/typecheck/tests/build pass.
- Team PR/CI and independent review have no unresolved P0/P1 spec/code/test drift.
- Staging page can read the canonical 0058 phase/slots through the private Founder path; any write evidence remains bounded and staging-only.
- Production remains untouched.

## Independent audit

Before staging readiness, a fresh reviewer must compare this approved spec and handoff against Core release-phase contracts, Team diff, tests/build, Access boundary, and the already-proven shared-pity/replay behavior. Verify BO placement remains under Pinoria, no TOS/BO shell boundary changed, no new permission was invented, and Founder UI visibility is not treated as authorization. Production still requires a separate explicit release decision.
