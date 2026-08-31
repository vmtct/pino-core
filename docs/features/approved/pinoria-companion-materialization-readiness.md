---
title: Pinoria Companion Progression & Ritual Readiness
document_type: FEATURE_SPEC
feature_id: pinoria-companion-materialization-readiness
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved Companion progression decisions reconciled on 2026-08-30
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0036-pinoria-house-presence-and-staff-pin-authentication.md
code_modules: pinoria, participation, access-control, TOS Pinoria
---

# Pinoria Companion Materialization Readiness

## Intent

Make Companion materialization readiness canonical instead of inferred by TOS or fabricated for TV. Learning evidence grants learner-owned Fruit; staff explicitly feed a selected owned Companion; a non-consumable Water Sigil competency credential gates Lv2 readiness. The existing Companion Ritual remains the only command that advances materialization level and creates the evolution presentation.

## Behavior

- Fruit is a learner-owned stackable Pinoria resource.
- A Fruit grant is an explicit immutable event backed by an ACTIVE canonical ClassroomDiary for the same learner.
- Feeding is explicit, consumes exactly one Fruit, targets one selected ACTIVE Companion instance, and records stage-scoped feed lineage.
- Water Sigil is a learner-level, non-consumable competency credential awarded explicitly from an ACTIVE canonical ClassroomDiary assessment.
- Lv1 becomes `READY_FOR_RITUAL` after exactly 2 qualifying feeds in Lv1.
- Lv2 becomes `READY_FOR_RITUAL` after 5 new qualifying Lv2 feeds and Water Sigil; feed progress never carries across materialization stages.
- Lv3 readiness remains undefined and must fail closed.

## Domain Rules

1. Core Pinoria owns Fruit wallet/ledger, Fruit grant lineage, Companion feed lineage, competency credentials, and readiness transition semantics.
2. Participation remains owner of ClassroomDiary/StudentVisit; Pinoria consumes bounded validated references rather than taking over learning evidence or presence.
3. One learner may own multiple Companions, but at most one instance per species; feeding never defaults to the active/presented Companion and always names the target Companion ID.
4. `FRUIT_GRANTED`, `COMPANION_FRUIT_FED`, and `COMPANION_MATERIALIZATION_ADVANCED` are distinct domain events/effects.
5. Feed count belongs to `(companion, materializationLevel)` and resets only when the existing Ritual transaction advances the level.
6. Water Sigil belongs to the learner, is not consumed by Ritual, and may satisfy any owned Companion whose current approved readiness rule requires it.
7. Reaching a threshold changes readiness only; it never advances the Companion level or creates TV presentation state.
8. A source ClassroomDiary must be ACTIVE, belong to the same learner, and be backed by PRESENT participation when the grant/award commits.
9. Later correction/void of source learning evidence does not destructively rewrite granted Fruit, consumed Fruit, Water Sigil history, or completed materialization. Future correction uses an explicit compensating flow if one is approved.
10. Lv3→Lv4 remains undefined and cannot be made READY by feed or credential commands.

## UX Implications

- TOS Pinoria shows Fruit balance and readiness progress for the selected Companion.
- Staff may feed a selected Companion only when the learner has an OPEN Visit at the same Center and at least one Fruit.
- Learning evidence surfaces may expose bounded `Trao Quả` / `Trao Thủy Ấn` commands only against an eligible ACTIVE ClassroomDiary; visibility never substitutes for authorization.
- Once readiness is reached, the existing Companion Ritual activity becomes eligible. Feed/credential actions themselves do not enqueue TV scenes.
- BO does not configure readiness thresholds in v1; 2 feeds and 5 feeds + Water Sigil are canonical invariants.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Pinoria owns canonical Fruit resource entries, `FruitGrantEvent`, `CompanionFeedEvent`, `CompetencyCredential`, and Companion progression readiness state.
- Existing UUIDv7 StudentProfile, Companion, ClassroomDiary, StudentVisit, StaffMember, and Center IDs remain owned by their existing modules.
- ClassroomDiary is provenance, not copied learning truth. Cross-domain validation uses an application-level bounded projection/query contract.

### F2. Access Control, Actor Context, and Trust Zone

- All contracts are private PINO Team/Core contracts; no public or member mutation is introduced.
- Fruit grant requires `pinoria.reward.grant @ CENTER` plus valid source-session evidence context.
- Water Sigil award requires `pinoria.competency.award @ CENTER` plus valid source-session evidence context.
- Companion feeding requires `pinoria.companion.feed @ CENTER` and an OPEN Visit for that learner at the target Center.
- Existing Ritual continues to require `pinoria.companion.ritual @ CENTER`.
- Server derives actor User/Staff identity from canonical TOS authentication; caller-supplied actor IDs are never authority.
- Wrong Center, wrong learner/source Diary, inactive/void Diary, inactive Companion, missing permission, or direct hidden endpoint calls deny server-side.

### F3. Lifecycle and Time

