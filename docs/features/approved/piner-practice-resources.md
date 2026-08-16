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

The learner should experience one consistent practice player while resource family, curriculum context, page access, unlock rules, and presentation metadata distinguish Starter, Journey, and Specialty content.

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
- one or more ordered practice pages;
- unlock/access policy reference at resource/page level where needed;
- publish state and presentation metadata;
- whether practice recording submission is supported.

Exact schema and API names remain implementation work.

## Practice pages

A Practice Resource may contain multiple ordered pages belonging to the same song/piece.

Each page supports:

- required notation / score sheet image;
- optional paired keyboard / hand-position worksheet image;
- optional reference audio;
- page order/index;
- page-level access/unlock state where required.

A page may intentionally have no worksheet. Piner must render that page as sheet-only rather than inventing a blank worksheet or forcing Founder to upload a placeholder.

The current product example uses four pages in one song, with page 4 demonstrating a sheet-only page.

## Standard image grammar

For the approved Piano practice format, each uploaded sheet or worksheet image uses the current standardized physical-sheet grammar:

- aspect ratio `176:250`;
- 8 equal horizontal learning rows;
- when a worksheet exists for a page, its row 1..8 maps directly to sheet row 1..8;
- the worksheet uses the same common layout grammar across this resource family.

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

### Page navigation

The player exposes the ordered pages belonging to the Practice Resource, for example `Trang 1`, `Trang 2`, `Trang 3`, `Trang 4`.

Page navigation should communicate whether a page is:

- accessible;
- locked by current access state; or
- sheet-only because no worksheet is authored for that page.

Changing page does not create a different Practice Resource or merge progress between unrelated resources.

### Phrase-first vertical viewer

The approved learner-facing layout prioritizes notation readability over showing two full pages side by side.

For the current 8-row image grammar, the viewer derives eight phrase rows from the complete source images without requiring Founder to upload eight separate crops.

For each row:

1. the notation row is shown full available width;
2. when the page has a worksheet and worksheet visibility is enabled, the matching worksheet row appears directly underneath;
3. the next notation row follows below.

The page uses one vertical scroll surface.

This keeps the score large and readable while preserving immediate row-to-row correspondence with the physical keyboard worksheet.

The crop/viewport behavior is presentation logic over complete page assets; the source of truth remains the full Founder-managed images.

### Worksheet visibility

The learner may hide or show the worksheet when one exists for the active page.

When hidden:

- only notation rows remain;
- notation keeps the full practice width;
- audio and recording tools remain available;
- hiding the worksheet does not change progress or access state.

If the active page has no worksheet, the UI should communicate `sheet only` and should not present a misleading worksheet toggle as if content were missing.

## Left-hand Premium gating

For the current standardized worksheet grammar, the left-hand guidance occupies the left 50% of the worksheet image.

This geometry is Founder-approved as a fixed convention for this resource family.

When left-hand guidance is not included in the learner's current entitlement:

- the worksheet row remains visible;
- the left-hand section remains visually connected to the worksheet rather than disappearing entirely;
- a Premium discovery modal sits over most of the left-hand section and uses a translucent backdrop blur so the gated material remains contextual but not directly usable;
- the current presentation baseline is approximately `90%` width and `80%` height of the left-hand half with a `6px` backdrop blur;
- the right-hand portion remains readable;
- a clearly visible contextual CTA explains that full two-hand guidance is available with Premium.

The approved initial implementation should use the fixed `left 50%` rule rather than adding per-resource crop/region configuration.

Because the worksheet authoring grammar is standardized, Founder should not be asked to manually draw lock regions for each resource.

If a future worksheet family breaks this common grammar, that requires a separate configuration decision rather than silently weakening this invariant.

## Expired Trial page retention

For an expired Trial learner who has already practiced a song/resource:

- `Trang 1` remains viewable as retained practice history;
- pages from `Trang 2` onward are access-gated until Premium is resumed;
- locked pages should remain visible in page navigation so the continuation path is understandable;
- selecting a locked page shows an explicit access-ended state and a proportionate Premium continuation CTA rather than silently failing;
- resuming Premium restores normal page access according to canonical unlock/progress rules.

This retained first page is a practice-history/access rule, not a claim that the learner has earned later progress or curriculum completion.

This rule applies specifically to expired Trial behavior described here; it must not be generalized to every future subscription/access product without an explicit policy decision.

Doctrine remains compatible with:

> Access expires. Achievement does not.

## Practice tools

The common player should provide at least these learner tools when the corresponding asset/function is available:

1. **Hiện / ẩn worksheet** — switch between guided worksheet support and notation-only view.
2. **Nghe đoạn nhạc** — play reference audio for the relevant practice material.
3. **Ghi âm luyện tập** — record the learner's practice and allow explicit submission.

The keyboard worksheet itself carries the fingering / hand-position visual. A separate digital fingering renderer is not required for the approved standard image format.

Exact waveform, audio segmentation UI, microphone UX, zoom behavior, and offline behavior remain presentation/implementation decisions.

## Practice submission semantics

Submitting a home-practice recording must not automatically advance Journey progress or award an Achievement.

A submitted recording is a learner-generated practice submission / Evidence candidate linked to the Student, Practice Resource, and page/context used for the practice attempt.

### Learner continuity after submit

The act of submission should not disappear once the practice viewer closes.

Piner may surface a lightweight continuity state on Home and Journey showing that the learner recently practiced a specific resource/page.

The learner-facing lifecycle may distinguish at least:

- **Submitted** — the practice has been sent and is waiting for PINO/staff handling;
- **Acknowledged** — PINO has received/recognized the submission operationally.

