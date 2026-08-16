---
title: Piner Home State Engine
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs: 0007, 0012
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

`Student Context + Membership Context + Path Context + Schedule + Progress + Recent Outcomes + Explore Eligibility → Home Scene`

The engine produces presentation intent such as:

- primary action;
- next physical touchpoint;
- Journey snapshot;
- recent/new outcome;
- Explore opportunity;
- account/recovery notice when necessary.

It must not create new entitlement, progress, booking, membership, or eligibility truth.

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

The exact API shape is implementation work. The semantics in this document are Founder-approved product authority.

## Founder-configurable Home policy

Home prioritization must use explicit product policy rather than hard-coded magic numbers in Piner UI code.

The Founder owns configuration of Home promotion policy. Manager/staff do not tune these values during routine operations.

The initial approved policy is:

- `physicalTouchpointPromotionWindow = 4 hours`

Meaning:

- before the nearest committed physical PINO touchpoint enters the configured window, normal Path continuation may remain primary;
- once that committed touchpoint is within 4 hours of start, it is eligible to outrank optional digital continuation and become the Home primary action;
- the threshold remains Founder-configurable without a Piner UI code rewrite;
- future policy may vary the window by touchpoint type or Path, but the initial baseline is one 4-hour window.

Policy changes affect future Home resolution only. They must not mutate historical Student progress, entitlement, booking, or Achievement state.

## Home modes

Home mode is derived from the Student's current membership/access context.

### FREE_EXPLORE

The Student has no active Premium learning Journey but can participate in Open Studio / Free exploration.

Home should feel complete as an exploration product, not like a Premium dashboard with most cards locked.

Primary emphasis:

- an eligible/next Open Studio experience when Core says another Free participation may proceed;
- an existing confirmed/upcoming Open Studio booking;
- a recently collected free Artifact/souvenir when meaningful;
- a clear but non-hostile path to discover Premium.

Current Free Open Studio eligibility is owned by Core under the active weekly Explore policy. Home must not invent a pass balance or fabricate remaining quantity.

Do not fabricate curriculum progress for Free participation.

### TRIAL_PREMIUM

The Student is temporarily experiencing Premium learning access.

Home should behave primarily like Premium so the learner experiences the actual Journey rather than a demo shell.

The temporary nature of Trial should remain Parent-legible without turning learner Home into a sales page.

Trial progress/Evidence/Achievement created during valid Trial is real Student history. If Trial ends without conversion, retained history follows the achievement-retention doctrine unless superseded by a later approved policy.

### ACTIVE_PREMIUM

The Student has active Premium learning entitlement.

Home should prioritize continuity of the learning Journey and the next physical/digital action that reinforces it.

### PAUSED_PREMIUM

The Student has a known Premium Journey but active learning entitlement is temporarily unavailable/paused.

Home preserves learner identity, past Journey, Collection, and history.

Do not present stale practice/project work as currently assigned unless the underlying learning state explicitly remains active.

Primary action may become:

- review Collection;
- view retained Journey;
- see an already-booked eligible experience;
- Parent-facing membership continuation/recovery where appropriate.

### EXPIRED_PREMIUM

The Student previously had Premium but no longer has active Premium learning entitlement.

Doctrine:

> Access expires. Achievement does not.

Retain and show:

- past Journey history;
- completed milestones;
- artwork;
- recordings;
- collected Artifacts/guardians once canonical;
- intentionally durable evidence/outcomes.

Do not allow new Premium progression unless entitlement is restored.

Home should avoid a punitive locked-screen experience. It should foreground retained value and provide a clear route back to exploration or Premium continuation.

## Candidate action model

Rather than hard-code one giant page per membership state, the engine derives candidate actions and chooses the highest-priority eligible action.

Examples of candidate action types:

- `CONTINUE_PIANO`
- `REVISIT_ART_PROJECT`
- `VIEW_LITTLE_PINER_MOMENT`
- `NEXT_PREMIUM_SESSION`
- `UPCOMING_OPEN_STUDIO_BOOKING`
- `EXPLORE_OPEN_STUDIO`
- `VIEW_NEW_ARTIFACT`
- `VIEW_NEW_MILESTONE`
- `RESUME_MEMBERSHIP`
- `EXPLORE_PREMIUM`
- `VIEW_COLLECTION`

Candidate actions are presentation intents, not new domain commands.

## Priority rules

The engine should use a small number of stable priority classes rather than an unbounded scoring model.

### Priority 0 — blocking/recovery state

Use only when the Student cannot safely/coherently continue without attention.

Examples:

- required profile resolution after authenticated entry;
- invalid/missing active Student context;
- a membership/account condition that blocks an intended member action.

These should be rare and must not turn Home into an operations surface.

### Priority 1 — imminent committed physical experience

If the Student has an upcoming committed booking/session within the Founder-configured promotion window, Home should make that physical commitment highly visible and may promote it to primary.

Initial approved threshold:

- 4 hours before the physical touchpoint starts.

Before that threshold, active Path continuation may remain primary while the upcoming touchpoint stays visible as secondary.

Examples:

- a Premium class beginning within 4 hours;
- an authenticated Open Studio booking beginning within 4 hours.

### Priority 2 — active Path continuation

For active Trial/Premium learning, show the Path-native continuation when one exists.

Examples:

- PianoHouse: continue current phrase/piece/practice step;
- ArtChitect: revisit current project, creative intent, inspiration, or next unlock;
- Little Piner: surface the current theme/moment for the Parent rather than assigning child homework.

### Priority 3 — newly meaningful outcome

A newly added Artifact, milestone, recording, photo, or other meaningful outcome may temporarily become primary when it represents fresh emotional payoff from a recent PINO session.

This should be freshness-bounded so old items do not repeatedly displace current learning.

### Priority 4 — exploration opportunity

If no stronger active-Journey action exists, show a useful Explore action based on canonical state:

- discover an eligible upcoming Open Studio experience when Core says the Student may proceed;
- manage/view an existing authenticated Open Studio booking;
- discover Premium when current Free eligibility is unavailable or the Student is otherwise a fit for re-entry.

Do not represent Explore as a local `passesRemaining` counter unless a future approved Core entitlement model explicitly introduces one.

### Priority 5 — retained value / re-entry

For paused/expired learners with no nearer action, foreground retained Collection/Journey value and an appropriate route back.

## Path adapters

The Home State Engine shares one resolver architecture while delegating Path-specific continuation semantics to Path adapters.

### PianoHouse adapter

PianoHouse has the strongest between-session practice loop.

Primary continuation may include:

- current piece;
- current phrase/section;
- listen/reference action;
- assigned/current sheet;
- next checkpoint toward the current level.

The Home experience should make playing the instrument more likely, not maximize time spent inside Piner.

### ArtChitect adapter

ArtChitect continuation should preserve creative agency.

Primary continuation may include:

- current project context;
- visual reference/inspiration;
- recently created work;
- next specialization node/unlock;
- optional continuation prompt where pedagogically appropriate.

Do not translate ArtChitect into homework/task-completion language merely to mimic Piano practice.

### Little Piner adapter

Little Piner Home is primarily Parent-facing because learners are young.

Primary continuation may include:

- this week's theme;
- a newly captured moment/photo;
- a newly earned sticker/milestone;
- next session;
- a gentle parent-child extension prompt only where intentionally designed.

Do not assume a 4–6-year-old learner should independently operate Piner between sessions.

### Multiple active Paths

A Student may have more than one active Path.

The domain must not assume `1 Student = 1 Path`.

When multiple Path continuation candidates exist:

- choose one primary action using stable recency/imminence rules;
- secondary Journey access must allow Path switching;
- do not merge distinct Path progression into one synthetic level.

