---
title: Piner Journey Architecture
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs:
code_modules:
---

# Piner Journey Architecture

## Intent

Piner Journey makes long-term learner development visible across four rolling-enrollment Paths without forcing them into one generic LMS progression model.

The core doctrine is:

> One canonical learner state, many projections.

The same canonical facts may feed:

- Daily Operations in TOS,
- physical boards inside PINO,
- Piner Home and Journey,
- Collection/Portfolio,
- future Pinoria presentation.

These are projections of shared canonical state, not separate progress systems.

## Four clocks must remain separate

PINO uses several different clocks that must not be collapsed into one `cycle` field.

### Enrollment Cycle

A learner-relative commercial/access window.

Current baseline is 12 weeks for the four Paths.

Enrollment Cycle controls access, renewal/reporting cadence, and some learner-relative checkpoints. It must not automatically reset curriculum progress.

### Learning Block

A curriculum/content rhythm that may be shorter than an Enrollment Cycle and may be class-relative rather than learner-relative.

Examples:

- ArtChitect Specialty: 4 weeks.
- PianoHouse Journey repertoire block: 6 weeks.
- PianoHouse Specialty piece: 8 sessions, approximately 4 weeks.
- Little Piner Piano song: self-paced with no fixed completion duration.

### Attended-Session Counter

A learner-relative count of qualifying attended sessions.

This is especially important for Little Piner Art, where physical stickers and Little Checkpoints are earned by attendance rather than calendar weeks.

### Term / Kỳ

A PINO-wide calendar/reporting/showcase period independent from an individual 12-week Enrollment Cycle.

For example, Piano curated performance video is produced once per Term even though operational level evidence may be captured more frequently.

## Canonical separation of learning concepts

The platform must distinguish:

- `Syllabus` — intended lesson/content context.
- `Session` — dated physical occurrence.
- `StudentSessionContext` — learner-specific active curriculum context inside that Session.
- `Attendance` — whether the Student participated.
- `Evidence` — observable proof captured during operations.
- `Assessment` — professional interpretation of learner development or work.
- `Achievement` — recognized curriculum milestone/progress state.
- `Artifact` — durable learner-owned creation/collectible/outcome.
- `Journey Progress` — durable curriculum position/topology.

Attendance may trigger some progress rules, but attendance is not universal mastery.

## Fixed architecture versus Founder configuration

The architecture must clearly separate invariants from curriculum/policy configuration.

### Fixed / canonical invariants

The following are architectural rules and must not be changed by ordinary Founder configuration:

- the four Paths have independent learner state;
- rolling enrollment does not reset Journey history at renewal boundaries;
- Enrollment Cycle, Learning Block, Attended-Session Counter, and Term are distinct clocks;
- Journey Progress, Evidence, Assessment, Achievement, Artifact, and EVI are distinct concepts;
- Piner and physical boards are projections of canonical Core state rather than independent progress stores;
- historical achievements, assessment snapshots, and artifact ownership remain interpretable against the definition/version under which they were created;
- one Student may own multiple Path Journeys and multiple tracks inside a Path;
- Free/Open Studio exploration does not automatically create Premium Journey advancement;
- access may expire while achieved history remains durable;
- Digital Art is a modality/capability where configured, not a duplicate Path;
- PianoHouse Journey level is per repertoire piece rather than one global Student PianoHouse level;
- Little Piner Piano level definitions are domain-distinct from PianoHouse per-piece levels.

### Founder-configurable definitions and policy

Founder tooling may version and configure curriculum/policy including:

- Journey definitions and topology;
- Learning Block definitions and durations;
- worksheet definitions;
- skill taxonomies and worksheet-to-skill mappings;
- specialty nodes/branches;
- prerequisites;
- supported modalities;
- level definitions and checkpoint criteria;
- lock/unlock behavior;
- milestone-to-Artifact rules;
- EVI Path profile definitions, pillars, labels, descriptions, scale, and rubric;
- evidence requirements;
- board/Piner presentation metadata;
- policy thresholds and cadence where explicitly modeled as configurable policy;
- commercial specialty pricing/bundle policy outside learning-state invariants.

