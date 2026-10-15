---
title: Pinoria Wish Management Runtime Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: pinoria-wish-management
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Pinoria Wish Management spec
parent_spec: docs/features/approved/pinoria-wish-management.md
supersedes: docs/features/approved/pinoria-wish-management-runtime-handoff-v1.md
---

# Pinoria Wish Management Runtime Handoff v2

## Purpose

Authorize the next bounded continuation after Release Phase BO staging readiness: explicit featured-banner choice inside the existing generic Pinoria Activity execution surface.

The current runtime correctly supports two ACTIVE banners in one release phase and family-shared pity, but generic `WISH_DRAW` Activity resolution currently chooses `banners[0]`. This makes featured slot 2 operationally invisible in TOS. v2 closes that gap without a new route, navigation family, schema, permission, or TV handler.

## Scope

In `pino-core`:

- project every currently ACTIVE banner for the Activity family in canonical release/slot order;
- expose those banners as runtime Wish choices under the existing available-Activity projection;
- accept an optional generic `selectionKey` on the existing Activity execute command;
- for `WISH_DRAW`, resolve `selectionKey` only against the current ACTIVE banners for the Activity family;
- preserve legacy omission behavior by selecting the first canonical banner while older Team clients are still deployed;
- reject a supplied selection that is not an ACTIVE banner in that family;
- keep Energy Seed, pity, guarantee, draw idempotency, ownership/resonance, audit, and TV reveal semantics unchanged.

In `pino-team-os`:

- keep the existing `/pinoria` Activity panel and `/api/tos-learning/pinoria/activities/execute` facade;
- render the canonical Wish banner choices supplied by Core, including featured slot/release role when projected;
- default the local visual selection to the first canonical choice only as UI convenience;
- send the selected canonical choice back as `selectionKey` with `activityId`, `actionKey`, Center, learner, and the existing idempotency key;
- refresh canonical Activity state after execution exactly as today.

## Completed predecessor

Handoff v1 is complete at staging for its bounded scope: Team Release Phase Manager is merged, deployed to `pino-team-os-staging`, its client bundle is serving, and the private Founder projection reads the canonical 0058 two-slot phase. v2 does not reopen BO Release Phase implementation.

## Non-goals

No migration or new persistence; no new Activity definition per banner; no new TOS route, app family, footer item, or navigation; no new Wish permission; no Manager delegation; no direct Wish endpoint from the browser; no new pity family; no release-phase mutation; no TV redesign; no production rollout.

## Dependencies and prerequisites

- Parent `PNR-WISH` remains APPROVED / PARTIAL / READY_FOR_IMPLEMENTATION.
- Core current main contains release phase 0058, two-slot active-banner ordering, family-scoped pity, generic Pinoria Activity runtime, and private TOS Wish execution.
- Team current main contains the existing `/pinoria` Activity panel and `/api/tos-learning/[...path]` private facade.
- `tos-access-control` remains the authority for staff identity, Center scope, and Wish view/draw permissions.
- Handoff v1 Release Phase BO composition is already staging-proven and is not reopened.

## Module and ownership boundary

Core `src/modules/wish` owns banner/pity/draw semantics. Core `src/modules/pinoria` owns Activity projection and execution resolution. Team OS owns only transient presentation state in the existing Activity panel and forwards the opaque Core-projected selection through the existing facade. Team must not query D1, infer active banners, or manufacture canonical banner IDs.

## Persistence and migration

No migration is authorized or required. Existing Wish, Activity, wallet, pity, draw, replay, and reveal tables remain unchanged. `selectionKey` is transient request/projection data and creates no new stored authority.

## Lifecycle and time

Banner eligibility is evaluated from current Core ACTIVE state and existing half-open release windows at request/execution time. A choice projected earlier may become invalid before execution; Core must fail closed rather than honoring stale client state. No lifecycle transition is added by this slice.
## Canonical contract

The existing available-Activity endpoint remains:

```text
GET pinoria/activities/available?centerId=...&studentProfileId=...
```
For `WISH_DRAW`, its context adds canonical `choices[]`. Each choice has an opaque `selectionKey` owned by Core plus the banner projection and learner state needed for the existing TOS card. Team must not derive or synthesize banner identity.

The existing execute endpoint remains:

```text
POST pinoria/activities/execute
```

Its body remains the generic Activity command and may now include:

```text
centerId
studentProfileId
activityId
actionKey
selectionKey?   # opaque Core-projected runtime choice
```

For Wish, Core validates the supplied selection against the Activity snapshot family and current ACTIVE banner set before resolving a draw. For non-Wish handlers, a supplied selection is unsupported and must not change execution semantics.

## Authority and invariants

- Core Wish remains authority for banner activity, family membership, release phase/slot metadata, pity, wallet, draw and reveal.
- Core Pinoria Activity runtime remains authority for resolving an Activity definition into an executable Wish choice.
- Team owns only transient selection UI and sends no `bannerId` authority of its own.
- Two featured choices share the same family pity/guarantee and Energy Seed wallet; selecting a different banner never resets or forks family pity.
- A choice changes only which current featured banner receives the already-canonical Wish draw.
- Release role remains merchandising metadata and does not affect odds or pity.
## Access and trust boundary

