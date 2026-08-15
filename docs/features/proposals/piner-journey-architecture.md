---
title: Piner Journey Architecture
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Product proposal; requires founder approval before implementation
surfaces: piner, pino-core, pino-team-os
related_adrs:
code_modules:
---

# Piner Journey Architecture

## Intent

Piner Journey makes a Student's long-term learning progression visible without turning PINO into a generic LMS.

Journey is the persistent learner-facing projection of canonical progress for each Path. It must work across physical PINO boards, Piner, and future Pinoria presentation without allowing any surface to become an independent source of progress truth.

The core doctrine is:

> One canonical progress state, many projections.

The same Student progress may be rendered as:

- a physical board in the House,
- a Piner Journey,
- a Home journey snapshot,
- a future Pinoria world/progression view.

These are presentations of the same underlying state, not separate progression systems.

## Relationship to current Core concepts

Current Core already models Path programs, Running Classes, Sessions, enrollment/access, and Syllabus content. Current Syllabus is a Path + curriculum-week content master; it is not Student progress.

Journey therefore introduces a separate learner-progress layer.

Important separation:

- `Syllabus` answers: what content is intended for this curriculum position?
- `Session` answers: what physical occurrence happened or will happen?
- `Attendance/Participation` answers: did this Student participate?
- `Journey Progress` answers: where is this Student in the Path-specific long-term journey?

Attendance, Session completion, and Syllabus coverage may contribute evidence to progress, but they must not be treated as universally equivalent to mastery/progression.

## Canonical model

The exact database schema is implementation work, but the canonical semantics should distinguish definition from Student state.

### Journey Definition

A versioned definition owned by a Path Program describing the progression topology that Piner and physical boards may render.

Conceptually it may contain:

- `journeyDefinitionId`
- `pathProgramId`
- `version`
- `status`
- `effectiveFrom`
- ordered or graph-based nodes
- display metadata
- Path-specific advancement policy references

A Journey Definition is not a Student record.

### Journey Node

A stable progression unit inside a Journey Definition.

A node may represent different things by Path:

- Little Piner discovery/topic marker,
- ArtChitect skill/specialization node,
- PianoHouse level/checkpoint.

Conceptual node metadata may include:

- stable node ID/key,
- title,
- sequence/order where applicable,
- prerequisite nodes where applicable,
- optional Path-specific metadata,
- visual/lore key for Piner/Pinoria,
- whether it is initially visible, locked, or concealed.

Do not force all Paths into a purely linear level model.

### Student Journey

The durable relationship between one Student and one Path-specific Journey Definition/version.

A Student may have multiple independent Student Journeys when participating in multiple Paths.

Conceptually:

`Student + Path + JourneyDefinitionVersion -> Student Journey`

Student Journey must outlive an individual Subscription so historical progress is not destroyed when access pauses or expires.

### Student Node Progress

The durable learner state for a Journey Node.

Recommended semantic states:

- `LOCKED` — not yet available under the Path progression rule.
- `AVAILABLE` — can be worked on/experienced.
- `IN_PROGRESS` — meaningful work toward the node exists.
- `ACHIEVED` — the node's canonical completion/achievement condition has been satisfied.

Paths may not need to expose every state visually.

Do not use `ATTENDED` as a universal progress state; attendance remains a separate fact.

### Progress Event / Evidence Reference

Progress changes should be attributable to an event or evidence source when the Path policy requires it.

Examples:

- qualifying Session participation,
- teacher/mentor confirmation,
- completed Piano checkpoint,
- artwork/project evidence,
- milestone evaluation,
- approved Trial progress.

Journey should reference canonical evidence/events rather than duplicate media or assessment records.

## Definition versioning and historical stability

Journey definitions will evolve as PINO curriculum evolves.

The system must not rewrite a Student's history merely because Founder edits the current Path definition.

Rules:

- Journey Definitions are versioned/effective-dated.
- Existing Student Journey history remains interpretable against the definition/version under which it occurred.
- Migration from one Journey Definition version to another must be explicit when required.
- A new display/layout version must not silently create or remove achievements.
- Renaming/re-skinning a node may be presentation-only if the canonical meaning remains unchanged.

This allows PINO to improve curriculum and visuals without destroying historical learner identity.

## Physical board and Piner synchronization

Physical boards are interaction/display surfaces, not independent systems of record.

Conceptually:

`Canonical Student Journey -> Physical Board Projection`

and

`Canonical Student Journey -> Piner Journey Projection`

A staff action may originate from the physical-world workflow through Team OS, but once recorded it updates canonical Core state and both projections reflect the same result.

Examples:

