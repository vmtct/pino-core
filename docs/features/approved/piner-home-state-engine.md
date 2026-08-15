---
title: Piner Home State Engine
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs:
code_modules:
---

# Piner Home State Engine

## Intent

Piner Home should answer one question first:

> What is the most meaningful thing for this Student to do or notice next?

Home is not a generic dashboard and must not become a fixed stack of membership counters, attendance statistics, and administrative cards.

The Home State Engine converts canonical Student state into a small, prioritized learner-facing scene.

The engine should be deterministic enough to test, Path-aware enough to preserve each program's pedagogy, and presentation-oriented enough that Piner can evolve visually without moving business rules out of Core.

## Core model

Home is resolved from canonical facts rather than stored as a separate long-lived business state.

Conceptually:

`Student Context + Membership Context + Path Context + Schedule + Progress + Recent Outcomes + Explore Entitlements → Home Scene`

The engine produces presentation intent such as:

- primary action,
- next physical touchpoint,
- journey snapshot,
- recent/new outcome,
- Explore opportunity,
- account or recovery notice when necessary.

It must not create new entitlement, progress, booking, or membership truth.

## Home Scene contract

A Home Scene should contain at most one primary action and a bounded set of secondary modules.

Conceptual shape:

- `studentId`
- `homeMode`
- `primaryAction`
- `nextTouchpoint`
- `journeySnapshot`
- `recentOutcome`
- `exploreSummary`
- `notice`

The exact API shape is implementation work. The semantics in this document are founder-approved product authority.

## Founder-configurable Home policy

Home prioritization must use explicit product policy rather than hard-coded magic numbers in Piner UI code.

The Founder owns configuration of Home promotion policy. Manager/staff do not tune these values during routine operations.

The initial approved policy is:

- `physicalTouchpointPromotionWindow = 4 hours`

Meaning:

- before the nearest committed physical PINO session enters the configured window, the normal Path continuation may remain the primary action;
- once that committed physical touchpoint is within 4 hours of start, it is eligible to outrank optional digital continuation and become the Home primary action;
- the exact threshold must remain configurable by Founder policy without requiring a code rewrite;
- future policy may allow different windows by touchpoint type or Path, but the initial baseline is one 4-hour window.

Policy changes must affect future Home resolution only; they must not mutate historical Student progress, entitlement, booking, or achievement state.

## Home modes

Home mode is derived from the Student's current membership/access context.

### FREE_EXPLORE

The Student has no active Premium learning journey but can participate in Open Studio / Free exploration.

Home should feel complete as an exploration product, not like a Premium dashboard with most cards locked.

Primary emphasis:

- available/next Open Studio experience,
- an existing booking,
- a recently collected free artifact/souvenir when meaningful,
- a clear but non-hostile path to discover Premium.

Do not fabricate curriculum progress for Free participation.

### TRIAL_PREMIUM

The Student is temporarily experiencing Premium learning access.

Home should behave primarily like Premium so the learner experiences the actual journey rather than a demo shell.

It should additionally make the temporary nature of Trial understandable to the Parent without turning the learner Home into a sales page.

Trial progress/evidence created during valid Trial should be treated as real Student history. If Trial ends without conversion, retained history behavior should follow the same achievement-retention doctrine as expired Premium unless superseded by a later entitlement policy.

### ACTIVE_PREMIUM

The Student has active Premium learning entitlement.

Home should prioritize continuity of the learning journey and the next physical/digital action that reinforces it.

### PAUSED_PREMIUM

The Student has a known Premium journey but active learning entitlement is temporarily unavailable or paused.

Home should preserve the learner's identity, past journey, Collection, and history.

Do not present stale practice/project work as if it is currently assigned unless the underlying learning state explicitly remains active.

Primary action may become:

- review Collection,
- view retained Journey,
- see an already-booked eligible experience,
- Parent-facing membership continuation/recovery where appropriate.

### EXPIRED_PREMIUM

The Student previously had Premium but no longer has active Premium learning entitlement.

Doctrine:

> Access expires. Achievement does not.

Retain and show:

- past Journey history,
- completed milestones,
- artwork,
- recordings,
- collected artifacts/guardians once canonical,
- intentionally durable evidence.

Do not allow new Premium progression unless entitlement is restored.

Home should avoid a punitive locked-screen experience. It should foreground what remains owned and provide a clear route back to exploration or Premium continuation.

## Candidate action model

Rather than hard-code one giant page per membership state, the engine should derive candidate actions and choose the highest-priority eligible action.

Examples of candidate action types:

- `CONTINUE_PIANO`
- `REVISIT_ART_PROJECT`
- `VIEW_LITTLE_PINER_MOMENT`
- `NEXT_PREMIUM_SESSION`
- `UPCOMING_OPEN_STUDIO_BOOKING`
- `USE_OPEN_STUDIO_PASS`
- `VIEW_NEW_ARTIFACT`
- `VIEW_NEW_MILESTONE`
- `RESUME_MEMBERSHIP`
- `EXPLORE_PREMIUM`
- `VIEW_COLLECTION`

Candidate actions are presentation intents, not new domain commands.

## Priority rules

