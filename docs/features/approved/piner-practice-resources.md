---
title: Piner Practice Resources
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs:
code_modules:
---

# Piner Practice Resources

## Intent

Define one shared Practice Resource model for Piano learning surfaces so Little Piner Piano Starter resources, PianoHouse Journey resources, and PianoHouse Specialty resources do not become separate content systems.

The learner should experience one consistent practice player while resource family, curriculum context, unlock rules, and presentation metadata distinguish Starter, Journey, and Specialty content.

## One Practice Resource contract

Starter Sheet, Journey Sheet, and Specialty Sheet are resource families, not separate technical schemas.

A Practice Resource should support semantics equivalent to:

- stable resource identity and version;
- Path / track / piece / song context where relevant;
- resource family: `STARTER`, `JOURNEY`, or `SPECIALTY`;
- learner-facing title and progress/context label;
- notation / score sheet asset;
- hand-position / fingering worksheet asset;
- one or more reference-audio segments;
- unlock/access policy reference;
- publish state and presentation metadata;
- whether practice recording submission is supported.

Exact schema and API names remain implementation work.

## Resource families

### Starter

Used by Little Piner Piano and similar familiar-song beginner material.

Starter resources may be self-paced and should not reuse PianoHouse L1-L10 semantics merely because they use the same player.

### Journey

Used by the main PianoHouse repertoire Journey.

Journey resources should resolve against the learner's current per-piece progress and only expose material currently unlocked by canonical Journey state.

### Specialty

Used by separately entitled specialty tracks such as Film Music or Classical specialty content.

Specialty resources use the same player and asset contract while retaining their own track/progress/entitlement context.

## Practice Support surface

Piner should present currently relevant Piano resources in one compact `Practice Support` section.

The UI should distinguish resource family visually but should not create three unrelated navigation systems.

A resource card should make enough context visible to understand:

- Starter / Journey / Specialty;
- song/piece/specialty title;
- current level/milestone or other progress context;
- whether the resource is available or locked.

Locked resources may remain visible when useful for orientation but must not expose gated content.

## Practice player

Opening an available Practice Resource launches a common practice player.

### Orientation

The notation-first player is designed for landscape phone orientation.

If the device is portrait, Piner should prompt the user to rotate the phone before exposing the full notation workspace.

Exact browser/orientation-lock implementation remains technical work; the product behavior is that the main score workspace is landscape-oriented.

### Primary workspace

The player should show the current sheet/notation as the primary canvas rather than burying it behind separate resource tabs.

The same workspace is used for Starter, Journey, and Specialty resources.

### Tools

The common player should provide at least these learner tools when the corresponding asset/function is available:

1. **Xếp ngón / hand position** — view fingering numbers or the associated hand-position/fingering worksheet.
2. **Nghe đoạn nhạc** — play the relevant reference-audio segment for the current phrase/section.
3. **Ghi âm luyện tập** — record the learner's practice and allow explicit submission.

Exact waveform, notation renderer, microphone UX, audio segmentation UI, and offline behavior are presentation/implementation decisions.

## Practice submission semantics

Submitting a home-practice recording must not automatically advance Journey progress or award an Achievement.

A submitted recording is a learner-generated practice submission / Evidence candidate linked to the Student and the Practice Resource context.

It may later be surfaced to staff workflows in Team OS, but review/assessment/approval rules must remain separate from the act of submission.

Exact canonical entity names and staff-review workflow are deferred until the corresponding operational feature is specified.

## Founder content management

Sheet music, hand-position/fingering worksheets, and reference audio are managed through the Founder surface in `pino-team-os`.

The intended ownership boundary is:

- **Founder / TOS** = authoring and content-management surface;
- **Core** = canonical resource identity, version, relationship metadata, access/unlock truth, and audit semantics;
- **R2 or canonical media storage** = underlying resource files/audio where applicable;
- **Piner** = learner-facing projection and practice interaction.

Piner must not become a second content-management source of truth.

Founder management should eventually support at least draft/published state, asset replacement/versioning, curriculum/resource mapping, and visibility/unlock metadata. Exact Founder UI is not fixed by this spec.

## PianoHouse behavior

PianoHouse Practice Support may contain resources from more than one family at the same time, for example:

- current main Journey Sheet;
- an active Specialty Sheet;
- a future Journey/Expansion resource shown locked.

This does not merge Journey and Specialty progress. It only gives them a common practice interaction layer.

## Little Piner Piano behavior

Little Piner Piano should use the same Practice Support and practice-player contract.

A familiar song such as `ABC Song` can expose:

- Starter Sheet;
- hand-position/fingering worksheet;
- phrase/reference audio;
- record-and-submit practice.

The resource remains LPP-native and self-paced even though the UI/player is shared with PianoHouse.

## Acceptance Criteria

- Starter, Journey, and Specialty sheets render through one shared Practice Support component/contract.
- Resource family is visible in the UI without creating separate resource systems.
- Opening an available resource leads to one common notation-first practice player.
- Portrait phone state prompts the learner to rotate to landscape for the score workspace.
- The player can expose fingering/hand-position help, reference audio, and record/submit practice.
- Practice submission does not automatically level up the learner.
- LPP uses the same player without inheriting PianoHouse level semantics.
- PianoHouse can show Journey and Specialty resources together while preserving separate progression contexts.
- Sheet, fingering/hand-position worksheet, and audio assets are Founder-managed in TOS rather than authored in Piner.
- Piner consumes canonical access/unlock state rather than deciding resource eligibility locally.

## Deferred

- exact notation rendering library;
- exact audio segment editor/player;
- microphone codec/storage pipeline;
- exact practice-submission review workflow;
- offline practice support;
- Founder resource-management visual design;
- final canonical database/API names.

## Related

- `piner-member-space.md`
- `piner-journey-architecture.md`
- `piner-journey-surface-semantics.md`
- `piner-collection-access.md`
