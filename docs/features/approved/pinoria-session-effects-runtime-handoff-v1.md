---
title: Pinoria Session Effects Runtime Handoff v1
feature_id: pinoria-session-effects
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-session-effects.md
---

# PNR-EFX Runtime Handoff v1

## Purpose
Build the first Pinoria Effect substrate and prove code-defined avatar/House mutations before coupling the system to check-in RNG, dynamic density, PLS, or Wish.

## Scope

### Authorized repositories
- `vmtct/pino-core`
- `vmtct/pino-team-os`

No Founder repo, public web, staging, production, migration operator, production D1, DNS or release action is authorized.

### Authorized packets now
### F0 — Code Catalog
Create stable code-defined Effect identity/catalog support for:
- `RAINBOW`
- `GIANT`
- `TINY`
- `GHOST`

Catalog metadata may include stable key, display name, rarity/documentation label, implementation version, description and capabilities. Behavior parameters remain code-owned. Expose only a bounded read-only private/BO projection if Core transport is needed. Do not create Effect DB rows, assignment tables, RNG, Session hooks, PLS or Wish behavior.

### F1 — BO Catalog Preview
Use existing BO Pinoria navigation/shell conventions. Add a read-only Effect Catalog surface or section using the existing Pinoria BO area. Preferred composition is desktop list/database with a Notion-style side panel consistent with current Ward patterns. The detail panel documents behavior and renders actual sample/full + House-mini previews. No effect editor or behavior customization controls.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP

tos:
  app_family: NONE
  entry_context:
  footer_items: []
  theme:
  primary_action:
  capture_requirements:

bo:
  sidebar_group: Pinoria
  subnavigation: Effects
  primary_layout: SPLIT_VIEW

shared:
  permission_context: existing bounded BO Pinoria read authority; no Effect mutation authority in F1
  cross_domain_links: code-defined Effect catalog only

