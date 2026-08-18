---
title: Membership Continuity
feature_id: membership-continuity
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; not implementation authority
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: docs/adr/0007-membership-access-booking.md
code_modules:
---

# Membership Continuity

## Intent

Define how one canonical Student keeps one continuous learner history while commercial/access state changes across exploration, temporary Premium experience, paid Premium, ended access, and later re-entry.

This feature owns **membership/access provenance and continuity semantics**, not learner Journey progression, Collection curation, Practice access rules, Open Studio/Session access decisions, billing, or UI copy storage.

The core product finding from the legacy Piner work is preserved as proposal evidence:

> Access can end. Learner identity and vested history continue.

## Boundary

Membership Continuity answers:

- what current learning-access state applies to the Student;
- why a previous Premium-learning period ended;
- whether a later activation is continuation/re-entry rather than a new learner;
- what lifecycle provenance downstream projections may use.

It does **not** decide:

- whether a particular physical Session may be booked;
- Open Studio weekly claim/capacity rules;
- Practice Resource family/page entitlement;
- Journey level/progress mutations;
- which Evidence becomes Collection;
- pricing, payment, invoice, refund, or checkout behavior.

Those features consume canonical continuity/access state through explicit contracts.

## Proposed continuity model

### Student identity remains stable

A membership/subscription/access period is not the identity of a learner.

- re-entry never creates a replacement Student for product convenience;
- Journey, Achievement, Assessment, Collection, Artifact, attendance, and other durable learner history attach to canonical Student/domain identities rather than `subscriptionId`;
- new commercial/access records may be created over time without copying historical learner state into duplicates.

### Temporary Premium experience

The pre-Governance Piner work called this `Trial Premium`. The newer Founder-facing vocabulary is `Trải nghiệm`.

Internally, existing domain names such as Trial may remain until a separately governed domain rename is justified. Presentation language is not the state-machine key.

While a temporary Premium experience is active, downstream learning features may treat it as genuine Premium learning access according to their own governed rules. Valid learner outcomes created during that access are real history rather than disposable demo state.

### Experience-origin ended access

A Student whose temporary Premium experience ends without conversion has distinct provenance from a Student whose paid Premium period later ends.

Proposed downstream presentation concept:

`Trải nghiệm đã kết thúc`

The exact internal state/entity naming remains technical/domain work.

### Paid Premium attrition

A Student who previously had paid Premium and is no longer continuing it retains separate lifecycle provenance.

Proposed Parent-facing concept:

`Premium đã kết thúc`

Do not label paid-Premium attrition as an ended Experience merely because both cases currently result in no active Premium-learning access.

### Re-entry / resumed Premium

A Student may later regain Premium learning access from either ended provenance.

Re-entry:

- uses the same Student identity;
- preserves existing Path/Journey state according to Journey semantics;
- preserves vested Achievement/Collection/Artifact history;
- does not duplicate historical outcomes;
- does not retroactively complete future progress;
- resumes future access according to the new active entitlement and the owning-domain rules.

## Access result versus provenance

A broad projection such as “Premium learning inactive” may be shared by multiple lifecycle histories, but canonical state must preserve enough provenance to distinguish at least:

- never had Premium learning access;
- temporary Experience active;
- temporary Experience ended without conversion;
- paid Premium active;
- paid Premium ended/not continued;
- Premium resumed/re-entered.

Do not infer provenance only from a generic current access flag.

## Durable learner-history doctrine

Membership Continuity does not itself own Achievement/Collection/Journey records, but it establishes a cross-domain invariant:

- ending current access must not delete or reset vested historical learner state merely because the commercial period ended;
- whether a particular representation remains viewable/usable is decided by the owning feature's approved retention/access contract;
- “historically earned/owned” and “future gated content” must remain distinguishable.

This avoids one subscription record becoming an accidental ownership boundary for the Student's learning history.

## Current-state evidence and unresolved policy

Current reconstructed Identity/Trial behavior creates one immutable automatic Student Trial after first eligible attendance, beginning on the PINO-local attendance date and ending 14 calendar days later.

That is current behavior evidence. This proposal does **not yet elevate 14 days or the automatic trigger into future Membership Continuity policy**.

The legacy Piner product also assumed active Trial/Experience behaves like real Premium learning access and that ended Experience versus paid Attrition remain distinct. Those are useful product findings but remain proposal content until Founder review closes the policy questions below.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Canonical owner: Membership/Access capability in `pino-core`; exact module/entity evolution must be reconciled with current Membership/Subscription/Trial persistence.
- Canonical identity: Student remains the learner continuity identity; access/subscription/trial records are commercial/access records, not learner identity.
- External/payment/vendor IDs remain mappings only.
- Downstream contracts: Journey, Collection, Practice, Piner Home, Explore/member-session access, analytics.
- Gap: exact canonical lifecycle/provenance representation must be designed from current main rather than copied from the legacy prototype.

### F2. Access Control, Actor Context, and Trust Zone

Actors may include:

- authenticated Parent reading the authorized Student's membership context;
- authorized TOS actors performing separately governed commercial/operational changes;
- system processes applying approved effective-time lifecycle rules.

Requirements:

- Piner reads only the active authorized Student's state;
- protected staff/founder mutations require canonical TOS Access permissions/scopes/context;
- Parent/member surfaces cannot mutate paid membership lifecycle merely by posting a desired state;
- server-side ownership is derived from the member session, not caller-supplied Student/subscription IDs.

Exact mutation permissions remain part of the future commercial/membership handoff.

### F3. Lifecycle and Time

The feature needs an explicit lifecycle separating current access result from historical provenance.

