---
title: Pinoria Wardrobe Runtime Handoff v2
feature_id: pinoria-wardrobe-loadout
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/pinoria-wardrobe-loadout.md
---

## Current S6 handoff ? PAP-1484 / PAP-1499 / Epic PAP-1097

For canonical greenfield Self + Item, the [current S2/S4/S5/S6 authority and
F1?F7 review](./pinoria-wardrobe-loadout.md#current-s2s4s5s6-authority--pap-1484--pap-1097-2026-11-05)
supersedes conflicting F0-only stop conditions and Variant/WEBM/derived-completion
wording below. It records the latest Founder contract and explicitly approved
migration + test fallback. The feature remains PARTIAL / IMPLEMENTING.

0169 provides only separate active SET persistence, canonical ordered member
snapshots, independent Set CAS + expected Self version, immutable receipts/history,
matching audit and a fail-closed member-revoke guard. Existing eight base slots
and ownership remain authoritative. No applied SQL migration is modified.

PAP-1484 implements ApplySet/ClearSet/read, complete missing-owned errors,
application replay and atomic S4 revoke-clear-slot composition. Registered BO
GET `pinoria/selfs/:selfId/set` and POST `.../set/apply|clear` use canonical
loadout view/manage permissions, BO entitlement and explicit Center proof.
The private worker already delegates to bo-transport, which now dispatches these
routes. GET additionally emits `eligibleSets` derived only from fully owned,
published and current Set revisions (Set ID, display name, membership revision,
member count; no R2 media URLs or automatic grants). Normal ApplySet rechecks
eligibility in the transaction. Node24 SQLite tests exercise real service/transport,
Center denial, eligible-list invalidation and rollback.
Starter atomic grant+activate is NOT_IMPLEMENTED: GET returns
`starterAvailable: false`, and no Starter command is exposed. See parent spec
for the single-Self-CAS/multi-member S4 receipt composition blocker.

Before enabling runtime, finish atomic Starter, authenticated worker E2E and Starter races,
and run authorized populated clone rehearsal plus repository-required checks.
No push, merge, deploy, shared Staging SQL or Production mutation is authorized
by this local change. Remaining historical packets below govern only their
nonconflicting scope; they cannot restore legacy authority for canonical Self.

# PNR-WARD Runtime Handoff v2

## Delivery packets
Implement in order:
1. `F0-CATALOG`
2. `F1-SET`
3. `F2-LEARNER`
4. `F3-SESSION`
5. `F4-AUDIT` cross-cutting read plane

This handoff authorizes F0 implementation now. Later packets must not be pulled into F0 for convenience.
## F0 Core scope
- make WARD the wearable item/variant catalog authority;
- preserve the canonical eight-slot visual loadout: five STANDARD body slots plus dedicated AURA_BACK, AURA_GROUND and PATH_MARK slots; Accessory remains non-slot;
- add/normalize item metadata for `gender=ALL|FEMALE|MALE` and `rarityStars=1..5`;
- add/normalize variant render mode `LAYER|STANDALONE|WEBM` plus render metadata and asset revision evidence;
- expose BO-safe list/detail/create/edit/publish/archive contracts;
- enforce lifecycle/version/asset validation and downstream-in-use guards;
- emit immutable audit evidence for catalog mutations.

## F0 Team scope
Surface decision:
- surface: `BO`
- primary device: `DESKTOP`, with phone review/use supported
- sidebar group: `Pinoria`
- primary layout: full-page database/list + right-side detail peek
- founder layout review: `APPROVED`

The list shows item, item type/wearable kind, optional slot, gender, rarity stars, variants, status and collection. Selecting a row/card opens a Notion-like right-side detail panel. Mobile uses a near-full-height sheet while preserving list context behind it.
## Canonical WISH dependency
WISH banner configuration references ACTIVE WARD variants and, after F1, WARD sets. WISH may not mutate wearable identity/render metadata or duplicate set membership. WISH keeps banner/release/probability/pity/duplicate-resonance authority.

Any existing Founder Wish catalog service that currently creates/edits wearable definitions is legacy overlap to be reconciled into WARD-backed contracts. Do not preserve duplicate write authority merely for compatibility.

## Required F0 validation
- item and variant create/edit lifecycle tests;
- gender enum and rarityStars `1..5` validation;
- variant slot inheritance and mismatch rejection;
- render-mode-specific validation for LAYER/STANDALONE/WEBM;
- ACTIVE publish denial for missing/invalid assets;
- stale optimistic version rejection;
- archived/downstream-in-use guard;
- permission denial for view/manage/publish independently;
- audit evidence for create/edit/publish/archive;
- Team list/detail side-panel browser coverage, including phone viewport.

## Stop conditions
Stop F0 implementation if work requires learner ownership/loadout mutation, set completion logic, session choice generation, Wish probability/pity redesign, Shop/economy, direct Team D1 access, staging or production mutation.

## Definition of done
Core exact head passes focused tests + full verification and migration portability. Team exact head consumes Core contracts, passes lint/typecheck/tests/build and browser validation against the approved full-list + detail-peek composition. Merge and production promotion remain separate explicit approvals.
## Purpose
Make WARD the canonical wearable catalog authority and deliver the approved BO control plane before SET, LEARNER and SESSION packets depend on it.

## Scope
F0 only: item/variant catalog, render metadata, lifecycle, permissions, audit, BO list/detail/preview and WISH reference boundary.

## Non-goals
No learner ownership/loadout, set completion, session choice, Shop/economy, Wish probability/pity redesign, staging or production promotion.

## Dependencies and prerequisites
Consume current Access Control and Core audit/id/version primitives. Existing Wish wearable data is migration/reconciliation input, not future write authority.

## Module and ownership boundary
PNR-WARD owns wearable item/variant identity and rendering contracts. PNR-WISH references ACTIVE WARD entries for distribution configuration and owns banner/release/draw semantics only.
## Persistence and migration
Prefer additive forward migration from existing shared wearable tables. Preserve stable canonical IDs and historical references while moving wearable-definition writes behind WARD contracts. Do not destructively rewrite existing Wish history.

## Access and trust boundary
Core resolves authenticated actor and `catalog.view/manage/publish` permission server-side. BO input is never authority for actor, lifecycle or downstream-reference safety.

## Lifecycle and time
Catalog lifecycle is DRAFT → ACTIVE → ARCHIVED with optimistic versioning and UTC audit timestamps. Archived entries remain historically resolvable.

## Mutation safety and concurrency
Create/edit/publish/archive are optimistic-version protected. Publish validates required assets/render metadata and downstream reference constraints. Stale writes fail closed.

## Audit and provenance
Record actor, action, subject item/variant, before/after version/status, request identity and relevant validation outcome without unnecessary learner data.

## Policy and configuration implications
Canonical F0 metadata includes item type `WEARABLE|ACCESSORY`, wearable kind `STANDARD|AURA_BACK|AURA_GROUND|PATH_MARK`, an eight-slot visual loadout across wearable kinds, no slot for Accessory, gender `ALL|FEMALE|MALE`, rarityStars `1..5`, lifecycle and render mode. WISH probability/pity remains separate policy.
## Errors and operational failure
Return stable domain failures for invalid metadata, missing/invalid assets, forbidden permission, stale version, archived parent/reference, duplicate key and downstream-in-use conflict. Do not silently downgrade publish failures to draft success.

## Required tests
Cover item/variant lifecycle, gender and rarity validation, slot inheritance, LAYER/STANDALONE/WEBM validation, publish asset guards, optimistic concurrency, permission separation, audit emission, WISH reference compatibility, and BO desktop/mobile side-peek behavior.

## Validation commands
Core: focused Wardrobe/Wish overlap tests, `npm run verify:feature-contracts`, `npm run types`, migration portability and `npm run verify`. Team: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, plus Playwright browser review for desktop and phone viewports.

## Rollout and rollback safety
Implementation remains local until separately authorized. Any later migration/release must preserve existing wearable IDs and Wish history; rollback must not orphan historical banner, ownership or loadout references.

## Implementation stop conditions
Stop if F0 requires learner ownership/loadout behavior, set completion, session choice, Wish probability/pity change, Shop/economy, destructive migration, direct Team D1 access or remote mutation.

## Independent audit
Fresh reviewer must inspect exact-head Core and Team diffs, authority transfer from Wish to Ward, migration/reference safety, permissions, audit, render validation, browser behavior and production exclusions before merge readiness.

## F1-SET implementation addendum
F1 is stacked on F0 exact base `77546796c204fb1dd035ca61c6e78529843ff834` until F0 audit/fix/merge completes. Before F1 audit or merge readiness, rebase/reconcile onto the final merged F0 head.

Canonical F1 persistence must not reuse the legacy Wish-shaped `pinoria_wearable_sets.bearer_id` ownership model as new authority. Introduce WARD-owned set persistence and preserve legacy Wish history without destructive rewrite.

The canonical Set model contains stable id/key/name/status/version, member rows referencing F0 `pinoria_wearable_variants.id`, and an optional synthesized WEBM asset reference. It contains no copied F0 item/variant metadata and no separate poster/fallback asset.

BO presentation is Founder-approved: full-page Set list with right-side detail peek; list columns are Set, Members, WEBM, Status. Detail edits Members and Synthesized WEBM only. WEBM can be selected from authorized R2 inventory or uploaded via platform media flow. Fallback preview is generated by stacking member layers through the canonical F0 renderer.

## F2-LEARNER implementation addendum
F2 is stacked on the reconciled F1 Core head `4ebf1f6`. It promotes the existing Wardrobe ownership/loadout service rather than creating a second learner-wardrobe authority.

Core must persist and validate all eight slots. F2 render projection derives ACTIVE F1 set completion from the current five STANDARD slots. A completed Set WEBM suppresses STANDARD layer rendering only; `AURA_BACK`, `AURA_GROUND`, and `PATH_MARK` remain composable effect layers. Suppressed STANDARD selections remain persisted so layered rendering restores them when set completion breaks.

BO uses a full learner list with right-side side peek. Detail surfaces character preview, eight-slot loadout and owned wardrobe. Equip/unequip/loadout save are real Core mutations. Grant/revoke use canonical F0 variant references; revoke is explicit, audited, history-preserving and denied while the variant is equipped.

F2 permissions are BO-specific `pinoria.ward.learner.view`, `pinoria.ward.learner.manage`, and `pinoria.ward.learner.grant`. Existing TOS `pinoria.wardrobe.*` permissions remain compatibility/frontline authority and must consume the same Core service and eight-slot parser.

## F3-SESSION implementation addendum
F3 stacks on the canonical F2 Core head for this delivery packet. Reuse F2 ownership/loadout authority; do not create a second inventory or equip engine.

Persist one candidate set per open `student_visit`. `WARD_SESSION_V1` is a versioned domain algorithm invariant, not editable Policy Center configuration. Candidate generation snapshots the current loadout/wardrobe state and persists exactly three distinct ACTIVE owned variants that are not already selected in their own slot. Fewer than three eligible variants is an explicit ineligible outcome and must not produce a partial set.

Candidate ordering is deterministic from `visitId`, learner ID, policy version and variant ID. Once persisted, candidate IDs/order are immutable for the visit. TOS and Pinoria TV consume the same persisted state; neither client performs randomization.

Selection must atomically transition the candidate set and the F2 loadout. It replaces only the chosen variant's slot, preserves the other seven slots, requires the visit to remain open and the loadout version to equal the creation snapshot, revalidates ACTIVE ownership, and is idempotent. A second different selection is rejected. Emit immutable audit evidence for candidate creation and confirmation.

Team Surface Decision:
- surface: `TOS` mutation flow; Pinoria TV read-only projection
- primary device: `MOBILE`
- TOS app family: `PINORIA`
- entry context: immediately after successful House check-in; no new global navigation
- primary action: choose one of exactly three Ward variants
- TV: display the same candidate set and confirmed state; no mutation authority
- founder layout review: `APPROVED` by inheritance from the existing Pinoria TOS/TV composition

Required validation includes deterministic reload stability, exactly-three cardinality, insufficient-pool failure, open-visit binding, stale-loadout rejection, candidate ownership/lifecycle revalidation, exactly-once selection, one-slot replacement preserving the other seven slots, TOS/TV projection parity, and desktop/mobile browser coverage where applicable.
