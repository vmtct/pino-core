---
title: Piner Home Scene
feature_id: piner-home-scene
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; not implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs:
code_modules:
---

# Piner Home Scene

## Intent

Define a deterministic, read-oriented Home projection that answers one question for the active Student:

> What is the most meaningful thing to do or notice next?

Home is not a generic reporting dashboard and is not a new source of membership, learning, booking, schedule, or Collection truth.

The legacy Piner Home State Engine contains useful product findings. This proposal reconciles those findings into the current Platform Foundations model without promoting old prototype state or magic constants into canonical runtime authority.

## Boundary

Conceptually:

`authorized Student + Membership continuity + Session/Booking + Journey + recent outcomes + Explore -> Home Scene`

Home Scene may return presentation intent such as:

- one primary action;
- next physical touchpoint;
- Journey snapshot;
- recent meaningful outcome;
- Explore opportunity;
- recovery/account notice when necessary.

It does not create entitlement, progress, Booking, Attendance, Achievement, Collection, or Session state.

The exact API DTO is technical-readiness work.

## Proposed Home contract

A Home Scene should contain at most one primary action and a bounded number of secondary modules.

Conceptual fields may include:

- active Student identity/context;
- derived Home mode;
- primary action intent;
- next committed physical touchpoint;
- Journey summary;
- recent outcome summary;
- Explore summary;
- recovery/notice state.

The resolver should be deterministic for the same canonical facts, policy version, and evaluation time.

## Proposed priority classes

### Priority 0 — blocking/recovery

Only conditions that prevent safe/coherent member continuation should outrank everything else.

Examples:

- member session requires re-authentication;
- active Student context is no longer authorized;
- authenticated account/profile resolution requires action before private learner state can continue.

Operational staff exceptions do not belong on learner Home.

### Priority 1 — imminent committed physical touchpoint

A confirmed/committed future PINO experience may become primary when it enters a configured promotion window.

Examples:

- confirmed Premium learning Session;
- confirmed Open Studio Booking.

A pending Booking may remain visible as a secondary status but should not be presented as though the visit is already confirmed.

Legacy Piner evidence used a **4-hour** promotion window. Under current governance, that value is a candidate Home policy and is not yet canonical future authority.

### Priority 2 — active Path continuation

When active learning access and canonical Path state provide a meaningful continuation, Home should surface Path-native behavior.

Examples:

- PianoHouse: continue current repertoire phrase/resource/practice step;
- ArtChitect: revisit current project context, intent, inspiration, or next unlock;
- Little Piner: Parent-facing theme, moment, or extension rather than fabricated child homework.

Home must not force every Path into the same homework model.

### Priority 3 — fresh meaningful outcome

A newly meaningful learner-owned result may temporarily outrank routine continuation when it provides strong emotional/learning payoff.

Examples:

- newly curated artwork;
- recording/performance outcome;
- milestone/Achievement;
- meaningful recent session moment.

The freshness rule must be bounded and policy-defined rather than an untracked frontend timestamp heuristic.

### Priority 4 — exploration/return opportunity

When no stronger active-Journey action applies, Home may surface an eligible physical return/discovery opportunity from canonical Explore/session-access state.

Home must not invent `passesRemaining`, quotas, or Session eligibility locally.

### Priority 5 — retained value / re-entry

For ended/inactive Premium-learning access with no nearer action, Home may foreground retained Journey/Thành quả and a truthful route back to exploration or Premium.

The screen should not become a punitive wall of locks when meaningful owned history exists.

## Home modes

Home may use a derived presentation mode to simplify rendering, but that mode must be a projection over canonical state rather than a competing membership state machine.

Candidate modes from legacy evidence include:

- exploration/no active Premium learning;
- temporary Premium Experience active;
- paid Premium active;
- paid Premium paused, if that lifecycle is approved;
- ended Premium learning;
- re-entered active Premium.

Exact mode keys are implementation vocabulary. `membership-continuity` remains authority for lifecycle provenance.

## Path-native adapters

A shared Home resolver should not erase differences among Paths.

### PianoHouse

Strongest between-session practice loop. Candidate continuation may include current piece, phrase/page, listen/reference, current Practice Resource, or next canonical checkpoint.

