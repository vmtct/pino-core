---
title: Piner Member Space
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-web, pino-team-os
related_adrs: 0007, 0012
code_modules:
---

# Piner Member Space

## Intent

Piner is the learner/member experience layer of PINO.

It turns a PINO relationship from a sequence of physical sessions into a visible long-term journey that learners can continue between visits and parents can understand without interpreting internal staff systems.

Piner is not an operations dashboard and is not a generic LMS. It should answer four questions clearly:

1. What should I do next?
2. Where am I in my journey?
3. What have I made or unlocked?
4. What can I come back to PINO for next?

The product preserves PINO's Freemium → Premium model:

- Open Studio / Free = Explore, Play, Experience.
- Premium = Learn, Progress, Create, Belong.

## Account and ownership model

### Household shell, Student-owned experience

- Parent identity is the account/login layer.
- A Parent can be linked to one or more Students.
- Each Student independently owns learning state, Subscription, Open Studio eligibility/bookings, progress, Collection, Artifacts, and Journey state.
- Switching children changes the active Student context and must never merge learning or entitlement state across siblings.
- Piner should present a child-friendly Student Space while keeping account, membership, schedule, entitlement detail, and administrative actions parent-legible.

Mental model:

`Parent owns the account. Student owns the experience.`

The Household Shell owns authentication/session, Student switching, account/security, and parent-readable membership/admin context.

The Student Space owns the active Student's Home, Journey, Collection, and Explore experience.

This separation is canonical and must be preserved across Piner, public Open Studio flows, Team OS, and Core APIs.

## Primary information architecture

Piner has four primary learner/member surfaces:

1. **Home**
2. **Journey**
3. **Collection**
4. **Explore**

`Continue` is not a fifth primary navigation destination. It is a contextual action pattern owned primarily by Home and may deep-link into Path-specific material.

Account/admin functions live behind the Parent/avatar/Student-switcher shell rather than becoming another learner navigation tab.

## 1. Home — Next meaningful action

Home is an action surface, not a reporting dashboard.

Its first responsibility is to make the most meaningful next action obvious for the active Student.

Depending on canonical state this may be:

- continue the current PianoHouse phrase/piece/practice step;
- revisit the current ArtChitect project or creative intent;
- show a Little Piner weekly moment/theme to the Parent;
- prepare for the next committed PINO session;
- view a newly meaningful Artifact/milestone;
- discover or use an eligible Open Studio opportunity;
- review retained value when Premium is paused/expired.

Home may show Journey, Collection, schedule, and Explore summaries, but they remain secondary to the primary action.

Detailed prioritization belongs to the approved `Piner Home State Engine` spec.

### Continue semantics

`Continue` means "resume the most relevant Path-native activity" rather than "open a universal homework page".

Examples:

- PianoHouse: current piece/phrase, sheet, listening/reference, fingering/hand-position support, next checkpoint.
- ArtChitect: current project context, inspiration/reference, next unlock, optional creative continuation where pedagogically appropriate.
- Little Piner: primarily Parent-facing theme, moment, photo, milestone, or intentionally designed parent-child extension.

Do not manufacture homework or screen-time mechanics merely to make Continue exist for every Path.

## 2. Journey — Progress

Journey is the long-term progression surface and is Path-native.

It renders canonical learner progress without forcing all programs into one generic level model.

Current intended expressions include:

- Little Piner Art: personal attended-session discovery grid, Little Checkpoints, and EVI/EVIP history.
- Little Piner Piano: Starter song collection plus its own configurable level/milestone system.
- ArtChitect: Foundation development plus branching Specialization Roadmap and EVI history.
- PianoHouse: repertoire-specific L1-L10 progression, frozen/reopened repertoire history, Specialty track, and EVI history.

One Student may have multiple active Paths. Journey must preserve separate Path state and provide a Path switcher rather than synthesizing one fake global level.

The canonical Journey architecture is defined by `piner-journey-architecture.md`.

## 3. Collection — Durable learner-owned outcomes

`Collection` is the learner-facing UX term for the durable record of what the Student has created, achieved, recorded, or collected.

Backend/domain concepts may include Artifact, Evidence, Achievement, Assessment, or future Portfolio projections, but Piner should not require families to understand those internal distinctions.

Collection may contain:

- artwork scans/photos and exhibitable outcomes;
- curated Piano recordings/performance Artifacts;
- milestone objects;
- selected approved session moments/evidence;
- future Pinoria guardians/companions/region objects where canonical;
- historical achievements that remain learner-owned.