The engine should follow a small number of stable priority classes rather than an unbounded scoring model.

### Priority 0 — blocking/recovery state

Only use when the Student cannot safely or coherently continue without attention.

Examples:

- required profile resolution after authenticated entry,
- invalid/missing active Student context,
- a membership/account condition that blocks an intended member action.

These should be rare and should not turn Home into an operations surface.

### Priority 1 — imminent committed physical experience

If the Student already has an upcoming committed booking/session within the Founder-configured promotion window, Home should make that physical commitment highly visible and may promote it to the primary action.

Initial approved threshold:

- 4 hours before the physical touchpoint starts.

Before that threshold, an active Path continuation can remain primary while the upcoming touchpoint stays visible as a secondary module.

Examples:

- a Premium class beginning within 4 hours,
- an authenticated Open Studio booking beginning within 4 hours.

A committed physical event within the promotion window can outrank optional digital continuation because preparation/arrival becomes the most meaningful next action.

### Priority 2 — active Path continuation

For active Trial/Premium learning, show the Path-native continuation when one exists.

Examples:

- PianoHouse: continue current phrase/piece/practice step.
- ArtChitect: revisit current project, creative intent, inspiration, or next unlock.
- Little Piner: surface the current week's theme/moment for the Parent rather than assigning child homework.

### Priority 3 — newly meaningful outcome

A newly added artifact, milestone, recording, photo, or other meaningful outcome may temporarily become the primary action when it represents a fresh emotional payoff from a recent PINO session.

This should be freshness-bounded so old items do not repeatedly displace current learning.

### Priority 4 — exploration opportunity

If no stronger active-journey action exists, show a useful Explore action:

- use a valid Open Studio entitlement,
- discover an eligible upcoming session,
- manage an existing Open Studio booking.

### Priority 5 — retained value / re-entry

For paused/expired learners with no nearer action, foreground retained Collection/Journey value and an appropriate route back.

## Path adapters

The Home State Engine should share the same resolver architecture while delegating Path-specific continuation semantics to Path adapters.

### PianoHouse adapter

PianoHouse has the strongest between-session practice loop.

Primary continuation may include:

- current piece,
- current phrase/section,
- listen/reference action,
- assigned/current sheet,
- next checkpoint toward the current level.

The Home experience should make playing the instrument more likely, not maximize time spent inside Piner.

### ArtChitect adapter

ArtChitect continuation should preserve creative agency.

Primary continuation may include:

- current project context,
- visual reference/inspiration,
- recently created work,
- next specialization node/unlock,
- optional continuation prompt where pedagogically appropriate.

Do not translate ArtChitect into homework/task-completion language merely to mimic Piano practice.

### Little Piner adapter

Little Piner Home is primarily Parent-facing because learners are young.

Primary continuation may include:

- this week's theme,
- a newly captured moment/photo,
- a newly earned sticker/milestone,
- next session,
- a gentle parent-child extension prompt only where intentionally designed.

Do not assume a 4–6-year-old learner should independently operate Piner between sessions.

### Multiple active Paths

A Student may have more than one active Path.

The domain must not assume `1 Student = 1 Path`.

When multiple Path continuation candidates exist:

- the engine should select one primary action using stable recency/imminence rules,
- secondary Journey access must allow Path switching,
- Piner should not merge distinct Path progression into one synthetic level.

## Secondary Home modules

Secondary modules support context but should not compete equally with the primary action.

### Next touchpoint

Show the nearest meaningful scheduled/committed physical PINO event for the active Student.

This can include Premium sessions and authenticated Open Studio bookings, clearly distinguished by type.

When the touchpoint is more than 4 hours away under the initial policy, it normally remains secondary. Once it enters the configured promotion window it becomes eligible for Priority 1 promotion.

### Journey snapshot

Show a compact Path-native indication of current location in the journey.

Examples:

- Little Piner grid progress,
- ArtChitect current/unlocked node,
- PianoHouse current level/checkpoint.

This is a teaser into Journey, not the full Journey UI.

### Recent outcome

Show at most one fresh meaningful outcome by default:

- artwork,
- recording,
- photo/moment,
- milestone,
- artifact.

Avoid turning Home into a chronological feed.

### Explore summary

Show available exploration value in human terms.

Examples:

- "3 Open Studio passes to explore",
- "Bring-a-Friend available",
- an already booked upcoming Open Studio session.

Do not collapse exploration entitlement into the Premium learning status.

### Notice

Use sparingly for Parent-readable states such as Trial timing, membership expiry/continuation, data recovery, or service exceptions that genuinely affect the next action.

Notices should not dominate the child-facing experience unless action is required.

## State examples

### Free Student with no booking

Primary: discover/use an eligible Open Studio experience.

Secondary:

- available exploration entitlements,
- recent free artifact if any,
- gentle Premium discovery entry.

No fake Journey progress.

### Free Student with upcoming Open Studio booking

If booking starts within the Founder-configured promotion window, Primary: upcoming booked experience.

If it starts later, keep the booking prominent as next touchpoint while other eligible Free exploration value may remain primary.

Secondary:

- remaining eligible exploration,
- prior free artifact/souvenir.

