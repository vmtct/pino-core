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

The practice player is primarily a convenient at-home continuation of the physical learning system already used at PINO. It is not intended to become a general-purpose notation editor or a separate digital curriculum format.

## Physical-sheet mirror doctrine

PINO does not rely on sending polished physical sheet packs home with learners. The canonical printed learning sheet remains on-premise for class use.

The Piner practice viewer should therefore reproduce the same visual grammar as the physical hardcopy rather than redesigning the notation into a different app-native format.

The learner should recognize the same rows, notation, keyboard mapping, fingering language, spacing, and progression structure already used in class.

Doctrine:

> The app mirrors the familiar practice sheet; it does not reinvent the sheet.

This reduces relearning cost for learner and Parent and allows the existing Canva-based authoring workflow to remain productive while the platform matures.

## One Practice Resource contract

Starter Sheet, Journey Sheet, and Specialty Sheet are resource families, not separate technical schemas.

A Practice Resource should support semantics equivalent to:

- stable resource identity and version;
- Path / track / piece / song context where relevant;
- resource family: `STARTER`, `JOURNEY`, or `SPECIALTY`;
- learner-facing title and progress/context label;
- notation / score sheet image asset;
- paired keyboard / hand-position worksheet image asset;
- optional reference audio;
- unlock/access policy reference;
- publish state and presentation metadata;
- whether practice recording submission is supported.

Exact schema and API names remain implementation work.

## Standard paired-image grammar

For the approved Piano practice format, the primary authoring contract is a pair of images:

1. `sheetImage` — the complete notation sheet;
2. `worksheetImage` — the complete keyboard / fingering mapping sheet.

Current production grammar is fixed as follows:

- both images use the same `176:250` aspect ratio;
- both images contain the same number of vertically aligned learning rows;
- the current standard contains 8 equal rows;
- each notation row maps directly to the corresponding worksheet row;
- the worksheet uses a common layout grammar across this resource family.

Founder/TOS should not require manual row-coordinate mapping for this standard format. Matching is structural because the authoring templates already guarantee row alignment.

The system may preserve optional future metadata for alternate layouts, but implementation must not force additional segmentation work into the current Founder workflow without a new approved need.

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

If the device is portrait, Piner should prompt the user to rotate the phone before exposing the full practice workspace.

Exact browser/orientation-lock implementation remains technical work; the product behavior is that the main score workspace is landscape-oriented.

### Paired viewport

When the worksheet is visible, the landscape workspace is divided into two horizontal halves:

- one half renders the notation sheet;
- one half renders the keyboard / fingering worksheet.

The two assets must share one vertical scroll viewport so the matching rows remain synchronized automatically while the learner scrolls.

The approved standard does not require two independent scroll states or JS row-matching logic. The paired assets are authored to the same dimensions and row grammar, so one shared scroll surface is the preferred implementation.

### Worksheet visibility

The learner may hide or show the worksheet.

When hidden:

- the notation sheet expands to use the practice viewport;
- audio and recording tools remain available;
- hiding the worksheet does not change progress or access state.

This supports both guided learning and a lower-support practice mode without creating separate resource objects.

## Left-hand Premium gating

For the current standardized worksheet grammar, the left-hand guidance occupies the left 50% of the worksheet image.

This geometry is Founder-approved as a fixed convention for this resource family.

When left-hand guidance is not included in the learner's current entitlement:

- the worksheet remains visible;
- the left 50% of the worksheet is hard-blurred / masked;
- the right-hand portion remains readable;
- a moderate contextual CTA may explain that full two-hand guidance is available with Premium.

The approved initial implementation should use the fixed `left 50%` rule rather than adding per-resource crop/region configuration.

Because the worksheet authoring grammar is standardized, Founder should not be asked to manually draw lock regions for each resource.

If a future worksheet family breaks this common grammar, that requires a separate configuration decision rather than silently weakening this invariant.

## Practice tools

The common player should provide at least these learner tools when the corresponding asset/function is available:

1. **Hiện / ẩn worksheet** — switch between paired guided view and notation-only view.
2. **Nghe đoạn nhạc** — play reference audio for the relevant practice material.
3. **Ghi âm luyện tập** — record the learner's practice and allow explicit submission.