- Fruit wallet is current balance; Fruit ledger/grant/feed records are append-only history with canonical UTC occurrence timestamps.
- Water Sigil lifecycle is `AWARDED` and persistent in v1; duplicate award converges to the existing learner credential.
- Companion progression remains `GROWING -> READY_FOR_RITUAL -> GROWING` where the last transition occurs only in the existing Ritual command.
- Threshold readiness is evaluated inside the grant/feed/credential write transaction using current materialization level and current credential state.

### F4. Mutation Safety, Idempotency, and Concurrency

- Grant, feed, and credential award are replay-safe commands using existing command receipts and request fingerprints.
- Fruit grant atomically writes wallet delta + immutable ledger + grant lineage + audit + receipt.
- Feed atomically validates wallet/version/target stage, consumes one Fruit, writes ledger + feed event, increments stage count, derives readiness, writes audit + receipt.
- Credential award atomically validates evidence, writes the unique learner credential, derives Lv2 readiness when five feeds already exist, and writes audit + receipt.
- D1 constraints/triggers enforce no negative Fruit, unique evidence-backed grant, unique Water Sigil per learner, sequential stage feed numbering, and readiness prerequisites.
- Concurrent feeds cannot overspend Fruit or skip feed numbers; stale wallet/progression versions conflict or replay.

### F5. Audit and Change Provenance

Required audit events:
- `PINORIA_FRUIT_GRANTED`
- `PINORIA_COMPANION_FRUIT_FED`
- `PINORIA_WATER_SIGIL_AWARDED`

Audit records canonical actor, learner/Companion target, source Diary when applicable, stage/readiness before-after metadata, and UTC occurrence time. State, immutable domain history, receipt, and audit commit in the same correctness boundary.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- Fruit is learner-owned; feed consumes one Fruit and always targets an explicit Companion.
- Lv1→Lv2 readiness = two stage feeds.
- Lv2→Lv3 readiness = five new stage feeds + non-consumable Water Sigil.
- No feed carry-over; Lv3→Lv4 undefined; TV never decides readiness.

#### `POLICY`

- None in v1. Thresholds are intentionally not editable in Policy Center or BO.

#### `OPERATIONAL_DECISION`

- Whether an eligible ACTIVE ClassroomDiary merits Fruit or Water Sigil, and which owned Companion receives a feed.

#### `DEPLOYMENT_CONFIG`

- Worker/D1 bindings, staging bypass flags, environment names, and release promotion state.

### F7. Errors, Observability, and Operational Failure

Stable failures cover source evidence unavailable/mismatch, duplicate grant, insufficient Fruit, Companion unavailable, OPEN Visit required, stage mismatch, next rule undefined, credential already awarded/replay, stale/concurrent state, and authorization denial. Logs carry request IDs and canonical IDs needed for investigation while avoiding learning-note text or other unnecessary child data.

## Acceptance Criteria

- One ACTIVE ClassroomDiary can explicitly grant Fruit to its learner exactly once under the same grant semantic; exact replay returns the original result.
- Feeding one selected owned Companion consumes exactly one Fruit and increments only that Companion's current-stage feed count.
- Lv1 transitions to `READY_FOR_RITUAL` on feed 2, not before; Ritual then advances to Lv2 and resets stage feed count.
- Lv2 remains `GROWING` at five feeds without Water Sigil; awarding Water Sigil then makes it READY. If Sigil already exists, feed 5 makes it READY atomically.
- Water Sigil is not consumed by Ritual and cannot be duplicated for the same learner.
- Lv3 feed/readiness attempts fail closed because the next rule is undefined.
- Exact replay, changed-payload idempotency reuse, concurrent feed, insufficient Fruit, wrong learner/source Diary, inactive evidence, wrong Center, and missing permission are covered by tests.
- TOS reflects canonical Fruit/readiness state; TV receives only the existing Ritual presentation after Core has advanced state.

## Non-goals

No automatic reward from attendance alone, no generic reward rules engine, no Fruit shop/transfer, no Companion auto-selection, no Water Sigil consumption, no credential revocation UI, no Lv3→Lv4 rule, no new TV feed animation, no learner/parent self-service, and no production deployment in this implementation handoff.

## Technical Readiness

Status: **IMPLEMENTED — LOCAL_INTEGRATED**. Migration 0057, the canonical readiness service, Access permissions, TOS contracts, concurrency guards, Ritual integration, and regression coverage are present locally. Provenance remains bounded to ACTIVE ClassroomDiary in v1; staging promotion still requires exact merged Core SHA, green main CI, governed migration, and probes.

## Related

- `docs/features/approved/pinoria-house-rollout.md`
- `docs/features/approved/pinoria-house-rollout-runtime-handoff-v1.md`
- `docs/features/approved/participation-attendance-visit-diary.md`
- `docs/features/approved/tos-access-control.md`
- `docs/platform-foundations.md`

## Registry update requirement

Registry is now APPROVED / foundations COMPLETE / IMPLEMENTED / LOCAL_INTEGRATED with its subordinate runtime handoff. Generate `docs/features/INDEX.md` through the repository script after any status change.