Time dimensions may include:

- access effective start/end;
- Experience start/end;
- paid Premium period start/end;
- conversion/re-entry effective time;
- record/audit time.

Current automatic Trial uses PINO-local calendar semantics. Future Experience duration/trigger/effective-time semantics require Founder policy approval rather than implicit reuse.

Historical lifecycle events must remain reconstructable; ending/re-entry must not rewrite the past into one current flag.

### F4. Mutation Safety, Idempotency, and Concurrency

Required invariants include:

- one lifecycle command/retry must not create duplicate active periods or duplicate learner outcomes;
- conversion/re-entry must not duplicate Student/Journey/Collection identity;
- concurrent renewal/end/activation commands need an explicit consistency rule;
- current access and provenance/audit changes must not diverge through multi-step best-effort writes;
- downstream features must not infer access by racing independently over stale client state.

Exact D1 transaction, uniqueness, revision, and command-idempotency contracts remain technical readiness work.

### F5. Audit and Change Provenance

Material lifecycle changes should preserve:

- actor/system source;
- prior and resulting membership/access state;
- effective time;
- commercial/access period identity where relevant;
- reason/source for end, conversion, or re-entry where approved;
- immutable audit event in the same protected mutation boundary where required.

Routine derived read-model projection does not create new audit events.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- Student identity is not Subscription/Trial identity;
- ended access does not erase or duplicate vested learner history;
- Experience-ended and paid-Premium-ended provenance remain distinguishable;
- re-entry continues the same Student;
- downstream features own their own progress/retention/access semantics and consume Membership state rather than storing competing lifecycle truth.

#### `POLICY`

Candidate Membership-owned policies requiring Founder review include:

- temporary Experience duration (current evidence: 14 calendar days);
- Experience activation trigger/eligibility;
- conversion timing/effective semantics;
- paid Premium end/pause/grace behavior where business-configurable;
- any re-entry/grace rule affecting future access.

These belong to Membership semantics. If surfaced through Policy Center, Membership owns payload validation/resolution/effective-time behavior.

#### `OPERATIONAL_DECISION`

Examples may include an authorized manual correction/exception or commercial reactivation performed inside approved policy. Exact operations require their own trusted workflow and audit contract.

#### `DEPLOYMENT_CONFIG`

No commercial lifecycle decision belongs in environment variables. Service endpoints/secrets remain deployment config only.

### F7. Errors, Observability, and Operational Failure

Stable failure concepts will likely include:

- invalid lifecycle transition;
- stale/concurrent state;
- duplicate/idempotent command;
- Student/access record not found;
- unauthorized mutation/read;
- dependency unavailable for an operation that cannot be completed safely.

Operational diagnostics must distinguish current access projection from provenance so an “inactive” result is explainable without exposing internal details to families.

## UX Implications

Piner may present natural family-facing states such as:

- `Trải nghiệm`;
- `Trải nghiệm đã kết thúc`;
- `Premium`;
- `Premium đã kết thúc`;
- `Đã tiếp tục Premium` or later CMS-configured equivalent.

These strings are presentation vocabulary, not canonical enum names.

Ended-access surfaces should foreground retained learner value rather than pretending historical work disappeared. Exact Home/Journey/Practice/Collection behavior belongs to those features.

## Founder Review / Decisions Required

Before approval, resolve the smallest material membership-policy choices:

1. Is the future temporary Premium Experience still **14 calendar days**?
2. What canonical event starts it: first eligible attendance, explicit activation, another membership action, or a combination?
3. Does active Experience always grant the same learning-access class as paid Premium, with individual feature differences expressed separately, or are there Membership-level exclusions?
4. Do we need a distinct `PAUSED` paid-Premium lifecycle in v1, or only active/ended/re-entered?
5. What minimum provenance/reason categories are needed for paid Premium ending so Attrition is reconstructable without over-modeling billing?

No pricing/payment decision is required merely to approve learner-continuity invariants.

## Acceptance Criteria

- One Student retains one learner identity across Experience, Premium, ended access, and re-entry.
- Subscription/Experience IDs never become Journey/Collection/Achievement ownership identity.
- Temporary Experience and paid Premium ending preserve distinct provenance.
- Family-facing copy can say `Trải nghiệm đã kết thúc` versus `Premium đã kết thúc` without guessing from one generic current flag.
- Re-entry does not duplicate Student, Journey, Achievement, Collection, or Artifact history.
- Ending access does not delete vested historical learner state.
- Future gated content remains distinguishable from previously vested history.
- Piner/other clients consume canonical membership continuity state rather than maintaining their own lifecycle truth.
- Physical Session booking/eligibility remains outside this feature.
- Practice/Journey/Collection-specific access/progression remains outside this feature.

## Non-goals

- Pricing, checkout, invoice, payment, refund, or billing architecture.
- Physical Session access/Booking/Registration rules.
- Practice Resource retention/access matrix.
- Journey progression or Assessment semantics.
- Collection curation/representation gating.
- UI copy storage/CMS architecture.

## Technical Readiness

Not ready. After Founder review, technical readiness must map the approved lifecycle onto current Core Trial/Subscription/access entities, define effective-time/provenance persistence, concurrency/idempotency, audit events, read contracts, and migration from current reconstructed behavior.

Do not reuse legacy Piner lifecycle mock state as canonical persistence.

## Related

- `../current/identity-trial.md`
- `../current/membership-access-booking.md`
- `../../adr/0007-membership-access-booking.md`
- `piner-member-experience.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`

## Registry update requirement

Register as `membership-continuity` with `PROPOSAL_ONLY` readiness until Founder review and technical readiness are complete.