The keyboard worksheet itself carries the fingering / hand-position visual. A separate digital fingering renderer is not required for the approved standard paired-image format.

Exact waveform, audio segmentation UI, microphone UX, zoom behavior, and offline behavior remain presentation/implementation decisions.

## Practice submission semantics

Submitting a home-practice recording must not automatically advance Journey progress or award an Achievement.

A submitted recording is a learner-generated practice submission / Evidence candidate linked to the Student and the Practice Resource context.

It may later be surfaced to staff workflows in Team OS, but review/assessment/approval rules must remain separate from the act of submission.

Exact canonical entity names and staff-review workflow are deferred until the corresponding operational feature is specified.

## Founder content management

Sheet image, worksheet image, and reference audio are managed through the Founder surface in `pino-team-os`.

For the current standardized paired-image format, the minimum Founder authoring flow should be equivalent to:

- select/create the Practice Resource;
- upload the complete sheet PNG;
- upload the complete worksheet PNG;
- attach reference audio when available;
- choose Starter / Journey / Specialty family;
- configure curriculum/progress mapping and access/unlock metadata;
- publish.

Founder should not have to crop eight rows, map row coordinates, or upload right-hand and left-hand images separately under the current common worksheet grammar.

The intended ownership boundary is:

- **Founder / TOS** = authoring and content-management surface;
- **Core** = canonical resource identity, version, relationship metadata, access/unlock truth, and audit semantics;
- **R2 or canonical media storage** = underlying sheet/worksheet/audio files where applicable;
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

Little Piner Piano should use the same Practice Support and paired-image practice-player contract.

A familiar song such as `ABC Song` can expose:

- Starter Sheet image;
- paired keyboard / fingering worksheet image;
- reference audio;
- record-and-submit practice.

The resource remains LPP-native and self-paced even though the UI/player is shared with PianoHouse.

## Current prototype assets

The V5 local prototype uses the current standardized draft pair directly from PINO media storage:

- Sheet: `Piano Sheet - 176.250 (1).png`
- Worksheet: `Piano Sheet - 176.250.png`

These prototype assets validate the paired 176:250 / 8-row grammar and fixed left-half Premium lock behavior. Their draft filenames are not canonical resource IDs.

## Acceptance Criteria

- Starter, Journey, and Specialty sheets render through one shared Practice Support component/contract.
- Resource family is visible in the UI without creating separate resource systems.
- Founder can create the standard Piano resource from one complete sheet image plus one complete worksheet image, with audio optional.
- The standard image pair uses the shared 176:250 grammar and row-aligned layout.
- Opening an available resource leads to one common practice player.
- Portrait phone state prompts the learner to rotate to landscape for the practice workspace.
- Landscape paired mode places sheet and worksheet side by side in one synchronized vertical scroll viewport.
- The learner can hide/show the worksheet, with the sheet expanding when the worksheet is hidden.
- For entitlement states without left-hand guidance, the left 50% of the worksheet is blurred/masked while the right-hand portion remains visible.
- The left-hand Premium mask uses the fixed 50% rule and does not require Founder-defined per-resource crop regions.
- The player can expose reference audio and record/submit practice.
- Practice submission does not automatically level up the learner.
- LPP uses the same player without inheriting PianoHouse level semantics.
- PianoHouse can show Journey and Specialty resources together while preserving separate progression contexts.
- Sheet, worksheet, and audio assets are Founder-managed in TOS rather than authored in Piner.
- Piner consumes canonical access/unlock state rather than deciding resource eligibility locally.
- The app presentation remains recognizably consistent with the physical hardcopy used on-premise.

## Deferred

- exact zoom / pinch / pan behavior;
- exact audio segment editor/player;
- microphone codec/storage pipeline;
- exact practice-submission review workflow;
- offline practice support;
- Founder resource-management visual design;
- alternate worksheet grammars that do not follow the fixed left-50% convention;
- final canonical database/API names.

## Related

- `piner-member-space.md`
- `piner-journey-architecture.md`
- `piner-journey-surface-semantics.md`
- `piner-collection-access.md`