Current numeric/content values such as 12-session Little Piner cycle, 4-session Little Checkpoints, 12 ArtChitect worksheets, 16 current foundation skills, 4-week ArtChitect specialty blocks, 6-week PianoHouse repertoire blocks, 8-piece rotation, PianoHouse 10 levels, and Piano Specialty 4 levels are approved current baseline definitions. They should be represented as versioned definitions/policy rather than frontend hard-codes so future Founder changes create future behavior without rewriting historical learner state.

## Daily Operations is the progress-production engine

Progress should be produced by normal per-session operations rather than manually maintained inside Piner.

Before or during a Session, the system should be able to resolve a `StudentSessionContext` equivalent to:

- Student,
- Session,
- Path,
- active Enrollment Cycle,
- current Journey track,
- current module/piece/specialty,
- current level/node where applicable,
- applicable Syllabus/version,
- expected or optional Evidence,
- possible checkpoint/milestone.

This matters because rolling enrollment means two Students in the same Running Class may be at different learner states.

Operational intent:

`Session + Student -> StudentSessionContext -> Evidence / Assessment / Achievement / Artifact -> Core -> Piner + physical projections`

Staff should not need to separately update Piner and physical boards.

## Versioning and historical stability

All configurable curriculum and assessment definitions must be versioned/effective-dated.

Founder changes affect future interpretation and future snapshots unless an explicit migration is approved. They must not silently rewrite historical learner state.

Rules:

- historical Achievement remains tied to the definition/version under which it was earned;
- historical Assessment snapshots preserve the labels and meanings presented at capture time;
- Artifact ownership is durable even if the curriculum definition later changes;
- presentation-only redesigns must not create/remove achievements;
- migrations between Journey Definition versions must be explicit when needed.

## EVI assessment framework family

EVI is the shared developmental-assessment framework family across all learning Paths.

Its purpose is different from curriculum level/mark state:

- curriculum progress answers: `What has the learner completed or unlocked?`
- EVI answers: `How are the learner's underlying capabilities developing over time?`

Therefore EVI must never be derived simply from a Journey level.

### Path-adjusted pillar presentation

The EVI family may present different pillar labels, descriptions, and interpretation appropriate to each Path while retaining one common framework architecture.

Conceptually:

`EVI Framework Family -> Path-specific EVI Profile Definition -> Immutable EVI Snapshot`

Examples may include:

- Little Piner Art: a Little-Piner-adapted EVI profile, currently referred to as EVIP, with pillars such as confidence, focus, fine motor, creativity, interaction.
- ArtChitect: EVI pillar labels/interpretation adjusted to visual-art development.
- PianoHouse: EVI pillar labels/interpretation adjusted to musical development.
- Little Piner Piano: EVI pillar labels/interpretation adjusted to early-years music.

Exact pillar sets remain Founder-configurable.

### Immutable snapshot semantics

Once an EVI/EVIP assessment is closed, it is an immutable point-in-time snapshot.

A snapshot should preserve semantics equivalent to:

- framework/profile definition version,
- pillar stable key/ID,
- `labelAtCapture`,
- `definitionAtCapture` or definition-version reference,
- score/rating,
- captured/observed time,
- assessor/approval provenance where required.

If Founder later changes a pillar label or definition, historical snapshots must continue to render the captured meaning rather than the latest label.

## Path 1 — Little Piner Art

Little Piner Art progression is participation/discovery-led, not mastery-exam-led.

### Personal attended-session journey

Each Little Piner has a personal 12-attended-session Journey within/around their Enrollment Cycle.

A qualifying attended session produces:

- one weekly PINA sticker for that learner,
- a Journey participation marker,
- normal session Evidence according to evidence policy.

Work completion is optional and must not be required to earn the attendance-based weekly marker.

### Little Checkpoints

Every 4 qualifying attended sessions earns one Little Checkpoint.

Current physical reward:

- one flower pin/badge.

Approved baseline cadence:

- attended session 4 -> Little Checkpoint 1,
- attended session 8 -> Little Checkpoint 2,
- attended session 12 -> Little Checkpoint 3.

These are based on attended sessions, not calendar weeks.

### EVIP / EVI snapshot

