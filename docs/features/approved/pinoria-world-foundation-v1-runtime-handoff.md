---
title: Pinoria World Foundation V1 Runtime Handoff
feature_id: pinoria-world-foundation-v1
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-world-foundation-v1.md
---

# PNR-WORLD Runtime Handoff V1

## Purpose

Implement the approved policy-light World substrate: BO-authored World/Scene/layer definitions plus learner WorldInstances with manual Scene access, media-layer unlock state, and exactly one LIVE instance per learner.

## Scope

Authorized repositories are `vmtct/pino-core` and `vmtct/pino-team-os` only. No Founder app, public web, Parent Portal, TOS learner flow, TV runtime, staging mutation, production D1 mutation, or production release is authorized by this handoff.

Core V1 packets:
- migration `0102_pinoria_world_foundation_v1.sql`;
- World/Scene/SceneLayer/WorldInstance persistence and service;
- BO transport and explicit ACL registry entries;
- production migration 0102 verifier/workflow only as release-control-plane support, not execution authority.

Team V1 packets:
- BO navigation entry and `/bo/pinoria-world` workspace;
- bounded BO read/write facade paths;
- PNG/WEBM upload facade;
- World Builder and Student Instances presentation;
- no `/prototype/pinoria-world` production route.
## Required module boundary

Core owns all canonical World definitions, instance state, invariants, audit, and authorization. Team is a BO presentation/facade consumer only. PNR-WARD continues to own Character/Ward appearance; PNR-WORLD stores Character placement and renders the learner's current canonical projection. Student Profile remains learner identity authority.

Required Core types/operations include catalog read, learner instance list/detail, live-instance read, create/update/delete World, create/update/delete Scene, create/update/delete media layer, grant instance, set Scene access, set media unlock, set LIVE, revoke/reactivate, and explicit hard delete.

## Persistence and migration

Append-only migration 0102 creates:
- `pinoria_worlds`;
- `pinoria_world_scenes`;
- `pinoria_world_scene_layers`;
- `pinoria_world_instances`;
- `pinoria_world_instance_scene_states`;
- `pinoria_world_instance_layer_unlocks`;
- uniqueness/index/trigger guards for required Character, membership, and one-LIVE-per-learner.

No media bytes are stored in D1. Assets use existing governed object storage keys. V1 definitions are live references rather than per-instance Scene snapshots.

## Access and trust boundary

All V1 business operations are BO-only and require canonical local-password BO identity. Add distinct permissions for World view/manage/delete and WorldInstance view/grant/configure/set-live/revoke/delete. Destructive permissions remain separate from ordinary management. Team forwards credentials only through `PINO_BO_CORE`; browser-selected identity never substitutes for Core authorization. Media upload accepts 1 byte to 25 MB and only `image/png` or `video/webm`.

## Lifecycle and time

World: DRAFT → ACTIVE → ARCHIVED, with explicit edits allowed by manage authority and hard delete by destructive authority. Scene: ACTIVE/DISABLED. WorldInstance: INACTIVE ↔ LIVE, LIVE/INACTIVE → REVOKED, REVOKED → INACTIVE via explicit reactivate. Grant starts INACTIVE. V1 has no schedule-driven lifecycle.
## Mutation safety and concurrency

Use optimistic version checks for mutable definitions. Enforce exactly one Character layer per Scene and at most one LIVE WorldInstance per learner in the database. LIVE switching must be atomic. Scene/layer instance writes must verify membership even when deleting/relocking existing state. Character cannot be directly disabled/deleted. Omitted optional media fields must preserve persisted state; in particular an omitted `enabled` field must not re-enable a disabled layer.

World hard delete normally fails when referenced. `force=true` is an explicit destructive operation and may delete dependent WorldInstances first. Scene delete may cascade its required Character layer as part of deleting the parent Scene, while direct Character-layer delete remains prohibited.

## Audit and provenance

Core records instance grant, Scene access, media unlock/relock, LIVE switch, revoke, and reactivate with actor and timestamp. Definition writes preserve request actor, timestamps, and optimistic versions. Do not create fake automation actors or infer progression provenance. Future automated unlocks must introduce their own explicit source/decision evidence.

## Policy and configuration implications

V1 intentionally has no Policy Center dependency. World/Scene/layer authoring is domain configuration; learner grant/state toggles are operational decisions. Do not add attendance, Keygate, PLS, curriculum, date, campaign, or achievement rules. No hidden default should auto-unlock a media layer or auto-select LIVE.

## Errors and operational failure

Fail closed on stale versions, duplicate World/Scene/layer keys, duplicate Scene order, direct Character mutation, unsupported/empty/oversize media, cross-World Scene/layer writes, revoked-instance configuration, missing resources, and ACL denial. BO must surface Core failure rather than maintaining optimistic local authority after a failed refresh. Unknown facade routes and methods fail before Core.

Migration 0102 must fail safe unless production ledger is exact 0101 or already exact 0102. The production workflow must revalidate Founder issue authority, exact-main SHA/CI, schema objects, and `PRAGMA foreign_key_check` around the mutation edge.