founder_layout_review: APPROVED
```

### F2 — Render Runtime
Create a reusable Effect host that can apply an explicit, already-resolved supported Effect key to the current character/full-avatar or House-mini presentation. The host must not invent where the Effect key came from and must not create canonical assignment state.

Required implementations:
- `RAINBOW`: current resolved character/loadout forms a silhouette mask; original item appearance is hidden; animated chroma runs over the silhouette. Current appearance changes should change the silhouette rather than using a fixed Rainbow image.
- `GIANT`: House mini approximately 2x visual size, slower/heavier locomotion; full-avatar framing stays usable rather than simply cropping a 2x canvas.
- `TINY`: House mini substantially smaller with faster/lighter locomotion; full-avatar framing remains usable.
- `GHOST`: spectral/translucent appearance with floating/bobbing locomotion; do not create alternate House presence/path authority.

Full-avatar and mini implementations may differ for performance. Preserve semantic identity and respect reduced-motion behavior where current House doctrine requires it.

## Non-goals
Do not implement any part of the following until a new continuation re-reads exact live authority:
- F3 check-in Effect opportunity;
- chance per check-in;
- dynamic density `1 per C expected learners` and effective cap;
- weighted eligible pool/controller;
- policy snapshot;
- SessionEffect persistence/lifecycle;
- F4 PLS multiplier/settlement;
- F5 Wish drop/rarity/featured/echo/pity behavior;
- F6 composed economy lifecycle.

The deferred semantics in the approved parent spec are product direction, not permission to guess current integration points.

## Dependencies and prerequisites
- `PNR-HOUSE` remains the canonical House presence substrate.
- `PNR-WARD` is an overlap, not an F0-F2 merge prerequisite; consume current resolved appearance and revalidate after WARD changes land.
- `PNR-WISH`, live PLS and Session distribution authorities are deferred integration points.
- F0-F2 may begin as explicitly dependent stacked candidates on the exact G0 candidate. They must retain G0 as an explicit dependency and must not merge before G0 is canonical on Core main.
- Re-read exact Core/Team main and pending Pinoria packets before each material packet.

## Module and ownership boundary
Core owns stable Effect identity and eventual assignment/economy semantics. Team owns presentation only. Ward owns character/loadout/Set truth. House owns presence/actor lifecycle. Effect rendering consumes those outputs and must not become a second authority.

Do not introduce a generic Effect DSL, database-authored shaders/movement/economy, manual production grant, or client-side canonical effect assignment.

## Canonical model and contracts
F0-F2 use stable code-defined `effectKey + implementationVersion`. Initial supported keys are `RAINBOW`, `GIANT`, `TINY`, and `GHOST`. The renderer accepts an already-resolved key only and creates no canonical assignment state.

## Persistence and migration
F0-F2 add no Effect persistence, assignment tables, migrations, seeds, RNG receipts, or Session lifecycle rows. Any later persistence belongs to the deferred packet that integrates exact live Session authority.

## Access and trust boundary
Catalog access is read-only and follows existing bounded BO Pinoria access conventions. F1/F2 introduce no Effect mutation permission. Browser-provided Effect keys may drive preview/presentation only and must never create canonical assignment.

## Lifecycle and time
F0-F2 persist no lifecycle. Product semantics remain one Effect per learner per Session and wear-out at Session end, but canonical assignment/expiry is deferred to F3.

## Mutation safety, idempotency, and concurrency
Renderer application is pure/idempotent for the same resolved appearance and Effect key. Unsupported keys fail closed to normal presentation. F0-F2 introduce no RNG or quota transaction.

## Audit and provenance
Code-defined `effectKey + implementationVersion` is the provenance boundary for F0-F2. Preview/rendering emits no learner mutation audit. Deferred distribution must add bounded decision/version evidence.

## Policy and configuration implications
Effect behavior, visuals, movement constants, rarity/documentation label, and later economy semantics are code-defined product behavior. BO distribution controls are deferred live-ops configuration, not an Effect authoring DSL or generic Policy Center rule.

## Errors and observability
- unsupported `effectKey` -> render normal character and surface diagnostic evidence where appropriate;
- preview failure -> isolate to preview; BO page remains usable;
- renderer failure -> must not mutate or break House presence/attendance/Ward state;
- no fallback from one unknown Effect to a different supported Effect.

## Required tests
Core F0:
- focused catalog/transport tests;
- typecheck/lint as applicable;
- feature-contract verification;
- `git diff --check`.

Team F1-F2:
- focused catalog/renderer tests;
- full-avatar + House-mini behavior tests for all four Effects;
- unknown-key fail-closed;
- current Pinoria/Ward/House regression tests;
- typecheck/lint/build as proportional;
- desktop BO Playwright for list + side panel + previews;
- House/TV Playwright for Giant/Tiny/Ghost movement and Rainbow silhouette, including reduced motion where applicable;
- `git diff --check`.

Use DESKTOP-V53L956 for browser-heavy validation if available; otherwise use canonical ISRDREN with reduced concurrency.

## Validation commands
Core: focused tests, `npm run typecheck`, `npm run lint` as applicable, `npm run verify:feature-contracts`, and `git diff --check`.

Team: focused tests, `npm run typecheck`, `npm run lint`, production build, proportional Pinoria regressions, BO desktop Playwright, House/TV Playwright for the four Effects, and `git diff --check`.

## Release risk classification
F0-F2 are read/presentation behavior with no schema or economy mutation. Production promotion still uses the fail-closed release safety-profile classifier at release time; current Jira release Job + PAP-185/applicable Directives own authority, and this handoff grants none.

## Rollout and rollback safety
No migration is introduced. Rollback can remove catalog/renderer consumers without reversing learner state because F0-F2 persist no Effect assignment. No staging or production rollout is authorized here.

## Implementation stop conditions
Stop before material runtime implementation if neither canonical G0 nor the exact approved G0 candidate is present as the parent dependency, live Jira/Git ownership facts show duplicate source ownership, current Team main changes the authoritative renderer/House boundary, or F0-F2 would require guessing unresolved WARD/House semantics. A stacked F0-F2 candidate must not merge before G0 is canonical.

Builder terminal state is `DEV_HANDOFF_READY / PRE-INDEPENDENT-AUDIT`. Engineering does not merge or deploy. Merge Tower owns freshness/reconciliation/audit/merge; Production Train owns release.

## Definition of Done
F0-F2 are complete when the four stable Effects are catalogued by code, BO documents them read-only with actual previews, reusable full/mini render hosts apply them correctly, unknown keys fail closed, current House/Pinoria/Ward regressions remain green, exact candidates are pushed with validation evidence, and each builder packet reaches `DEV_HANDOFF_READY / PRE-INDEPENDENT-AUDIT` without F3-F6 scope leakage.

## Independent audit
Engineering stops before authoritative PRE-MAIN audit. Merge Tower owns current-main reconciliation, exact-head independent audit, freshness and merge. Production Train separately owns release/deployment.