The objective is to make playing the instrument more likely, not maximize app time.

### ArtChitect

Continuation should preserve creative agency and may show current project context, reference/inspiration, current specialization, or next meaningful unlock where canonical.

Do not turn visual-art learning into generic task completion solely to populate Home.

### Little Piner

For younger learners, Home may primarily serve the Parent with current theme, meaningful moment/photo, checkpoint context, or intentionally designed parent-child extension.

Do not invent screen-based homework because other Paths have digital practice.

## Physical touchpoint semantics

Home consumes canonical Session/Booking state.

- `CONFIRMED`/committed physical experiences may be promoted when timing policy allows;
- `PENDING` may appear as waiting-for-confirmation secondary state;
- cancelled/rejected states may appear briefly for clarity/history but should not remain primary after the outcome is understood;
- Attendance remains downstream operational truth and is not inferred from confirmation.

## Recent-outcome semantics

Home may surface a recent learner-facing outcome only when the owning domain says the outcome exists/is visible.

Home does not:

- auto-curate raw Evidence into Collection;
- convert a practice submission into Achievement;
- infer a milestone from UI activity;
- create durable learner objects merely to fill a card.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Home Scene is a presentation/read-model capability, not an owner of underlying domain entities.
- Canonical IDs come from owning Core domains: Student, Session/Booking, Journey, Collection/Achievement, Practice Resource, etc.
- The Home resolver may return stable action/target references but must not create parallel IDs for canonical learner facts.
- Exact ownership of the resolver implementation (Piner application composition versus a Core presentation/read module) requires technical review; business facts remain in their owning modules either way.

### F2. Access Control, Actor Context, and Trust Zone

- Home resolves only after `member-authentication` establishes an authenticated Parent and authorized active Student.
- The server/read boundary must validate current Student authorization; cached client Student choice is insufficient.
- Home returns only member-visible projections. Staff-only Evidence notes, operational tasks, audit data, or workforce state are excluded.
- Any deep-linked action still re-authorizes in the owning feature; Home visibility never grants mutation permission.

Explicit deny/degraded cases include invalid member session, unauthorized active Student, and unavailable required domain read dependencies.

### F3. Lifecycle and Time

Home is evaluated at an explicit “now” and must distinguish:

- committed physical start time;
- membership/access effective time;
- freshness of learner outcomes;
- Journey/current-context time where relevant.

Time comparisons should use canonical event timestamps and Center/local-time semantics where a domain defines local calendar behavior. Do not compare formatted UI strings.

The legacy 4-hour promotion window and any outcome-freshness window are candidate policies, not hard-coded frontend semantics.

### F4. Mutation Safety, Idempotency, and Concurrency

The resolver itself should be read-only.

- resolving Home must not mutate Booking, Journey, Collection, membership, or “last seen” business truth merely to choose a card;
- stale caches must not authorize actions or override current canonical state;
- action execution delegates to owning-domain commands with their own idempotency/concurrency contracts;
- if Home caching is introduced, invalidation/staleness must be bounded so an ended entitlement or cancelled Booking is not represented as executable truth.

No separate Home transaction is required solely for deterministic read composition.

### F5. Audit and Change Provenance

Home resolution itself does not require business audit events.

Material policy changes that affect prioritization must retain provenance in the owning policy contract. Underlying Booking, membership, Journey, Collection, and other mutations retain their own audit semantics.

Analytics of card impressions/clicks, if later added, are telemetry and must not be confused with canonical audit or learner progress.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- Home is a derived scene, not canonical learner/business state;
- at most one primary action is presented;
- blocking/recovery outranks normal engagement when continuation is unsafe;
- confirmed/committed physical state is distinct from pending state;
- Path-native continuation is preserved rather than normalized into generic homework;
- Home does not create entitlement/progress/Collection truth;
- retained learner value is not deleted/hidden merely because access ended when owning domains still expose it.

#### `POLICY`

Candidate Piner/Home-owned policy values requiring Founder review:

- physical-touchpoint promotion window (legacy evidence: **4 hours**);
- freshness window/priority for newly meaningful outcomes;
- deterministic tie-breakers when multiple same-priority candidates are valid;
- whether certain touchpoint types/Paths use different promotion windows in future.