At the completion of the 12-attended-session personal cycle, PINO closes an EVI profile snapshot for the learner using the Little-Piner-adapted profile (EVIP presentation).

The EVI snapshot is developmental assessment and is independent from whether a specific artwork was completed.

### Artworks

Little Piner Art does not require a large capstone project for Journey advancement.

However, selected works may be exhibitable and become durable Collection Artifacts.

Artifact creation does not need to be the trigger for attendance-based Journey progress.

### Piner projection

Piner should render a personal 12-slot discovery/participation journey, Little Checkpoints, selected moments/evidence, exhibitable works, and EVI snapshot history without implying academic mastery.

## Path 2 — ArtChitect

ArtChitect has multiple progress systems running in parallel.

### A. Foundation Journey

The first learning block uses a configured set of 12 worksheet-based learning sessions covering a configured taxonomy of foundational visual-art skills.

Current baseline indicates 16 foundational skills.

Important rule:

- worksheets and skills are not the same entity;
- one worksheet may cover multiple foundational skills;
- Founder may configure worksheet definitions, skill taxonomy, and coverage mappings.

Foundation progression should therefore record both learning-session/worksheet exposure and underlying skill coverage where defined.

### B. Specialization Roadmap

ArtChitect Specialty runs in guaranteed 4-week learning blocks with an exhibitable project outcome.

The Roadmap is a prerequisite graph/DAG, not one global Student level integer.

Current four-depth structure follows the Founder-provided roadmap:

- Level 1 — Explore / foundational specialization entry through Illustration or Character branches.
- Level 2 — Deepen / advanced branch work and World synthesis where prerequisites are met.
- Level 3 — Apply / real-world application outcomes.
- Level 4 — Master Studio / signature capstone work.

A Student may have different depth across different branches simultaneously.

### Roadmap Mark

A Specialty completion earns a Roadmap Mark only when the configured completion/assessment requirement is satisfied.

Conceptual flow:

`Specialty block -> exhibitable outcome -> full assessment -> accepted completion -> Roadmap Mark`

The Mark is a durable Achievement tied to the Specialty definition/version and should reference its Assessment and Artifact where applicable.

### World prerequisite

Current approved prerequisite intent from Founder discussion:

A qualifying World Level-2 entry requires at least one qualifying Level-1 Mark in both:

- Illustration, and
- Character.

The prerequisite must be definition-driven in Founder configuration rather than permanently hard-coded to visual labels in Piner.

### Digital Art

Digital Art is a supported medium/modality, not a separate canonical Path.

It may be available for Students with suitable tablets and for configured Specialty nodes.

Current scope includes:

- Character branch,
- Illustration Watercolor subset,
- Illustration Acrylic subset.

Founder configuration should determine which specialty definitions support Traditional, Digital, or both modalities.

### EVI

ArtChitect uses a Path-adjusted EVI profile for longitudinal underlying-skill development.

Roadmap Marks and Foundation coverage remain curriculum achievements; EVI remains developmental assessment. One must not be substituted for the other.

### Piner projection

Piner should show at least two distinct views/rails under the ArtChitect Journey:

- Foundation development,
- Specialization Roadmap.

EVI snapshots and Artifacts enrich the Journey but are not substitutes for Roadmap state.

## Path 3 — PianoHouse

PianoHouse Journey progression is repertoire-specific.

There is no single canonical `globalPianoHouseLevel` that replaces per-piece progress.

### Journey repertoire rotation

The class Journey runs repertoire blocks of 6 calendar weeks per themed piece.

There are 8 repertoire blocks in the rotation before the first repertoire returns as the ninth block.

An individual 12-week rolling Enrollment Cycle is independent from the class repertoire calendar.

Therefore the enrollment guarantee is:

> A 12-week enrollment exposes the Student to at least two Journey repertoires.

It does not guarantee two complete repertoire blocks for every rolling entry date.

Typical rolling-enrollment shape:

`partial repertoire A + complete repertoire B + partial repertoire C`

If enrollment aligns exactly with a repertoire boundary, two complete 6-week repertoires may fit within 12 weeks.

### Per-piece 10-level roadmap

