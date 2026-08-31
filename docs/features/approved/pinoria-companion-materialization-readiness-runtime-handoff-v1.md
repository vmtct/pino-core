---
title: Pinoria Companion Materialization Readiness Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: pinoria-companion-materialization-readiness
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Companion Materialization Readiness spec
parent_spec: docs/features/approved/pinoria-companion-materialization-readiness.md
---

# Pinoria Companion Materialization Readiness Runtime Handoff v1

## Purpose

Implement the smallest canonical bridge from learning evidence to Fruit/Water Sigil, from Fruit to selected Companion feed progress, and from progress to the readiness state already consumed by `PinoriaCompanionRitualService`.

## Scope

- Add FRUIT to the existing Pinoria resource wallet/ledger model.
- Add immutable evidence-backed Fruit grant history, selected-Companion feed history, and learner Water Sigil credential.
- Add `PinoriaCompanionReadinessService` commands for Fruit grant, Water Sigil award, feed, and bounded readiness read.
- Derive readiness transactionally under the approved Lv1/Lv2 rules.
- Add private TOS routes and permission-registry entries; extend TOS Pinoria UI in the existing PINORIA app family.
- Preserve the existing Ritual handler/TV presentation contract unchanged except for consuming newly reachable readiness.

## Non-goals

Do not add automatic reward from Attendance, Piano-only reward semantics, configurable thresholds, generic achievement/reward engines, Companion gacha, new TV feed scenes, credential revocation, Lv3→Lv4 behavior, public/member endpoints, or production deployment.

## Dependencies and prerequisites

- `pinoria-house-rollout` at `LOCAL_INTEGRATED` for Character/Visit/Pinoria shell contracts.
- `participation-attendance-visit-diary` at `LOCAL_INTEGRATED` for ACTIVE ClassroomDiary and learner/session provenance.
- `tos-access-control` at `DOMAIN_CONTRACT_AVAILABLE` for protected TOS permissions/scopes.
- Existing Companion hatch/ritual and Wish resource-ledger runtime on current main.

## Module and ownership boundary

Pinoria owns reward/readiness state and service semantics. Participation owns ClassroomDiary, Attendance and StudentVisit. Access Control owns authorization. Read source evidence through a narrow Pinoria-facing query/projection or bounded SQL inside an explicit orchestration boundary; do not mutate Participation tables or import its persistence adapter.

## Canonical model and contracts

- Resource type `FRUIT` in `pinoria_resource_wallets` and `pinoria_resource_ledger`.
- `pinoria_fruit_grant_events`: learner, ACTIVE ClassroomDiary provenance, amount, linked ledger entry, granted timestamp.
- `pinoria_competency_credentials`: learner, credential key `WATER_SIGIL`, ACTIVE ClassroomDiary provenance, assessing StaffMember, note, awarded timestamp.
- `pinoria_companion_feed_events`: learner, explicit Companion, Visit, materialization level, sequential stage feed number, linked -1 FRUIT ledger entry, fed timestamp.
- Service results expose Fruit balance plus Companion progression/readiness, never raw learning-note contents.

## Persistence and migration

Use migration `0057_pinoria_companion_readiness.sql` after current main 0056. Rebuild the resource wallet/ledger CHECK constraints portably to add FRUIT while preserving all existing rows/triggers. V1 provenance is ClassroomDiary only; remove the draft Piano-milestone source columns/kinds. Add immutable-history guards and D1 invariants for wallet non-negativity, unique Diary grant, unique learner Water Sigil, feed/ledger identity, sequential feed stage, and Water Sigil requirement for Lv2 READY.

## Access and trust boundary

Register:
- `pinoria.reward.grant` — mutation, TOS, CENTER scopes.
- `pinoria.competency.award` — mutation, TOS, CENTER scopes.
- `pinoria.companion.feed` — mutation, TOS, CENTER scopes.

Grant/award also validate canonical source Session/Diary context for the same learner; feed validates selected Companion ownership and OPEN Visit at target Center. Authentication, TOS entitlement and Core authorization remain separate. Direct calls with correct IDs but without effective permissions deny.

## Lifecycle and time

Use canonical UTC instants. Grant/feed/credential history is append-only. Water Sigil is persistent once awarded in v1. Progression state changes to READY inside feed/award only when current stage requirements are exactly satisfied; materialization level changes only in the existing Ritual transaction.

