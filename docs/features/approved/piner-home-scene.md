---
title: Piner Home Scene
feature_id: piner-home-scene
feature_kind: EXPERIENCE_SLICE
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved future Piner Home projection and prioritization contract
surfaces: piner, pino-core, pino-team-os
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md
code_modules:
---

# Piner Home Scene

> Greenfield rebaseline: Home composition remains approved, but commercial and participation state now comes from `recurring-learning-commercial-spine`, `participation-attendance-visit-diary`, and `open-studio-plg`, not superseded Trial/Experience or member-session-access behavior.

## Intent

Define a deterministic, read-oriented Home projection that answers one question for the active Student:

> What is the most meaningful thing to do or notice next?

Home is not a generic dashboard and is not a new source of Membership, Session, Booking, Journey, Collection, Practice, Attendance, or Achievement truth.

## Boundary

Conceptually:

`authorized Student + Membership continuity + Session/Booking + Journey + learner-visible outcomes + Explore -> Home Scene`

A Home Scene may contain:

- one primary action;
- next physical touchpoint;
- Journey snapshot;
- recent meaningful outcome;
- Explore/return opportunity;
- recovery/account notice;
- retained-value/re-entry context.

It does not create or mutate entitlement, progress, Booking, Attendance, Collection, Achievement, or Session state.

## One-primary-action doctrine

A resolved Home Scene has **at most one primary action**.

Secondary modules may remain visible, but Home must not present a stack of equal-priority dashboard cards and force the Parent/learner to infer what matters most.

The resolver is deterministic for the same canonical facts, approved policy version, and evaluation time.

## Approved priority order

### Priority 0 — blocking/recovery

Only conditions that prevent safe/coherent member continuation outrank everything else.

Examples:

- member session requires re-authentication;
- active Student is no longer authorized;
- authenticated account/profile resolution must complete before private learner state can continue.

Staff-operational exceptions do not belong on learner Home.

### Priority 1 — imminent confirmed physical touchpoint

A confirmed/committed PINO physical experience becomes eligible to be Home primary when it begins within **4 hours**.

Approved v1 policy:

- one shared 4-hour promotion window for Open Studio and regular Premium learning Sessions;
- no separate Path/session-family windows in v1;
- only confirmed/committed state may be promoted as an imminent visit;
- `PENDING` may remain secondary but must never render as confirmed commitment.

The 4-hour value is presentation policy. It does not change Booking, capacity, Attendance, or Membership truth.

### Priority 2 — fresh meaningful learner outcome

A newly meaningful learner-facing outcome may temporarily outrank routine Path continuation for **24 hours after the owning domain publishes/curates the outcome as learner-visible**.

Examples:

- curated artwork;
- published recording/performance outcome;
- Achievement/milestone;
- intentionally learner-visible meaningful session moment.

Rules:

- freshness starts from the owning-domain learner-visible publication/curation time, not raw Evidence upload time or client render time;
- Home never auto-curates Evidence merely to create freshness;
- after the 24-hour freshness window, ordinary Path continuation regains priority unless a stronger condition exists.

### Founder-approved F0 scope reduction — 2026-08-29

To unblock the first production-shaped Piner loop without fabricating learner outcomes, Founder approved deferring Priority 2 from the F0 resolver implementation.

- The canonical full priority order remains `0 -> 1 -> 2 -> 3 -> 4 -> 5`.
- F0 registers only Priorities `0, 1, 3, 4, 5`.
- Priority 2 has no F0 source adapter and is not treated as an unavailable dependency.
- F0 must not read raw Evidence/Classroom Diary/Attendance and reinterpret it as a fresh learner outcome.
- `recentOutcome` remains null in the F0 Home DTO.
- A later learner-visible outcome/Collection owner may add Priority 2 under a separate governed adapter handoff without changing the surrounding resolver architecture.

### Priority 3 — active Path continuation

When active learning access and canonical Journey/Practice state provide a meaningful continuation, Home surfaces Path-native behavior.

Examples:

- PianoHouse: current repertoire phrase/resource/practice step;
- ArtChitect: current project context, intent, inspiration, or next meaningful unlock;
- Little Piner: Parent-facing theme, checkpoint, moment, or designed parent-child extension rather than fabricated screen homework.

Home must not force all Paths into one generic task/completion model.

### Priority 4 — Explore / return opportunity

When no stronger active-learning action applies, Home may surface an eligible discovery/return opportunity derived from canonical Explore/member-session-access state.

Home must not invent `passesRemaining`, weekly eligibility, capacity, or Session access locally.

### Priority 5 — retained value / re-entry