These labels are learner-facing projection semantics, not final canonical entity/status names.

Acknowledgement is not Assessment, Achievement, curriculum completion, or level-up. It must not mutate canonical Journey progress merely because someone has received or seen the practice submission.

The continuity surface should preserve enough context to show the resource, page, and current Journey context without turning Home into an activity feed.

A practice submission must not automatically become a Collection item. If a recording later becomes curated evidence, an Artifact, an Achievement-linked recording, or another durable Collection outcome, that requires the separate approval/curation semantics of those domains.

It may later be surfaced to staff workflows in Team OS, but review/assessment/approval rules must remain separate from the act of submission.

Exact canonical entity names and staff-review workflow are deferred until the corresponding operational feature is specified.

## Founder content management

Sheet image, optional worksheet image, and reference audio are managed through the Founder surface in `pino-team-os`.

For the current standardized format, the Founder authoring flow should be equivalent to:

- select/create the Practice Resource;
- add/reorder pages;
- upload one complete sheet PNG for each page;
- optionally upload one complete worksheet PNG for that page;
- optionally attach reference audio;
- choose Starter / Journey / Specialty family;
- configure curriculum/progress mapping and access/unlock metadata;
- publish.

Founder should not have to crop eight rows, map row coordinates, or upload right-hand and left-hand images separately under the current common worksheet grammar.

The intended ownership boundary is:

- **Founder / TOS** = authoring and content-management surface;
- **Core** = canonical resource identity, version, page ordering/relationships, access/unlock truth, and audit semantics;
- **R2 or canonical media storage** = underlying sheet/worksheet/audio files where applicable;
- **Piner** = learner-facing projection and practice interaction.

Piner must not become a second content-management source of truth.

Founder management should eventually support at least draft/published state, asset replacement/versioning, page reorder, curriculum/resource mapping, and visibility/unlock metadata. Exact Founder UI is not fixed by this spec.

## PianoHouse behavior

PianoHouse Practice Support may contain resources from more than one family at the same time, for example:

- current main Journey Sheet;
- an active Specialty Sheet;
- a future Journey/Expansion resource shown locked.

This does not merge Journey and Specialty progress. It only gives them a common practice interaction layer.

## Little Piner Piano behavior

Little Piner Piano should use the same Practice Support and practice-player contract.

A familiar song such as `ABC Song` can expose one or more pages with:

- Starter Sheet image;
- optional paired keyboard / fingering worksheet image;
- optional reference audio;
- record-and-submit practice.

The resource remains LPP-native and self-paced even though the UI/player is shared with PianoHouse.

## Current prototype assets

The local prototype uses the current standardized draft pair directly from PINO media storage:

- Sheet: `Piano Sheet - 176.250 (1).png`
- Worksheet: `Piano Sheet - 176.250.png`

V8 uses the supplied sample images to validate multipage phrase-first practice plus the post-submit continuity loop. Pages 2-4 currently reuse the sample Sheet for prototype purposes, while Page 4 intentionally omits the worksheet to validate a sheet-only page. These draft filenames and repeated prototype assets are not canonical resource IDs/content.

## Acceptance Criteria

- Starter, Journey, and Specialty sheets render through one shared Practice Support component/contract.
- Resource family is visible in the UI without creating separate resource systems.
- A Practice Resource may contain multiple ordered pages.
- Each page requires a sheet image and may optionally include a worksheet and audio.
- Founder can add/reorder pages without manually cropping the standard eight rows.
- The standard image format uses the shared 176:250 / 8-row grammar.
- Opening an available resource leads to one common practice player.
- Portrait phone state prompts the learner to rotate to landscape for the practice workspace.
- The practice viewer renders notation full width per row, with the matching worksheet row directly underneath when available/enabled.
- The page scrolls vertically through the phrase pairs without requiring separate sheet/worksheet scroll states.
- A page with no worksheet renders cleanly as sheet-only.
- The learner can hide/show the worksheet when one exists.
- For entitlement states without left-hand guidance, the left-hand section remains contextual but is gated by the approved Premium discovery overlay while the right-hand portion remains readable.
- The left-hand Premium mask uses the fixed 50% rule and does not require Founder-defined per-resource crop regions.
- The Premium CTA on the left-hand mask is legible and materially discoverable without dominating the score.
- For expired Trial on a previously practiced resource, Page 1 remains viewable while Page 2+ is explicitly locked until Premium resumes.
- The player can expose reference audio and record/submit practice.
- A successful submission can surface a lightweight recent-practice continuity state on Home/Journey after the viewer closes.
- Submitted and acknowledged learner states do not automatically level up Journey or award Achievement.
- Practice submission does not automatically become a Collection item.
- LPP uses the same player without inheriting PianoHouse level semantics.
- PianoHouse can show Journey and Specialty resources together while preserving separate progression contexts.
- Sheet, worksheet, and audio assets are Founder-managed in TOS rather than authored in Piner.
- Piner consumes canonical access/unlock state rather than deciding resource eligibility locally.
- The app presentation remains recognizably consistent with the physical hardcopy used on-premise.

## Deferred

- exact zoom / pinch / pan behavior;
- exact audio segment editor/player;
- microphone codec/storage pipeline;
- exact canonical practice-submission entity/status names;
- exact Team OS practice-submission review workflow;
- rules for promoting a submitted recording into curated Evidence/Collection content;
- offline practice support;
- Founder resource-management visual design;
- alternate worksheet grammars that do not follow the fixed left-50% convention;
- final canonical database/API names.

## Related

- `piner-member-space.md`
- `piner-journey-architecture.md`
- `piner-journey-surface-semantics.md`
- `piner-collection-access.md`