## Mutation safety, idempotency, and concurrency

All three commands use `command_receipts` with SHA-256 idempotency key/fingerprint. Exact replay returns original result; changed payload with the same key conflicts. Wallet and progression versions participate in protected writes. A feed transaction must commit wallet decrement, ledger, feed history, progression/readiness, audit and receipt atomically; a failed statement leaves all unchanged.

## Audit and provenance

Emit `PINORIA_FRUIT_GRANTED`, `PINORIA_COMPANION_FRUIT_FED`, and `PINORIA_WATER_SIGIL_AWARDED`. Include canonical source/target IDs and readiness before/after, not freeform Diary text. Audit commits atomically with the protected mutation.

## Policy and configuration implications

All readiness thresholds and non-consumption semantics are `INVARIANT`; no Policy Center runtime is added. Grant/award/feed selections are `OPERATIONAL_DECISION`. Bindings/staging bypass are `DEPLOYMENT_CONFIG`.

## Team Surface Decision

```yaml
surface: TOS
primary_device: MOBILE
tos:
  app_family: PINORIA
  entry_context: authenticated staff with a selected learner / learning evidence context
  footer_items: [Home, Pinoria]
  theme: pinoria
  primary_action: grant earned Fruit, feed a selected Companion, or award Water Sigil
  capture_requirements: active ClassroomDiary reference for grant/credential; explicit Companion target for feed
bo:
  sidebar_group: NONE
  subnavigation: NONE
  primary_layout: NONE
shared:
  permission_context: Core TOS entitlement + CENTER-scoped Pinoria permission + canonical evidence/Visit context
  cross_domain_links: Center, StudentProfile, ClassroomDiary, StudentVisit, Companion
founder_layout_review: APPROVED
```

No new global TOS family or BO workspace is introduced.

## Errors and observability

Add stable Pinoria readiness errors for evidence mismatch/unavailable, duplicate grant semantic, insufficient Fruit, Companion unavailable, OPEN Visit required, stage conflict, undefined next rule, and stale/concurrent mutation. Preserve request IDs and redact learning-note content.

## Required tests

- Fresh and representative-upgrade migration through 0057; remote D1 portability.
- Fruit grant same learner/ACTIVE Diary success, exact replay, changed replay conflict, wrong learner/inactive Diary denial, and no duplicate grant.
- Water Sigil award success/replay/unique credential and evidence mismatch denial.
- Feed consumes exactly one Fruit, explicit target isolation across multiple Companions, no negative balance, OPEN Visit/Center enforcement, and concurrent feed safety.
- Lv1 feed 1 stays GROWING; feed 2 becomes READY; Ritual advances to Lv2 and resets stage count.
- Lv2 five feeds without Sigil stays GROWING; award-after-five becomes READY; Sigil-before-five makes feed 5 READY; Ritual does not consume Sigil.
- Lv3 readiness remains blocked.
- TOS authorization deny cases and UI contract tests; TV receives no feed/grant scene and Ritual replay remains presentation-only.

## Validation commands

`npm run types`, `npm run migrate:local`, focused Vitest, `npm run verify`, `git diff --check`. Team surface follow-up: typecheck, tests, lint and production build before staging.

## Rollout and rollback safety

0057 changes a CHECK-constrained resource table via controlled rebuild, so migration order and row preservation must be independently audited. No branch-only migration may touch shared staging. Staging promotion requires exact merged Core SHA + green main CI + governed staging migration/probes. Production is not authorized.

## Implementation stop conditions

Stop if ACTIVE ClassroomDiary cannot validate learner provenance without violating module boundaries; if D1 cannot make wallet/feed/progression atomic; if new permissions are absent or have ambiguous surface/scope; if implementation needs automatic attendance reward, credential revocation, or Lv3 rules; or if any step requires production mutation.

## Definition of Done

Core spec/registry/handoff align; 0057 + service + permissions + TOS contracts have green full verify; exact replay/concurrency/readiness rules pass; independent spec↔code↔migration↔tests audit has no unresolved P0/P1; production remains untouched.

## Independent audit

A fresh reviewer must compare this approved spec and handoff against migration 0057, readiness service, permission registry, TOS transport/UI, Ritual integration, tests, and rollout exclusions before staging readiness.