- Little Piner sticker earned in-session -> staff/Session evidence -> Core progress -> physical grid + Piner grid.
- ArtChitect node unlocked -> mentor confirmation/evidence -> Core -> physical skill-tree magnet position + Piner skill tree.
- Piano level checkpoint achieved -> canonical checkpoint result -> Core -> physical roadmap magnet + Piner roadmap.

Never require staff to manually maintain two separate progress records for physical and digital surfaces.

## Path-specific Journey adapters

Journey shares canonical architecture but uses Path-native topology and advancement semantics.

### Little Piner

Little Piner Journey is discovery/cadence-oriented rather than mastery-exam-oriented.

Current intended Piner projection is a Discovery Grid representing the configured Little Piner journey cycle.

The exact number of columns/weeks/topics must remain definition-driven rather than permanently hard-coded in the app. Current curriculum may represent a 12-week / multi-session cycle, but Piner must consume the canonical definition.

A grid marker may represent:

- a completed weekly/topic discovery,
- a milestone sticker,
- a meaningful session moment.

Advancement should primarily reflect designed participation/discovery rather than pretending that a preschool learner has passed an academic mastery test.

Piner may open a completed marker to show selected approved evidence such as:

- theme/topic,
- photo/moment,
- sticker/milestone,
- short parent-readable interpretation.

Little Piner Journey is primarily parent-legible.

### ArtChitect

ArtChitect Journey is graph/tree-oriented and supports more learner agency than a fixed linear course.

Current intended progression language includes foundational/creative development such as Line, Form, Light, Color, Composition, Style, Story, and Signature, plus future specialization/project nodes where defined.

The canonical architecture should support:

- prerequisite relationships,
- branching,
- multiple AVAILABLE nodes,
- learner-specific current focus,
- achieved nodes that remain visible,
- locked/unrevealed nodes where appropriate.

A Student does not need to move synchronously with a cohort.

Progress should be based on meaningful project/skill evidence or mentor confirmation according to Founder-approved Path policy, not merely number of Sessions attended.

Piner projection should feel like an evolving creative map/skill tree rather than a checklist of homework.

### PianoHouse

PianoHouse Journey is currently expressed as a 10-level roadmap.

The current level concept may map to concrete checkpoints in a repertoire/learning cycle, while repertoire, piece, phrase, and practice-step state can exist beneath the Journey level.

Journey should distinguish:

- long-term level/checkpoint state,
- current repertoire/piece,
- current practice step/phrase,
- performance/evidence outcomes.

Piner should not collapse all of these into one `level` integer.

The roadmap may render L1-L10, with later levels visually sealed/locked until available according to policy. Achievement of a level must come from canonical checkpoint rules/evidence rather than app interaction alone.

Piano practice actions shown on Home may use current piece/phrase state, while Journey shows the durable roadmap/checkpoint progression.

## Trial, Free, and Premium semantics

### Open Studio / Free

Open Studio participation is exploration and does not automatically create equivalent Premium Journey progression.

Free participants may retain intentionally free artifacts/souvenirs and participation history, but the app must not fabricate Premium node advancement simply because an Open Studio session occurred.

### Trial Premium

Trial Premium uses the real Premium Journey model, not a demo copy.

Valid Trial progress is real Student history and remains durable after Trial ends.

If Trial expires without conversion:

- future Premium advancement is gated,
- already achieved/in-progress history remains according to retention policy,
- reactivation continues from canonical history rather than creating a blank learner.

### Active Premium

Active Premium permits Journey advancement according to Path-specific rules and valid learning entitlement.

### Paused/Expired Premium

Access to new Premium progression can stop, while past Journey state remains visible.

Doctrine:

> Access expires. Achievement does not.

## Multi-Path learners

The system must support one Student having more than one Student Journey.

Example:

`Student J -> PianoHouse Journey + ArtChitect Journey`

Rules:

- progression is isolated by Path,
- Piner Journey provides a Path switcher when more than one meaningful Journey exists,
- achievements from one Path do not synthetically raise another Path's level,
- Home may choose one Path-native primary action while Journey preserves all active/historical Paths.

## Journey and Pinoria

Pinoria may give Journey emotional/world meaning through regions, guardians, artifacts, seals, maps, or campaign presentation.

However:

- Journey achievement truth remains canonical in Core,
- Pinoria cannot grant learning progress merely because a visual/world interaction happened unless an approved domain rule explicitly connects them,
- world-state and learning-state should remain separable even when presented together,
- Journey remains understandable without Pinoria assets.

This enables richer storytelling without coupling curriculum correctness to one visual theme.

## Journey and Collection

Journey answers `Where am I?`

Collection answers `What have I made/earned?`

The two are related but not identical.

A Journey achievement may create or reference a Collection item, but:

- not every artifact advances Journey,
- not every Journey node needs a physical/digital collectible,
- Collection items should remain durable even if their originating Journey later changes presentation.

## Founder configuration

