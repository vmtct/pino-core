---
title: Piner Member Space
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-web, pino-team-os
related_adrs:
code_modules:
---

# Piner Member Space

## Intent

Piner is the learner/member experience layer of PINO.

It should turn a PINO membership from a sequence of physical sessions into a visible long-term journey that learners can continue between visits and parents can understand without needing to interpret internal staff systems.

Piner is not an operations dashboard and is not a generic LMS. Its job is to answer four questions clearly:

1. What should I do next?
2. Where am I in my journey?
3. What have I made or unlocked?
4. What can I come back to PINO for next?

The product should preserve PINO's Freemium → Premium model:

- Open Studio / Free = Explore, Play, Experience.
- Premium = Learn, Progress, Create, Belong.

## Account and ownership model

### Parent account, student-owned journey

- Parent identity is the account/login layer.
- A Parent can own one or more Students.
- Each Student independently owns learning state, Subscription, Open Studio Passes, Open Studio Bookings, progress, portfolio, artifacts, and journey state.
- Switching children changes the active Student context; it must never merge learning or entitlement state across siblings.
- Piner should present a child-friendly journey while keeping account, payments, entitlement detail, and administrative actions parent-readable.

This separation is canonical and must be preserved across Piner, public booking, Team OS, and Core APIs.

## Primary information architecture

Piner should be organized around five primary learner/member surfaces rather than around backend entities.

### 1. Home — Next

Home is an action surface, not a reporting dashboard.

Its first responsibility is to make the next meaningful action obvious. Depending on the Student state, this may be:

- continue the current learning step,
- practice the current PianoHouse material,
- revisit or complete a current creative project,
- see the next scheduled PINO session,
- use an available Open Studio Pass,
- continue a newly unlocked milestone,
- view a newly added artifact or portfolio item.

Home may show progress and collection summaries, but these are secondary to the primary next action.

### 2. Journey — Progress

Journey is the long-term progression surface and is Path-specific.

It must render the canonical progression model of the Student's active Path rather than forcing all programs into one generic progress UI.

Current intended expressions include:

- Little Piner: Discovery Grid / recurring journey markers and milestone stickers.
- ArtChitect: specialization / skill-tree style progression with unlocked and locked nodes.
- PianoHouse: 10-level roadmap and repertoire progression.

Premium progression should feel persistent and collectible. Open Studio participation does not create equivalent curriculum progression.

### 3. Continue — Between-session engagement

Piner should create a useful reason to return between physical sessions, but the mechanic may differ by Path.

For PianoHouse, this is naturally practice-oriented:

- current piece,
- current phrase/step,
- starter or assigned sheet,
- listening/reference material,
- visible checkpoint toward the next level.

For visual-art Paths, Piner should not manufacture homework simply to increase app usage. Between-session engagement can instead center on:

- current project context,
- inspiration or prompt material,
- recently created work,
- next unlock,
- collection/portfolio review,
- optional creative continuation where appropriate.

The product should optimize for meaningful continuation, not generic screen time.

### 4. Portfolio — Create

Portfolio is the durable record of what the Student has created and how their work evolves over time.

It may contain:

- artwork scans/photos,
- selected session evidence,
- project outcomes,
- Piano recordings or performance evidence,
- milestone artifacts,
- EVI/progress interpretation when available.

Evidence creation remains a staff/system responsibility where defined by SOP. Piner consumes approved evidence; it does not redefine evidence policy.

Premium portfolio is a long-term growth record. Free/Open Studio may expose intentionally free artifacts or souvenirs, but must not imply the same depth of progression/reporting as Premium.

### 5. Explore — Return to PINO

Explore is the bridge between digital membership and physical return behavior.

It should expose Student-owned Open Studio entitlements and upcoming eligible experiences, including:

- available passes,
- pass scope,
- upcoming eligible Open Studio sessions,
- existing bookings,
- Bring-a-Friend where entitled.

Open Studio remains an exploration/access engine, not a parallel curriculum.

Piner should make the distinction legible:

- Free participation = standalone experience.
- Premium membership = structured learning journey plus exploration benefits.

## Membership and entitlement behavior

Piner must not collapse learning entitlement and exploration entitlement into one generic balance.

### Learning entitlement

Subscription determines the Student's Premium learning Path, frequency/schedule model, active period, and associated learning journey.

### Exploration entitlement

Open Studio Passes belong to the Student and represent separate exploration rights.

The current model is four passes per entitlement cycle, age/path eligibility filtered, with unused prior-cycle passes expiring rather than accumulating indefinitely.

Piner should communicate entitlement in human terms while Core remains the authority for eligibility and consumption rules.

## Free and Premium experience

### Free member

A Free member should be able to:

- maintain a Student identity,
- see and use valid Open Studio Passes,
- book eligible Open Studio experiences,
- see their upcoming/recent bookings,
- retain intentionally free souvenirs or artifacts,
- understand that Premium unlocks a persistent learning journey.

Free should feel complete as an exploration product, not like a broken version of Premium.

### Premium member

A Premium member additionally receives the persistent journey layers:

- structured learning progression,
- Path-specific roadmap,
- between-session continuation/practice,
- long-term portfolio,
- Premium artifacts and milestones,
- richer growth interpretation when available,
- belonging/collection layers connected to Pinoria.

Premium advantages should be visible enough to create aspiration without making Free interactions hostile or deceptive.

## Pinoria relationship

Pinoria is the world/IP layer that gives emotional meaning to progression, artifacts, companions, regions, campaigns, and collected objects.

Piner is the primary learner surface through which that world may become interactive.

However:

- Pinoria presentation must not become the canonical source of learning or entitlement rules.
- Piner must consume canonical domain state from Core and render it through Pinoria where useful.
- Path progression must remain understandable even when lore/visual layers are unavailable.
- Collected companions, artifacts, regions, and campaign states should be treated as durable learner-owned state when they become canonical.

In short:

Core owns truth.
Piner owns learner experience.
Pinoria gives that experience a world.

## Parent experience

Parents are often the device/account holders, especially for younger learners, so Piner must serve them without turning the product into an adult admin portal.

Parent-facing utility should include:

- switching between children,
- understanding the active membership/path,
- seeing upcoming sessions/bookings,
- seeing clear evidence of progress and creations,
- understanding available Open Studio entitlements,
- seeing meaningful milestones and next steps.

Operational staff data, internal assessments, task queues, staffing information, and raw system records belong in Team OS, not Piner.

## UX principles

### Journey before dashboard

Prefer visual journey, current action, creation, and collection over tables, counters, or administrative cards.

### One Student context at a time

The active child must always be visually obvious. Data from siblings must never be mixed.

### Child-friendly, parent-legible

The learner layer can be playful and immersive; critical membership and schedule information must remain immediately understandable to a parent.

### Path-native progression

Do not normalize Little Piner, ArtChitect, and PianoHouse into the same visual progression component simply for implementation convenience.

### Physical ↔ digital loop

The strongest Piner interactions should lead either back into meaningful creation/practice or back into a physical PINO experience.

### No engagement for engagement's sake

Do not add streaks, notifications, chores, or gamification solely to increase app-open frequency. Mechanics must reinforce learning, creation, collection, belonging, or return behavior.

## Canonical system boundaries

### pino-core

Owns canonical identity relationships, membership/subscription, entitlements, booking eligibility, learning state, progress state, artifact metadata, and durable world-state when modeled.

### piner

Owns learner/parent presentation, navigation, interaction flows, and local UI state. It must not independently redefine canonical business rules.

### pino-team-os / TOS

Owns staff workflows, evidence capture/approval where applicable, operations, exceptions, scheduling, and internal controls.

### pino-web

Owns public discovery, acquisition, and public Open Studio entry. Authenticated member continuation should progressively move into Piner rather than duplicate member logic indefinitely in the public website.

## MVP scope

The first useful Piner release should prove the member loop without attempting the entire Pinoria world.

### MVP 1 — Member shell

- Parent login/session.
- Student switcher.
- Student Home.
- Membership status summary.
- Available Open Studio Passes.
- Upcoming/recent bookings.
- Clear Free vs Premium state.

### MVP 2 — Journey

- Path-specific journey surface.
- Current step / next milestone.
- Basic progress state from Core.
- Premium gating where required.

### MVP 3 — Continue

- Piano current-practice experience first where supported.
- Path-appropriate continuation for ArtChitect and Little Piner without forcing homework semantics.

### MVP 4 — Portfolio and artifacts

- Chronological/curated portfolio.
- Artwork/media evidence.
- Premium artifacts and milestone objects.

### MVP 5 — Pinoria depth

- Companion/guardian collection.
- Region/campaign state.
- richer artifact lore and progression presentation.
- community/event/world interactions only after canonical ownership and safety rules exist.

## Acceptance Criteria

- A Parent with multiple Students can switch active Student without any cross-child state leakage.
- A Free Student can understand and use eligible Open Studio entitlements without being shown fake curriculum progress.
- A Premium Student can see a persistent Path-specific journey and a clear next action.
- PianoHouse can expose meaningful between-session practice without requiring the same interaction model from visual-art Paths.
- Portfolio can represent durable learner creations/evidence independently of booking and operations screens.
- Open Studio remains a separate exploration entitlement from Premium learning entitlement.
- Piner does not directly own staff operations, workforce, raw evidence-capture obligations, or business-rule duplication.
- Pinoria can enrich Piner visually and emotionally without becoming the source of canonical membership/progression truth.

## Non-goals

- Replacing Team OS for staff operations.
- Replacing PINO Core as domain authority.
- Treating Open Studio as a curriculum or trial-class clone.
- Requiring every Path to have identical practice/homework mechanics.
- Building the full Pinoria metaverse in the first Piner release.
- Optimizing for generic app engagement at the expense of physical creation and learning.

## Related

- `docs/features/current/membership-access-booking.md`
- `docs/features/current/open-studio.md`
- `docs/features/current/running-classes.md`
- `docs/features/current/session-management.md`
- Future approved specs should separate canonical progress, portfolio/evidence, and Pinoria world-state once implementation begins.