Each Journey repertoire piece owns its own 10-level Student progression.

- L1-L5 = Fundamental.
- L6-L10 = Expansion.

When the repertoire block ends, the Student's progress on that piece is frozen, not reset.

When that repertoire returns after the 8-piece rotation, the prior state reopens and the learner can advance further.

Example:

`Always With Me L4 FROZEN -> repertoire returns -> ACTIVE at L4 -> may advance toward L5+`

### Level-up governance

PianoHouse level-up is a governed Achievement, not a frontend checkbox.

Current intended responsibility split:

- TA/TE may capture operational evidence,
- TE evaluates and recommends readiness,
- level-up evidence is submitted,
- Manager reviews/approves,
- approved result creates/updates the canonical per-piece Level Achievement,
- subsequent content/unlocks follow from the approved state.

Recommended workflow semantics:

`IN_PROGRESS -> TE_READY -> EVIDENCE_SUBMITTED -> MANAGER_REVIEW -> APPROVED or REVISION`

Exact state names remain implementation work.

### Evidence versus curated performance

Piano uses multiple media layers with different purposes:

- operational audio/video snippets during levels = Evidence,
- level-up video = approval Evidence,
- one curated performance video per PINO Term = durable Portfolio/Collection Artifact.

The Term is separate from the learner's rolling 12-week Enrollment Cycle.

### EVI

PianoHouse uses a Path-adjusted EVI profile to measure underlying long-term musical development.

Per-piece level is curriculum progress on a specific repertoire. EVI is longitudinal developmental assessment and must continue across repertoire changes/freeze/reopen cycles.

### Home-practice support

Piner may expose locked/unlocked at-home support tied to canonical progress:

- sheet music,
- worksheet,
- hand-position/fingering diagrams,
- listening/reference media where configured.

Future content visibility should create aspiration without exposing restricted content before unlock policy permits it.

### PianoHouse Specialty

PianoHouse Specialty is a separate track from the 10-level Journey repertoire system.

Current branches:

- Film Music,
- Classical.

A Specialty piece has 4 levels and runs for 8 sessions, approximately 4 weeks.

Vinyl Artifact milestones are currently:

- Specialty Level 2 -> Vinyl Artifact,
- Specialty Level 4 -> Vinyl Artifact.

Specialty can be purchased as an add-on when buying a Subscription, potentially with a bundled price advantage, or purchased later as a standalone add-on during enrollment.

Commercial bundling must not collapse Specialty entitlement into Journey progression. Purchase price/offer terms should be snapshotted at purchase time.

## Path 4 — Little Piner Piano

Little Piner Piano has its own Journey architecture and must not reuse PianoHouse's 10-level definitions.

### Starter collection

The learning experience uses a collection of familiar children's Starter sheets/songs with simple two-hand assembly.

Song learning is self-paced and has no fixed per-song completion duration.

A Student may therefore have multiple song states over time independently of the 12-week Enrollment Cycle.

### Independent level system

Little Piner Piano has its own configurable Level Definition set.

Founder will configure the exact number of levels and advancement semantics later.

Important rule:

- Little Piner Piano Level IDs/definitions must be domain-distinct from PianoHouse per-piece L1-L10.

### Milestone Artifacts

Configured Little Piner Piano milestones may produce durable Artifacts.

Artifact rules must be definition-driven so Founder can configure which levels/milestones produce which learner-owned outcome without frontend hard-coding.

### EVI

Little Piner Piano also uses the shared EVI framework family through a Path-adjusted early-years music profile.

### Home-practice support

Like PianoHouse, Little Piner Piano may expose locked/unlocked home-practice support:

- Starter sheets,
- worksheet,
- hand-position/fingering diagrams,
- future-path visibility where appropriate.

## Evidence, Assessment, Achievement, Artifact

These four concepts must remain separate across all Paths.

### Evidence

Observable proof that something happened.

Examples:

- artwork photo,
- session photo,
- audio recording,
- raw video,
- level-up video.

### Assessment

Professional interpretation of learner development or outcome.

Examples:

- EVI/EVIP snapshot,
- ArtChitect specialty assessment,
- Piano TE evaluation/recommendation.