Evidence creation remains a staff/system responsibility where defined by SOP. Piner consumes canonical/approved state; it does not redefine evidence obligations.

Core doctrine:

> Access expires. Achievement does not.

When Premium ends or pauses, new Premium progression may stop, but durable learner-owned achievements, Artifacts, recordings, artwork, and Journey history remain visible according to privacy/safety policy.

## 4. Explore — Return to PINO

Explore is the bridge between digital membership and meaningful physical return.

It should expose the active Student's eligible Open Studio opportunities and relevant physical experiences without pretending Open Studio is a parallel curriculum.

### Core-owned eligibility

Core is the canonical authority for Open Studio eligibility and claim/booking policy.

The current Free baseline is one confirmed Open Studio participation per weekly eligibility window under the active Core Explore policy.

Piner must not invent a separate pass ledger or duplicate the weekly eligibility rule in frontend state.

For an authenticated family, Piner may present human-readable Explore state such as:

- whether another Free Open Studio request is currently eligible;
- eligible upcoming Open Studio experiences;
- confirmed/upcoming/recent bookings belonging to the authorized Student;
- future Premium or Bring-a-Friend benefits only when those entitlement policies are explicitly approved/configured.

The anonymous guest pre-check and its narrow phone-number privacy exception are governed separately by `open-studio-guest-eligibility.md` and ADR 0012.

### Free versus Premium

Piner should make the distinction legible:

- Free/Open Studio participation = standalone exploration experience.
- Premium membership = structured learning Journey plus whatever additional Explore benefits are explicitly configured/approved.

Do not hard-code unapproved Premium Open Studio quantities, "unlimited" claims, or future commercial benefits.

A future product direction may introduce a SaaS-like pricing/plan comparison page that compares Free and Premium benefits and supports in-place upgrade once pricing, payment, and entitlement policies are approved. This is a UX direction, not a current pricing contract.

## Free and Premium experience

### Free Student

A Free Student should be able to:

- retain canonical Student identity where one exists;
- discover eligible Open Studio experiences;
- understand current weekly eligibility in authenticated Piner context;
- create/manage eligible Open Studio interactions through approved flows;
- see authorized upcoming/recent bookings;
- retain intentionally free souvenirs/Artifacts;
- understand that Premium unlocks a persistent learning Journey.

Free should feel complete as an exploration product, not like a broken Premium shell covered in locked cards.

### Trial Premium Student

Trial should use the real Premium Journey definition rather than a demo copy.

Valid Trial progress, Evidence, Achievement, and durable Artifacts become real Student history and are not destroyed merely because Trial ends.

### Active Premium Student

Premium additionally provides the persistent learning layers applicable to the Student's Path(s):

- structured Journey progression;
- Path-native between-session continuation;
- richer Collection/Artifact accumulation;
- Path-specific assessment/growth interpretation when defined;
- belonging/world layers connected to Pinoria where canonical.

Premium advantages should be visible enough to create aspiration without making Free deceptive or hostile.

### Paused / expired Premium

Piner should preserve the Student identity, Journey history, Collection, and durable Achievement/Artifact ownership.

Do not reset learner history merely because learning access expires.

## Pinoria relationship

Pinoria is the world/IP layer that gives emotional meaning to progression, Artifacts, companions/guardians, regions, campaigns, and collected objects.

Piner is the primary learner surface through which that world may become interactive.

However:

- Pinoria presentation must not become the canonical source of learning or entitlement rules.
- Piner consumes canonical Core state and renders it through Pinoria where useful.
- Path progression must remain understandable even when lore/visual layers are unavailable.
- Durable world objects must become canonical learner-owned state before Piner treats them as persistent ownership.

In short:

Core owns truth.
Piner owns learner experience.
Pinoria gives that experience a world.

## Parent experience

Parents are often the device/account holders, especially for younger learners, so Piner must serve them without becoming an adult operations portal.

Parent-facing utility should include:

- switching between children;
- understanding active membership/Path(s);
- seeing upcoming sessions/bookings;
- seeing clear evidence of progress and creations;
- understanding relevant Explore eligibility/benefits;
- seeing meaningful milestones and next steps;
- accessing account/security/membership actions from the Household Shell.

Operational staff data, raw internal assessments, task queues, staffing information, evidence obligations, and operational exception handling belong in Team OS, not Piner.

## UX principles

### Journey before dashboard