### Trial PianoHouse Student

Primary: current Piano continuation unless an imminent committed session within the configured promotion window should outrank it.

Secondary:

- current level snapshot,
- next Premium session,
- recent recording/milestone,
- Trial notice parent-readable but visually secondary.

### Active Premium ArtChitect Student

Primary: current project/creative continuation unless a committed physical touchpoint is within the promotion window.

Secondary:

- skill-tree snapshot,
- next session,
- latest artwork,
- Explore entitlement summary.

### Active Premium Little Piner Student

Primary: current weekly moment/theme or newly captured session moment, depending freshness, unless a committed physical touchpoint is within the promotion window.

Secondary:

- Discovery Grid snapshot,
- next session,
- latest sticker/photo,
- Explore summary.

### Expired Premium Student

Primary: retained Collection/Journey value or return-to-PINO action based on recent state.

Secondary:

- prior milestones,
- past artwork/recordings,
- eligible Free/Open Studio exploration,
- Parent-facing Premium continuation CTA.

No destructive reset of learner identity.

## Freshness and interruption rules

Home should feel alive without becoming noisy.

- A new artifact/milestone may temporarily outrank routine continuation.
- Once viewed/acknowledged or after a bounded freshness period, normal continuation regains priority.
- Do not repeatedly promote the same stale item.
- Do not use notification-like urgency unless the underlying event genuinely has a deadline or imminent schedule.

Exact freshness durations are product tuning parameters. Founder-configurable presentation policy may tune them later without changing canonical Student history.

## Parent versus learner presentation

The resolver may produce the same underlying Home Scene while Piner adjusts presentation by age/Path context.

Examples:

- Little Piner copy can speak primarily to Parent.
- PianoHouse and ArtChitect can increasingly address the learner directly while keeping schedule/membership detail parent-legible.

Do not create separate competing Parent and Student data models for the same journey.

## Canonical boundaries

### Core owns

- Parent↔Student authorization,
- Subscription/trial/access state,
- Path relationships,
- bookings and sessions,
- canonical progress,
- canonical artifact/evidence metadata,
- exploration eligibility/claims/entitlements,
- durable learner/world state when modeled,
- Founder-configured Home policy values that affect deterministic resolution.

### Piner owns

- Home scene rendering,
- interaction composition,
- visual hierarchy,
- acknowledged/viewed UI hints where they are purely presentation state,
- responsive/age-appropriate presentation.

### TOS / Founder owns configuration surface

TOS may expose Founder-only configuration for Home policy, including the physical-touchpoint promotion window. TOS is a control surface; canonical policy remains stored/owned by Core.

### Engine placement

The initial implementation may compute parts of the Home Scene in Piner if canonical APIs are not yet complete, but business-rule derivation must not be duplicated or allowed to drift across surfaces.

As Core contracts mature, canonical eligibility and state derivation should come from Core while Piner remains responsible for presentation prioritization.

## UX principles

### One primary thing

Home should usually have one unmistakable primary action.

### Journey before metrics

Do not lead with attendance percentages, lesson counts, raw pass balances, or subscription metadata when a meaningful learner action exists.

### Physical return is success

A digital action is successful when it helps the learner practice/create, understand progress, appreciate an outcome, or return to a relevant physical PINO experience.

### Free is a complete exploration mode

Do not make Free Home look like a disabled Premium page.

### Trial is real experience

Do not make Trial a fake demo journey. Let the learner experience the real Premium loop while entitlement lasts.

### Achievement persists

Past meaningful progress and created/collected outcomes remain visible after Premium access ends, subject to privacy/safety policies.

## Acceptance Criteria

- Home resolves one primary action for a valid active Student whenever a meaningful next action exists.
- Free Home does not display fabricated curriculum progress or a screen dominated by locked Premium cards.
- Trial Premium experiences the real Path journey rather than a separate demo model.
- Active Premium continuation is Path-native: Piano practice, Art creative continuation, Little Piner parent-facing journey/moments.
- A committed physical touchpoint becomes eligible to outrank optional digital continuation when it is within the Founder-configured promotion window.
- The initial approved promotion window is 4 hours before touchpoint start.
- Founder can change the promotion window without changing Piner UI code or canonical Student history.
- Newly meaningful outcomes can temporarily interrupt routine Home priority without permanently displacing it.
- Expired/paused Premium retains past Journey/Collection value rather than resetting the Student.
- A Student with multiple active Paths can preserve separate progression and still receive one primary Home action.
- Exploration entitlement remains distinct from learning entitlement.
- Home does not become the authority for membership, booking eligibility, progress, or entitlement truth.

## Non-goals

- Defining the full Journey UI.
- Defining Portfolio/Collection storage schema.
- Defining the full Pinoria world model.
- Defining billing/payment flows.
- Creating a generic engagement/streak engine.
- Replacing canonical booking/access logic in Core.
- Requiring every Path to produce the same type of between-session action.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/approved/piner-authentication.md`
- `docs/features/current/membership-access-booking.md`
- `docs/features/current/open-studio.md`
- `docs/features/current/running-classes.md`
- `docs/features/current/session-management.md`