Founder should control progression definitions and policy through Founder tooling rather than requiring direct code edits for normal curriculum evolution.

Founder configuration may eventually include:

- Journey Definition/version,
- node order/topology,
- prerequisites,
- public/display titles,
- node visibility/lock behavior,
- advancement policy mapping,
- Path-specific board/Piner presentation metadata.

Founder tooling must make a distinction between:

- editing a future/new definition version,
- editing presentation metadata,
- migrating existing Student Journeys.

Changing curriculum structure should not accidentally mutate historical progress.

## TOS / staff responsibilities

TOS is the operational input surface where staff may record or confirm progress-generating facts according to SOP.

Examples:

- confirm a Piano checkpoint,
- mark/select an ArtChitect current focus or achieved node,
- submit qualifying evidence,
- record Little Piner session milestone/sticker evidence.

Staff should not directly edit opaque database progress rows or manually synchronize Piner and physical boards.

Where progress can be derived deterministically from canonical facts, Core should derive it instead of requiring duplicate staff entry.

## Piner Journey UX contract

Journey should expose a visual representation of durable progress rather than a spreadsheet of records.

Shared UX expectations:

- active Student always obvious,
- Path switcher when needed,
- current location/focus visually dominant,
- achieved history remains browsable,
- locked future creates aspiration without misleading the learner,
- tapping a node can reveal approved evidence/context where available,
- no raw internal IDs, audit logs, or staff-only assessment notes.

### Little Piner projection

Grid / discovery-map feel.

### ArtChitect projection

Branching skill-tree / creative-map feel.

### PianoHouse projection

Roadmap / ladder feel with level/checkpoint emphasis.

These should share data contracts where sensible but not one forced visual component.

## Suggested implementation boundary

A future implementation likely needs canonical Core concepts equivalent to:

- `JourneyDefinition`
- `JourneyNode`
- `StudentJourney`
- `StudentNodeProgress`
- `ProgressEvent` or progress evidence linkage

Names are not yet approved database names.

The implementation should first establish canonical progress semantics and migrations in Core, then expose read/write contracts for Piner/TOS.

Do not build Piner Journey by storing mock `level`, `completedNodes`, or sticker arrays only inside the frontend and later treating them as production truth.

## MVP slicing

### Journey MVP 1 — Read model and prototype

- Define canonical Journey read contract using mock/prototype data.
- Piner renders one Journey adapter per Path.
- Validate multi-Path switching and retained history UX.

No production progress writes yet.

### Journey MVP 2 — Core progress foundation

- Add versioned Journey Definitions.
- Add Student Journey and node progress state.
- Establish authorization/read contracts.
- Establish audit/event semantics for progress changes.

### Journey MVP 3 — TOS operational input

- Staff progress/evidence workflows by Path.
- Derived progress where possible.
- No duplicate physical/digital maintenance.

### Journey MVP 4 — Physical board sync

- Use the same canonical state to drive operational board updates/reference.
- Add reconciliation tools if manual physical board drift occurs.

### Journey MVP 5 — Pinoria enrichment

- Attach world/lore presentation to canonical nodes/achievements.
- Preserve separation between learning truth and world presentation.

## Acceptance Criteria

- One Student can have separate durable Journey state for multiple Paths.
- Piner and physical boards can render the same canonical progress without maintaining separate progression stores.
- Journey progression is distinct from Syllabus, Session, Attendance, and Booking state.
- Free/Open Studio participation does not automatically create Premium Journey advancement.
- Trial Premium progress uses the real Journey model and remains durable history.
- Expired/paused learners retain achieved Journey history while new Premium advancement is gated.
- Little Piner, ArtChitect, and PianoHouse can use different topologies and advancement semantics without separate incompatible platforms.
- ArtChitect can branch and support asynchronous learner focus.
- PianoHouse can distinguish long-term level/checkpoint from current repertoire/practice state.
- Journey definitions can evolve without silently rewriting historical achievements.
- Founder can eventually configure Journey definitions/policy without ordinary curriculum evolution requiring frontend code changes.
- Staff do not need to update separate Piner and physical-board progress records.
- Pinoria can enrich Journey presentation without becoming the canonical source of learning progress.

## Non-goals

- Final database table names.
- Final visual design of each Journey adapter.
- Full Collection/Portfolio schema.
- Full Pinoria world-state schema.
- Replacing Syllabus as curriculum content master.
- Treating attendance as universal proof of mastery.
- Defining every Path's final progression rubric in this cross-Path architecture document.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/approved/piner-home-state-engine.md`
- `docs/features/current/syllabus.md`
- `docs/features/current/session-management.md`
- `docs/features/current/registration-attendance.md`
- Future Path-specific Journey policy specs should define exact advancement conditions for Little Piner, ArtChitect, and PianoHouse.