### Achievement

A recognized progress milestone.

Examples:

- Little Checkpoint flower milestone,
- ArtChitect Roadmap Mark,
- PianoHouse approved per-piece level,
- Little Piner Piano configured milestone/level.

### Artifact

A durable learner-owned creation/collectible/outcome.

Examples:

- exhibitable artwork,
- specialty vinyl,
- curated term performance video,
- configured Little Piner Piano milestone artifact.

An Evidence item may support an Assessment; an Assessment may authorize an Achievement; an Achievement may create/reference an Artifact. These relationships are optional and Path-specific rather than universally one-to-one.

## Journey definitions and configuration

Founder configuration should ultimately support versioned definitions for:

- enrollment/reporting cadence where policy-based,
- Journey topology,
- Learning Block definitions,
- worksheet definitions,
- skill taxonomy and worksheet-skill mappings,
- specialty branches/nodes,
- prerequisites,
- modalities such as Digital Art support,
- per-piece/per-node Level definitions,
- lock/unlock behavior,
- milestone Artifact rules,
- EVI Path profile definitions and pillar labels,
- board/Piner presentation metadata.

Founder tooling must distinguish:

- changing future policy/definition,
- presentation-only edits,
- explicit migration of existing learner definitions/history.

Historical snapshots and achievements must never be silently rewritten by a Founder configuration edit.

## Free, Trial, Premium, paused, expired

### Open Studio / Free

Open Studio exploration does not automatically create Premium Journey advancement.

Free may retain intentionally free artifacts/souvenirs and participation history.

### Trial Premium

Trial uses the real Premium Journey definition rather than a demo copy.

Valid Trial achievements/evidence are durable Student history.

### Active Premium

Active Premium permits progression according to the relevant Path/track entitlement and progression rules.

### Paused/Expired Premium

New Premium advancement can stop while prior Achievement, Assessment history, Journey history, and durable Artifacts remain visible according to privacy/safety policy.

Doctrine:

> Access expires. Achievement does not.

## Multi-Path and multi-track learners

One Student may have multiple independent Path Journeys and multiple tracks inside a Path.

Examples:

- ArtChitect Foundation + ArtChitect Specialization,
- PianoHouse Journey + PianoHouse Film Specialty,
- one Student enrolled in both ArtChitect and PianoHouse.

Progression must remain isolated by canonical track/Path meaning. Piner may present them together but must not synthesize unrelated achievements into one fake global level.

## Physical board and Piner synchronization

Physical boards are display/interaction surfaces, not independent sources of truth.

Examples:

- Little Piner attended-session sticker -> Core attendance/progress -> physical grid + Piner.
- ArtChitect Roadmap Mark -> Core Achievement -> physical roadmap + Piner.
- Piano approved per-piece level -> Core Achievement -> physical ladder + Piner.

If a physical board drifts from canonical state, operations should reconcile the board rather than overwrite Core from visual position alone.

## Piner Journey UX contract

Piner Journey answers `Where am I?` and should remain Path-native.

### Little Piner Art

Personal 12-attended-session discovery grid, Little Checkpoints, selected moments, exhibitable Artifacts, EVI/EVIP history.

### ArtChitect

Foundation rail + branching specialization roadmap + marks/prerequisites + EVI history + exhibitable Artifacts.

### PianoHouse

Current repertoire card, per-piece L1-L10 ladder, Fundamental/Expansion distinction, repertoire history with frozen/reopened states, Specialty track, EVI history, unlockable practice resources, Artifact milestones.

### Little Piner Piano

Starter song collection, independent configurable level map, milestone Artifacts, EVI history, unlockable practice resources.

Shared UX principles:

- active Student is always obvious,
- current work/focus visually dominant,
- achieved history remains browsable,
- locked future creates aspiration without fabricating entitlement,
- raw internal review/audit data stays in TOS,
- Piner never becomes the writer/source of canonical achievement truth by itself.

## Suggested canonical building blocks

Exact schema/table names remain implementation work, but implementation should be capable of representing semantics equivalent to:

- JourneyDefinition / JourneyTrackDefinition,
- LearningBlockDefinition,
- JourneyNode / LevelDefinition,
- prerequisite graph,
- StudentJourney / StudentTrackState,
- per-node/per-piece progress state,
- StudentSessionContext,
- Evidence,
- AssessmentDefinition + AssessmentSnapshot,
- Achievement,
- Artifact + ArtifactGrant/Ownership,
- configuration/version references.

Do not implement the production system as frontend-only arrays such as `completedNodes`, `level`, or `stickers` and later treat those as canonical truth.

## MVP sequencing

### Journey MVP 1 — Read models and local prototype

Prototype all four Path projections with representative Student states, including rolling-entry edge cases and multi-track Students.

No production progress writes required.

### Journey MVP 2 — Core shared foundations

Add versioned definition primitives, Student Journey/track state, Evidence/Assessment/Achievement/Artifact relationships, StudentSessionContext, authorization, and audit semantics.

### Journey MVP 3 — Little Piner Art + ArtChitect operational progress

Implement attended-session checkpoints, EVIP snapshots, Foundation coverage, Specialty Marks, prerequisites, Evidence capture, and Artifacts.

### Journey MVP 4 — Piano operational progress

Implement repertoire rotation/read model, per-piece levels, freeze/reopen behavior, Manager level approval, Specialty levels/vinyl milestones, Little Piner Piano configurable level foundation, and home-practice unlocks.

### Journey MVP 5 — Physical-board and Pinoria enrichment

Use canonical progress to support physical projection/reconciliation and attach world/lore presentation without making Pinoria the source of learning truth.

## Acceptance Criteria

- All four Paths support rolling enrollment without resetting learner history at a 12-week renewal boundary.
- Enrollment Cycle, Learning Block, attended-session count, and Term remain distinct clocks.
- Little Piner Art rewards weekly PINA stickers by qualifying attended sessions and earns Little Checkpoints at attended sessions 4, 8, and 12.
- Little Piner Art closes an immutable EVI/EVIP snapshot at the configured personal-cycle checkpoint.
- ArtChitect can represent Foundation worksheet/skill coverage separately from its Specialization Roadmap.
- ArtChitect Roadmap is graph-based and supports configured prerequisites, including the current World prerequisite intent.
- Digital Art is modeled as a supported modality rather than a duplicate Path.
- PianoHouse maintains per-piece L1-L10 progress with L1-L5 Fundamental and L6-L10 Expansion.
- PianoHouse repertoire progress freezes at block end and reopens from prior state when the repertoire returns after the 8-piece rotation.
- A rolling 12-week PianoHouse enrollment guarantees exposure to at least two Journey repertoires but does not falsely guarantee two complete 6-week blocks for every entry date.
- PianoHouse level-up is evidence-backed, TE-recommended, and Manager-approved under the current governance model.
- PianoHouse Specialty is a separate 4-level track with Vinyl Artifacts at Levels 2 and 4.
- Little Piner Piano uses a distinct Founder-configurable level definition and can grant Artifacts at configured milestones.
- EVI is a shared framework family across Paths with Path-adjusted pillar labels/definitions and immutable historical snapshots.
- Evidence, Assessment, Achievement, and Artifact are represented as distinct concepts.
- Daily Operations can resolve learner-specific StudentSessionContext and produce canonical progress/evidence without requiring staff to maintain duplicate Piner records.
- Founder configuration changes future definitions without silently rewriting historical snapshots or achievements.
- Piner and physical boards render the same canonical state.
- Free/Open Studio participation does not automatically create Premium curriculum advancement.
- Paused/expired access preserves historical Achievement and durable Artifact ownership.

## Open items intentionally deferred

- Exact Little Piner Piano level count and advancement rubric.
- Exact Little Piner Piano approval/governance workflow.
- Final EVI pillar sets and labels for each Path.
- Final ArtChitect Foundation skill taxonomy/worksheet mappings.
- Final database table and API names.
- Final Piner visual design.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/approved/piner-home-state-engine.md`
- `docs/features/approved/piner-authentication.md`
- `docs/features/current/syllabus.md`
- `docs/features/current/session-management.md`
- `docs/features/current/registration-attendance.md`
- `docs/features/current/membership-access-booking.md`