## Secondary Home modules

Secondary modules support context but should not compete equally with the primary action.

### Next touchpoint

Show the nearest meaningful scheduled/committed physical PINO event for the active Student.

This can include Premium sessions and authenticated Open Studio bookings, clearly distinguished by type.

When the touchpoint is more than 4 hours away under the initial policy, it normally remains secondary. Once it enters the promotion window it becomes eligible for Priority 1 promotion.

### Journey snapshot

Show a compact Path-native indication of current Journey location.

Examples:

- Little Piner grid/checkpoint progress;
- ArtChitect current/unlocked node;
- PianoHouse current repertoire/level checkpoint.

This is a teaser into Journey, not the full Journey UI.

### Recent outcome

Show at most one fresh meaningful outcome by default:

- artwork;
- recording;
- photo/moment;
- milestone;
- Artifact.

Avoid turning Home into a chronological feed.

### Explore summary

Show exploration state in human terms without inventing a pass ledger.

Examples:

- `Open Studio tuần này còn có thể đăng ký` when Core reports the current Free weekly eligibility is available;
- an already confirmed/upcoming Open Studio booking;
- `Open Studio Free tuần này đã được xác nhận` in an authenticated context when the weekly Free allowance is already consumed;
- future Premium/Bring-a-Friend benefits only when those policies are explicitly approved and represented canonically.

Explore eligibility remains distinct from Premium learning entitlement.

### Notice

Use sparingly for Parent-readable states such as Trial timing, membership expiry/continuation, data recovery, or service exceptions that genuinely affect the next action.

Notices should not dominate the child-facing experience unless action is required.

## State examples

### Free Student with no booking and weekly eligibility available

Primary: discover/use an eligible Open Studio experience.

Secondary:

- current Explore eligibility summary;
- recent free Artifact if any;
- gentle Premium discovery entry.

No fake Journey progress.

### Free Student whose weekly Free Open Studio is already confirmed

Primary depends on proximity:

- if the confirmed booking is within the physical-touchpoint promotion window, prepare for the upcoming experience;
- if it is later, another meaningful Free/retained-value action may remain primary while the booking stays prominent.

Do not offer another Free booking action that Core already knows is ineligible for the current weekly window.

Premium discovery may be shown without hard-coding unapproved Premium Open Studio quantities.

### Trial PianoHouse Student

Primary: current Piano continuation unless an imminent committed session within the promotion window should outrank it.

Secondary:

- current level snapshot;
- next Premium session;
- recent recording/milestone;
- Parent-readable Trial notice.

### Active Premium ArtChitect Student

Primary: current project/creative continuation unless a committed physical touchpoint is within the promotion window.

Secondary:

- Roadmap snapshot;
- next studio/session touchpoint;
- latest artwork;
- canonical Explore summary where relevant.

### Active Premium Little Piner Student

Primary: current weekly moment/theme or newly captured session moment, depending freshness, unless a committed physical touchpoint is within the promotion window.

Secondary:

- discovery/checkpoint snapshot;
- next session;
- latest sticker/photo;
- Explore summary.

### Expired Premium Student

Primary: retained Collection/Journey value or return-to-PINO action based on recent state.

Secondary:

- prior milestones;
- past artwork/recordings;
- eligible Free/Open Studio exploration;
- Parent-facing Premium continuation CTA.

No destructive reset of learner identity.

## Freshness and interruption rules

Home should feel alive without becoming noisy.

- A new Artifact/milestone may temporarily outrank routine continuation.
- Once viewed/acknowledged or after a bounded freshness period, normal continuation regains priority.
- Do not repeatedly promote the same stale item.
- Do not use notification-like urgency unless the underlying event genuinely has a deadline/imminent schedule.

Exact freshness durations are product tuning parameters. Founder-configurable presentation policy may tune them later without changing canonical Student history.

## Parent versus learner presentation