Prefer visual Journey, current action, creation, Collection, and return behavior over SaaS-style metric cards.

### One Student context at a time

The active Student must always be visually obvious. Data from siblings must never be mixed.

### Child-friendly, parent-legible

The learner layer can be playful and immersive; critical membership and schedule information must remain immediately understandable to a Parent.

### Path-native progression

Do not normalize Little Piner, ArtChitect, and PianoHouse into the same visual progression component simply for implementation convenience.

### Physical ↔ digital loop

The strongest Piner interactions should lead back into meaningful creation/practice, appreciation of progress, or a relevant physical PINO experience.

### No engagement for engagement's sake

Do not add streaks, notifications, chores, or gamification solely to increase app-open frequency. Mechanics must reinforce learning, creation, Collection, belonging, or return behavior.

## Canonical system boundaries

### pino-core

Owns canonical identity relationships, membership/subscription, trial/access state, Explore eligibility/claims, booking rules, learning/progress state, Artifact metadata, and durable world state when modeled.

### piner

Owns learner/Parent presentation, navigation, interaction composition, and local UI state. It must not independently redefine canonical business rules.

### pino-team-os / TOS

Owns staff workflows, evidence capture/approval where applicable, operations, exceptions, scheduling, confirmation/rejection workflows, and internal controls.

### pino-web

Owns public discovery, acquisition, and anonymous/public Open Studio entry. Authenticated member continuation should progressively move into or reuse Piner/Core member contracts rather than duplicate member logic indefinitely.

## MVP scope

The first useful Piner release should prove the member loop without attempting the entire Pinoria world.

### MVP 1 — Member shell

- Parent login/session.
- Student switcher.
- active Student Home.
- membership/access summary.
- upcoming/recent physical touchpoints.
- authenticated Explore eligibility summary.
- clear Free / Trial / Premium / paused / expired state where relevant.

### MVP 2 — Journey

- Path-specific Journey surface.
- current step / milestone / learner-relative state.
- basic canonical progress read models from Core.
- multi-Path switching where required.

### MVP 3 — Path-native continuation

- Piano current-practice experience first where supported.
- Path-appropriate continuation for ArtChitect and Little Piner without creating a fifth primary navigation surface or forcing homework semantics.

### MVP 4 — Collection and Artifacts

- chronological/curated Collection.
- artwork/media outcomes.
- durable Artifacts and milestone objects.
- retained historical value after access expiry.

### MVP 5 — Pinoria depth

- companion/guardian collection where canonical.
- region/campaign state.
- richer Artifact lore and progression presentation.
- community/event/world interactions only after canonical ownership and safety rules exist.

## Acceptance Criteria

- A Parent with multiple Students can switch active Student without cross-child state leakage.
- Primary learner navigation is Home, Journey, Collection, Explore; Continue is contextual rather than a fifth tab.
- A Free Student can use a complete exploration experience without fabricated curriculum progress or an invented pass ledger.
- Core remains the authority for weekly Open Studio eligibility; Piner/public UI does not duplicate the rule.
- A Premium Student can see a persistent Path-specific Journey and a clear next action.
- PianoHouse can expose meaningful between-session practice without requiring the same interaction model from visual-art Paths.
- Collection represents durable learner-owned outcomes independently of booking/operations screens.
- Paused/expired access does not erase durable Achievement, Artifact, or Journey history.
- Piner does not directly own staff operations, workforce, evidence-capture obligations, or canonical business-rule duplication.
- Pinoria can enrich Piner visually/emotionally without becoming the source of membership/progression truth.

## Non-goals

- Replacing Team OS for staff operations.
- Replacing PINO Core as domain authority.
- Treating Open Studio as curriculum or as a trial-class clone.
- Creating a frontend-only Open Studio pass balance that conflicts with Core weekly policy.
- Requiring every Path to have identical practice/homework mechanics.
- Building the full Pinoria metaverse in the first Piner release.
- Defining unapproved Premium pricing, payment, or Open Studio quantities.
- Optimizing generic app engagement at the expense of physical creation and learning.

## Related

- `docs/features/approved/piner-authentication.md`
- `docs/features/approved/piner-home-state-engine.md`
- `docs/features/approved/piner-journey-architecture.md`
- `docs/features/approved/open-studio-guest-eligibility.md`
- `docs/features/current/membership-access-booking.md`
- `docs/features/current/open-studio.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0012 — Open Studio guest eligibility privacy exception.