For ended or paused Premium-learning access with no stronger action, Home may foreground retained Journey/Thành quả and a truthful route to resume/re-enter/explore.

Ended/paused Home should not become a punitive wall of locks when meaningful owned history remains available under the owning feature's access contract.

## Home modes

Home may use derived presentation modes, but they are projections over canonical Membership state rather than a competing state machine.

Approved conceptual modes include:

- exploration / no active Premium learning;
- temporary Premium Experience active;
- paid Premium active;
- paid Premium paused;
- Experience ended;
- paid Premium ended;
- resumed/re-entered Premium.

Exact enum/key naming is implementation vocabulary. `membership-continuity` remains authority for lifecycle/provenance.

## Path-native adapters

### PianoHouse

Home may surface current piece, phrase/page, listening/reference material, current Practice Resource, or next canonical checkpoint.

The product objective is to make meaningful instrument practice easier, not maximize app time.

### ArtChitect

Home may surface current project/specialization context, creative intent, reference/inspiration, or next meaningful unlock where canonical.

Do not turn visual-art learning into generic homework solely to populate Home.

### Little Piner

Home may primarily serve the Parent with current theme, meaningful moment/photo, checkpoint context, or intentionally designed parent-child extension.

Do not invent screen-based homework because another Path has a digital practice loop.

## Physical touchpoint semantics

Home consumes canonical Session/Booking state.

- `CONFIRMED`/committed future experiences may be promoted within the approved 4-hour window;
- `PENDING` may appear as waiting-for-confirmation secondary state;
- cancelled/rejected states may appear briefly for clarity/history but must not remain primary after the outcome is understood;
- Attendance is downstream operational truth and is never inferred from Booking confirmation.

## Recent-outcome semantics

Home may surface a recent outcome only when the owning domain says that outcome exists and is learner-visible.

Home does not:

- auto-curate raw Evidence into Collection;
- convert Practice submission into Achievement;
- infer curriculum milestone from UI activity;
- create learner objects solely to fill a Home card.

## Access Control

Home is a member read projection.

### Parent/member trust boundary

- `member-authentication` must establish an authenticated Parent and currently authorized active Student before Home resolves private learner state;
- server/read boundary revalidates current Student authorization; cached client Student choice is insufficient;
- Home returns only member-visible projections and excludes staff-only Evidence notes, operational tasks, audit data, workforce data, or other private internal state;
- any deep-linked action re-authorizes in the owning feature. Home visibility never grants mutation permission.

### TOS administration

Routine Home resolution has no staff mutation workflow in v1.

If Home priority policy is later exposed through Founder Policy Center, the Piner/Home owner must define a separate permission key, target/scope, validation, effective-time behavior, audit, and impact-preview contract before implementation. No permission is invented here merely to approve the read projection.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity — COMPLETE

- Home Scene is a read/presentation composition capability, not the owner of underlying business entities.
- Canonical IDs come from owning domains: Student, Session/Booking, Membership, Journey, Collection/Achievement, Practice Resource, Explore/member-session-access.
- Home may return stable action/target references but does not create parallel canonical IDs.
- Exact implementation placement (Core read module versus Piner application composition) is technical-readiness work; ownership of source facts is closed.

### F2. Access Control, Actor Context, and Trust Zone — COMPLETE

- Home resolves only under validated member session + currently authorized Student.
- Server-side authorization is required; cached UI context is not sufficient.
- Member-visible data only.
- Deep-linked owning actions authorize again.
- No staff/admin mutation is part of Home v1.

### F3. Lifecycle and Time — COMPLETE

Home evaluates at an explicit `now` and distinguishes:

- confirmed physical start time;
- Membership effective state including Pause/end/re-entry;
- learner-visible outcome publication/curation time;
- Journey/current-context time where relevant.

Approved v1 policy:

- physical touchpoint promotion window = 4 hours;
- one shared window for Open Studio and regular Premium Sessions;
- fresh-outcome priority window = 24 hours from learner-visible publication/curation.

Time comparisons use canonical timestamps and owning-domain local-time semantics rather than formatted UI strings.

### F4. Mutation Safety, Idempotency, and Concurrency — COMPLETE at product-contract level

Home resolver is read-only.

- resolving Home never mutates Booking, Journey, Collection, Membership, Attendance, or “last seen” business truth;
- action execution delegates to owning-domain commands with their own idempotency/concurrency contracts;
- stale cache never grants authorization or overrides current canonical state;
- if caching is introduced, staleness must be bounded so ended access/cancelled Booking is not represented as executable truth.

No Home transaction exists merely to choose a card.

### F5. Audit and Change Provenance — COMPLETE