The resolver may produce the same underlying Home Scene while Piner adjusts presentation by age/Path context.

Examples:

- Little Piner copy can speak primarily to Parent;
- PianoHouse and ArtChitect can increasingly address the learner directly while keeping schedule/membership detail Parent-legible.

Do not create separate competing Parent and Student data models for the same Journey.

## Canonical boundaries

### Core owns

- Parent↔Student authorization;
- Subscription/Trial/access state;
- Path relationships;
- bookings and Sessions;
- canonical progress;
- canonical Artifact/Evidence metadata;
- Open Studio/Explore eligibility and claims;
- durable learner/world state when modeled;
- Founder-configured Home policy values that affect deterministic resolution.

### Piner owns

- Home Scene rendering;
- interaction composition;
- visual hierarchy;
- acknowledged/viewed UI hints where purely presentation state;
- responsive/age-appropriate presentation.

### TOS / Founder owns configuration surface

TOS may expose Founder-only configuration for Home policy, including the physical-touchpoint promotion window. TOS is a control surface; canonical policy remains owned/stored by Core.

### Engine placement

Initial implementation may compute parts of the Home Scene in Piner if canonical APIs are incomplete, but business-rule derivation must not be duplicated or allowed to drift across surfaces.

As Core contracts mature, canonical eligibility/state derivation should come from Core while Piner remains responsible for presentation prioritization.

## UX principles

### One primary thing

Home should usually have one unmistakable primary action.

### Journey before metrics

Do not lead with attendance percentages, lesson counts, raw entitlement counters, or subscription metadata when a meaningful learner action exists.

### Physical return is success

A digital action succeeds when it helps the learner practice/create, understand progress, appreciate an outcome, or return to a relevant physical PINO experience.

### Free is a complete exploration mode

Do not make Free Home look like a disabled Premium page.

### Trial is real experience

Do not make Trial a fake demo Journey. Let the learner experience the real Premium loop while entitlement lasts.

### Achievement persists

Past meaningful progress and created/collected outcomes remain visible after Premium access ends, subject to privacy/safety policy.

## Acceptance Criteria

- Home resolves one primary action for a valid active Student whenever a meaningful next action exists.
- Free Home does not display fabricated curriculum progress or a screen dominated by locked Premium cards.
- Free Home does not invent a multi-pass balance that conflicts with Core's current weekly Explore policy.
- Trial Premium experiences the real Path Journey rather than a separate demo model.
- Active Premium continuation is Path-native: Piano practice, Art creative continuation, Little Piner Parent-facing Journey/moments.
- A committed physical touchpoint becomes eligible to outrank optional digital continuation within the Founder-configured promotion window.
- The initial approved promotion window is 4 hours before touchpoint start.
- Founder can change the promotion window without changing Piner UI code or canonical Student history.
- Newly meaningful outcomes can temporarily interrupt routine Home priority without permanently displacing it.
- Expired/paused Premium retains past Journey/Collection value rather than resetting the Student.
- A Student with multiple active Paths can preserve separate progression and still receive one primary Home action.
- Explore eligibility remains distinct from learning entitlement.
- Home does not become the authority for membership, booking eligibility, progress, or entitlement truth.

## Non-goals

- Defining the full Journey UI.
- Defining Collection storage schema.
- Defining the full Pinoria world model.
- Defining billing/payment flows.
- Creating a generic engagement/streak engine.
- Replacing canonical booking/access logic in Core.
- Creating a separate frontend Open Studio pass ledger.
- Requiring every Path to produce the same type of between-session action.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/approved/piner-authentication.md`
- `docs/features/approved/open-studio-guest-eligibility.md`
- `docs/features/current/membership-access-booking.md`
- `docs/features/current/open-studio.md`
- `docs/features/current/running-classes.md`
- `docs/features/current/session-management.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0012 — Open Studio guest eligibility privacy exception.