## Dependencies and prerequisites

- `PNR-WARD` (`pinoria-wardrobe-loadout`) must remain at least LOCAL_INTEGRATED because World Character rendering consumes the canonical current Ward projection.
- `PNR-HOUSE` (`pinoria-house-rollout`) provides existing Character/learner Pinoria contracts used by V1; this feature does not replace House presence authority.
- Existing BO local-password access control remains the operator trust boundary.
- Re-read exact current main before handoff if Ward, Character, BO auth, or migration authority contracts advance.
## Non-goals

Do not implement automatic progression, Keygate/attendance unlock, PLS pricing/economy, campaign sequencing, achievement rules, runtime TV World composition, procedural generation, generic scene scripting, Parent/student authoring, or any second Character/Ward authority. No Production deploy or migration execution is authorized by this handoff.

## Required tests

Core:
- focused service tests for required Character, multiple instances, one LIVE, definition evolution, revoke/reactivate/delete, cross-World membership, omitted-enabled preservation, and Scene-delete cascade;
- BO transport ACL tests covering explicit read/manage/delete/instance authority and bounded media upload;
- migration portability and fresh-chain 0001→0102 verification;
- production migration 0102 verifier/workflow tests;
- permission-registry reconciliation;
- typecheck, lint/feature-contract gates as applicable, and `git diff --check`.

Team:
- facade allowlist and PNG/WEBM upload tests;
- BO source contract test proving Core-backed production workspace, required Character semantics, no progression policy, and no public prototype route;
- typecheck, lint, full Team unit suite, production build, and `git diff --check`;
- authenticated BO browser smoke for World Builder and Student Instances when runtime bindings are available.

## Validation commands

Core minimum: focused Vitest, `npm run typecheck`, `npm run verify:migrations:portable`, `npm run verify:greenfield-rebase`, `npm run verify:prod-migration-0102`, `npm run verify:feature-contracts`, and `git diff --check`. Run the repository full verification gate before final DEV handoff when practical.

Team minimum: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, focused Pinoria World facade tests, and `git diff --check`.

## Rollout and rollback safety

0102 is append-only and adds isolated World tables plus permission-registry entries. Runtime code should remain inert unless BO uses the new routes. Rollback of application code may stop exposing the feature while leaving additive schema in place; do not destructively reverse 0102 in production. Media objects may remain unreferenced after definition deletion and are not silently garbage-collected by V1.

## Implementation stop conditions

Stop and reconcile if current main changes migration head beyond 0101 before 0102 lands, if Ward/Character projection shape changes incompatibly, if BO auth stops using the local-password Core boundary, if implementation requires automatic progression policy, or if a second runtime authority for Character/World state becomes necessary. Do not solve those by broadening V1 silently.
## Definition of Done

V1 is DEV handoff ready when Core and Team exact heads implement only the approved primitives, targeted and proportional repository gates pass, migration 0102 has fresh-chain and production-authority evidence, BO routes remain password-gated and bounded, no public prototype survives, exact branch SHAs are pushed, and the slice is recorded as `DEV_HANDOFF_READY / PRE-INDEPENDENT-AUDIT`.

Engineering does not merge or deploy. Merge Tower owns current-main reconciliation, independent audit, exact-head CI, and merge. Production Train separately owns migration authority and release.

## Independent audit

Independent PRE-MAIN audit must review at minimum: schema invariants and cascade behavior, one-LIVE concurrency, cross-World membership enforcement on both unlock and relock/delete paths, destructive ACL separation, force-delete semantics, media bounds, Team facade allowlists, public-route exclusion, Character/Ward ownership, migration 0102 production guard, and absence of policy leakage. A HOLD/P0/P1 finding returns the slice to remediation; PASS is exact-head only.

## PAP-523 / PAP-549 primitive-first amendment (2026-10-13)

Founder-approved PAP-523 architecture narrows definition persistence to product truth rather than editor completeness. For the bounded PAP-549 World-definition candidate:

- World and Scene display names are editable presentation metadata. They may persist empty and be completed by the BO UI Contract before an operator considers the definition presentable.
- World and Scene PATCH operations are sparse: omitted editable fields preserve their persisted values instead of forcing clients to resubmit a complete editor form.
- World DRAFT/ACTIVE/ARCHIVED order and the former archived-definition edit lock are authoring workflow, not persistence physics. Definition edits may move between those labels; no generic publish/readiness engine is introduced.
- World/Scene canonical keys, optimistic versioning, actor/time provenance, Scene order, governed base PNG, canvas bounds, and the required Character render slot remain strict in this first candidate because they are structural identity/concurrency/renderer contracts.
- WorldInstance grant/LIVE/revoke/reactivate, Scene access, layer unlock membership, economy, inventory/loadout ownership, onboarding grants, and relic grants remain FACT authority and are unchanged. In particular, an ARCHIVED World is still unavailable for a new WorldInstance grant in this candidate.

This amendment deliberately does not make every 0102 field nullable. Further relaxation of base/canvas/Character completeness requires a bounded renderer contract that can represent an incomplete Scene without creating a second readiness authority.