Home resolution itself creates no business audit event.

- underlying domain mutations retain their own audit semantics;
- later Home-policy changes, if governed through Policy Center, must preserve policy provenance there;
- impressions/clicks, if added, are telemetry rather than canonical learner progress/audit.

### F6. Policy, Configuration, and Decision Ownership — COMPLETE

#### INVARIANT

- Home is derived, not canonical learner/business state;
- at most one primary action;
- blocking/recovery outranks normal engagement;
- pending physical state is distinct from confirmed commitment;
- Path-native continuation is preserved;
- Home does not create entitlement/progress/Collection truth;
- retained learner value remains available when owning-domain access permits it.

#### POLICY

Approved Piner/Home v1 presentation policy:

- physical-touchpoint promotion = 4 hours;
- same window for Open Studio and regular Premium Sessions;
- learner-visible fresh outcome may outrank Path continuation for 24 hours after publication/curation;
- after freshness expires, Path continuation outranks that old outcome;
- deterministic tie-breakers inside one priority class remain technical-readiness detail and must not change business truth.

These policies affect presentation priority only.

#### OPERATIONAL_DECISION

No routine staff choice manually selects a learner's Home primary card.

#### DEPLOYMENT_CONFIG

Cache TTLs, endpoints, bindings, logging levels, and deployment environment values are not Home business policy.

### F7. Errors, Observability, and Operational Failure — COMPLETE at product-contract level

Technical implementation must distinguish at least:

- invalid/expired member session;
- active Student no longer authorized;
- primary required dependency unavailable;
- secondary module unavailable;
- stale/read-model version mismatch;
- malformed/inconsistent canonical data.

Requirements:

- correlation/request ID across composed reads;
- private diagnostics identify failed dependency without leaking internal staff/private data;
- fallback never fabricates eligibility, Membership, Journey, Booking, or learner outcomes;
- if a safe primary action cannot be determined, return a bounded neutral/recovery scene rather than guessing.

## UX implications

- Home begins with one obvious next action.
- Next confirmed physical touchpoint remains visible before it enters the 4-hour primary window.
- Pending Booking wording stays distinct from confirmed visit wording.
- A fresh learner-owned outcome can briefly take center stage for 24 hours.
- Student switching recomputes the whole Home scene; sibling summaries never merge.
- Schedule/access/recovery information remains Parent-legible even when the learner layer is playful.
- No streaks, chores, notification pressure, or gamification is introduced solely to increase app opens.

## Acceptance Criteria

- Home resolves only from authorized current Student + canonical domain facts.
- Home persists no competing Membership/Journey/Booking/Collection state.
- At most one primary action is returned.
- Blocking/recovery outranks ordinary engagement when member context is unsafe/incomplete.
- Pending Booking never renders as confirmed commitment.
- Confirmed Open Studio/Premium physical touchpoints may become primary only inside the shared 4-hour window.
- Learner-visible fresh outcomes may outrank Path continuation for 24 hours after publication/curation.
- After 24 hours, old outcomes do not continue to outrank active Path continuation merely due to frontend timestamp/state.
- Path continuation remains Path-native.
- Home never auto-curates Evidence or invents pass/eligibility balances.
- Paused/ended Home may foreground retained value without deleting learner history.
- Student switch produces no sibling leakage.
- Home resolution performs no business mutation.

## Non-goals

- Generic reporting dashboard.
- Universal learner task engine.
- Ownership of Membership, Booking, Session, Journey, Collection, Practice, or Explore eligibility.
- Staff operations/evidence queues.
- Gamification/streak systems for engagement alone.
- Persisting a second canonical Home state machine.

## Technical Readiness

The reduced F0 read slice is **handoff-ready** under `piner-home-scene-f0-read-runtime-handoff-v1.md`. The full Home model still retains deferred Priority 2 until its owning learner-visible outcome contract is implemented.

Technical readiness must define:

- composition boundary and typed Home Scene/candidate/action contracts;
- owning-domain read interfaces;
- deterministic tie-break rules;
- policy representation/effective-time/version semantics if configurable later;
- caching/degraded-mode behavior;
- authorization/dependency checks;
- cross-domain test fixtures including Experience, Premium, Pause, ended/re-entry, Booking states, fresh outcomes, and multiple Students.

No legacy V1-V23 DOM/MutationObserver/prototype resolver code becomes canonical runtime authority by copy/paste.

## Related

- `membership-continuity.md`
- `member-authentication.md`
- `../proposals/piner-member-experience.md`
- `../current/membership-access-booking.md`
- `../current/session-management.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `../../platform-foundations.md`