Authorization stays on the existing private TOS transport using canonical `pinoria.wish.view` / `pinoria.wish.draw` and Center/Visit context. Browser-selected `selectionKey` is not authority; Core re-resolves and validates it at execution time.

## Mutation safety, idempotency, and concurrency

Existing `Idempotency-Key` replay remains the mutation boundary. Exact replay with the same Activity/action/selection material returns the same draw and must not spend another Seed or advance pity again. Reusing an idempotency key with materially different selection must remain conflict-safe through the canonical replay fingerprint.

## Audit and provenance

No Team-side audit record is added. Canonical Wish draw/replay/audit evidence continues to record the resolved banner and mutation provenance. The runtime selection itself is observable through the resulting canonical draw and request ID without creating a second audit authority.

## Policy and configuration implications

Two-slot capacity, earned-only currency, family-shared pity, immutable published rules, and release-role semantics remain `INVARIANT`. Which current featured banner the staff selects is an `OPERATIONAL_DECISION` constrained to Core-projected choices. No new `POLICY` or `DEPLOYMENT_CONFIG` is introduced.

## Errors and observability

Forged, stale, inactive, or wrong-family selection returns a bounded validation/conflict error with the existing Core request ID. Team displays the bounded error and refreshes Activity state. Do not expose stack traces, raw D1/binding payloads, tokens, or unnecessary learner data.
## Rollout and rollback safety

Rollout is intentionally two-step and staging-only:

1. deploy Core support first with `selectionKey` optional and legacy first-choice fallback;
2. deploy Team support second so new clients always send an explicit projected choice.

This avoids a Core-first compatibility outage. Production remains separately authorized and is outside this handoff.

## Required tests

- Core available Activity projects both ACTIVE banners from one two-slot `LIMITED_WARDROBE` release phase in canonical slot order.
- Both projected choices expose the same family pity/guarantee and wallet while retaining banner-specific bearer/set state.
- Explicit slot-2 `selectionKey` resolves a draw against slot 2, not slot 1.
- Unknown, inactive, wrong-family, or forged selection fails closed.
- Legacy omitted selection still resolves the first canonical active banner during rollout compatibility.
- Exact replay of an explicit selected draw returns one canonical draw; changed selection with the same replay key cannot create a second material command.
- Team renders both choices on the existing Activity card and posts only the Core-projected `selectionKey` through the existing TOS facade.
- Existing Egg Hatch and Companion Ritual Activity behavior remains unchanged.
- Full Core and Team validation/build suites remain green.
## Validation commands

Core: `npm run pino:resume -- --feature PNR-WISH --project PRJ-PNR`, targeted Wish/Activity tests, `npm run types`, `npm run verify`, and `git diff --check`.

Team: re-attest exact current Core main, candidate/worktree cleanliness and live ownership facts, then run targeted Activity contract tests, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `git diff --check`.
## Team Surface Decision

```yaml
surface: DUAL
primary_device: DESKTOP

tos:
  app_family: PINORIA
  entry_context: existing /pinoria learner Activity panel
  footer_items: []
  theme: inherited PINORIA
  primary_action: select featured banner then execute Wish Activity
  capture_requirements: [canonical learner, Center, open Visit]

bo:
  sidebar_group: Pinoria
  subnavigation: existing /bo/pinoria-wish
  primary_layout: FORM

shared:
  permission_context: Founder/control-plane BO configuration plus canonical Center-scoped TOS Wish authority
  cross_domain_links: Wish release phase, banners, Activity runtime, learner family pity, TV reveal

founder_layout_review: APPROVED
```

The TOS change is in-place composition only. Do not create a new route or navigation item.
## Staging evidence

Prefer the already-existing synthetic 0058 phase and learner. Read-only evidence should prove the TOS available projection contains both slot choices. A single bounded slot-2 draw is justified only if needed to prove the new selection path itself; do not create another release phase or another synthetic learner merely for repetition.

## Implementation stop conditions

Stop if the change requires schema, a new permission, a new TOS route/navigation family, direct browser Wish authority, a second Activity definition per banner, client-side pity logic, a TV-specific mutation path, or production mutation. Also stop and reconcile if current Core/Team main materially changes Pinoria Activity or Wish execution contracts.

## Definition of Done

- PNR-WISH registry points to this v2 handoff while retaining v1 as historical supplemental evidence.
- Core generic Activity runtime can project and validate both featured Wish choices without changing family pity semantics.
- Team existing `/pinoria` Activity panel lets staff choose either current featured banner and sends the opaque Core selection through the same execute route.
- Unit/integration tests cover slot 2, forged selection, replay, and non-Wish regression.
- Core staging is deployed first, Team staging second, and read-only staging available-Activity evidence shows both choices.
- If one bounded slot-2 staging draw is used, exact replay remains single-spend/single-draw and shared pity remains one family row.
- Production remains untouched.

## Independent audit

Before staging closure, verify this diff against the approved parent spec, Core release-phase ordering, Activity generic boundary, TOS Access boundary, and shared-pity persistence. Confirm the implementation adds selection rather than a second Wish execution path and that no client can supply unvalidated banner authority.