These policies govern presentation priority only. They never change Booking, attendance, membership, or Journey history.

If surfaced through Policy Center, the Home/Piner owner defines payload validation, targets, composition, effective-time behavior, and impact preview semantics.

#### `OPERATIONAL_DECISION`

None should be required for routine Home resolution. Staff manually choosing a learner's Home card is not part of the proposed architecture.

#### `DEPLOYMENT_CONFIG`

Cache TTLs, service endpoints, bindings, logging levels, and deployment environment values are not Home business policy.

### F7. Errors, Observability, and Operational Failure

Home should degrade intentionally when one secondary dependency is unavailable rather than turning every partial read failure into a blank screen.

Technical readiness must classify:

- invalid/expired member context;
- active Student no longer authorized;
- primary required dependency unavailable;
- secondary module unavailable;
- stale/read-model version mismatch;
- malformed/inconsistent canonical data requiring operational attention.

Requirements:

- correlation/request ID across composed reads;
- private diagnostics identify failed dependency/domain without leaking staff/private data to the family;
- fallback behavior must not fabricate eligibility, membership, Journey, or Booking state;
- if canonical state cannot safely determine an action, return a bounded neutral/recovery scene rather than guessing.

## UX Implications

- Home starts with one obvious meaningful next action, not a stack of equal dashboard cards.
- Next physical touchpoint remains visible even before it becomes primary.
- Pending Booking wording stays visibly distinct from confirmed visit wording.
- Student switching recomputes the whole Home scene; sibling summaries are never merged.
- The learner layer may be playful, but schedule/access/recovery information remains Parent-legible.
- No streaks, chores, notification pressure, or gamification is added solely to increase app opens.

## Founder Review / Decisions Required

Before approval, resolve the smallest presentation-policy choices:

1. Confirm, change, or reject the legacy **4-hour** physical-touchpoint promotion window.
2. Should all confirmed physical touchpoints share one promotion window in v1, or should Open Studio versus regular Premium Session differ?
3. Define a simple freshness rule for newly meaningful outcomes: whether they may outrank active Path continuation and for how long.
4. Confirm whether `PAUSED_PREMIUM` is needed in Home v1 or should remain deferred until `membership-continuity` approves a pause lifecycle.

The priority-class architecture and one-primary-action doctrine can remain stable independently of the numeric policy values.

## Acceptance Criteria

- Home resolves from authorized current Student + canonical domain facts and does not persist competing business truth.
- One scene contains at most one primary action.
- Blocking/recovery state outranks ordinary engagement when member context is unsafe/incomplete.
- Pending Booking never renders as confirmed physical commitment.
- Confirmed imminent physical touchpoints can outrank optional digital continuation according to approved Home policy.
- Active Path continuation remains Path-native.
- Newly surfaced outcome requires an owning-domain learner-visible outcome; Home never auto-curates Evidence.
- Explore actions consume canonical eligibility/session-access results and do not invent pass balances.
- Ended-access Home may foreground retained value/re-entry without deleting historical learner state.
- Student switch recomputes all learner-specific content without sibling leakage.
- Home resolution does not mutate Journey, Booking, Collection, membership, or Attendance.

## Non-goals

- A generic dashboard/reporting system.
- A universal learner task engine.
- Ownership of Membership, Booking, Session, Journey, Collection, Practice, or Explore eligibility.
- Staff operations or evidence queues.
- Gamification/streak systems designed only for engagement.
- Persisting “Home state” as a second canonical learner state machine.

## Technical Readiness

Not ready. After Founder review, technical readiness must decide the composition boundary, typed candidate/action/read-model contract, dependency interfaces, policy owner/definition, caching/degraded-mode rules, deterministic tie-break tests, and cross-domain test fixtures.

No legacy V1-V23 DOM/prototype resolver code should become canonical runtime authority by copy/paste.

## Related

- `piner-member-experience.md`
- `membership-continuity.md`
- `../approved/member-authentication.md`
- `../current/membership-access-booking.md`
- `../current/session-management.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `../../platform-foundations.md`

## Registry update requirement

Register as `piner-home-scene` with `PROPOSAL_ONLY` readiness until Founder review and technical readiness are complete.
