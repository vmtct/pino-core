---
title: Legacy Snapshot — Membership Continuity
feature_id: membership-continuity
feature_kind: LEGACY_SNAPSHOT
document_type: FEATURE_SPEC
spec_status: SUPERSEDED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: RECONSTRUCTED_ONLY
canonical_repo: pino-core
authority: Founder-approved future Membership continuity and lifecycle provenance contract
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: docs/adr/0007-membership-access-booking.md, docs/adr/0020-membership-continuity-and-staff-authorization.md
code_modules:
---

# Membership Continuity

> Historical approved contract, superseded by `recurring-learning-commercial-spine` and ADR 0029. Its automatic 14-day Experience/Trial activation and former continuity/access semantics are not greenfield implementation authority. `implementation_status: NOT_STARTED` is preserved as historical truth.

## Intent

Define how one canonical Student keeps one continuous learner history while current learning access changes across exploration, temporary Premium Experience, paid Premium, Pause, end, and later re-entry.

The governing doctrine is:

> Access can change or end. Learner identity and vested history continue.

This feature owns Membership lifecycle/access provenance. It does not own Journey progression, Collection curation, Practice entitlement, physical Session access/Booking, billing, pricing, or UI copy storage.

## Approved lifecycle semantics

### Student identity is continuous

A commercial/access record is not the learner.

- renewal, conversion, pause, end, or re-entry never creates a replacement Student for product convenience;
- Journey, Achievement, Assessment, Collection, Artifact, attendance, and other durable learner history attach to canonical Student/domain identities rather than a Subscription/Experience record;
- new commercial/access periods may be created over time without copying or duplicating historical learner state.

### Temporary Premium Experience

Learner-facing vocabulary is `Trải nghiệm`. Existing internal domain names such as Trial may remain until a separately governed rename is justified.

Approved v1 policy:

- duration: **14 PINO-local calendar days**;
- start trigger: the Student's **first qualifying attended Premium/learning Session**;
- the start is based on canonical Attendance/Session facts, not lead creation, page visit, request submission, or unconfirmed Booking;
- the effective end is the corresponding exclusive end after 14 local calendar days.

While active, Experience grants the same **learning-access class** as active paid Premium. This means learning/progress features should treat legitimate Experience outcomes as real Premium learning history rather than disposable demo state.

This does **not** mean every downstream offer is identical. Physical Premium Session availability, Open Studio rules, Practice-family/page access, and other feature-specific distinctions remain owned by their respective features and must be explicit there.

### Experience ended without conversion

A Student whose Experience ends without paid conversion retains distinct provenance from a Student whose paid Premium later ends.

Family-facing presentation may say:

`Trải nghiệm đã kết thúc`

The exact internal enum/entity naming is technical-readiness work; presentation vocabulary is not the canonical state-machine key.

### Active paid Premium

Paid Premium is a commercial/access period for the Student/Path. It grants the approved active Premium learning-access class while effective, subject to owning-feature rules.

### Paused Premium

Pause remains part of v1 because ADR 0007 already establishes a Founder-approved PINO-local pause interval.

Pause:

- does not replace the Student;
- does not delete or reset Journey, Achievement, Collection, Artifact, Assessment, attendance, or other vested history;
- changes current access according to Membership/owning-feature policy during the effective pause interval;
- may be surfaced as a derived `PAUSED_PREMIUM` presentation mode where a consuming feature needs it.

Exact Practice/Session/Explore behavior during Pause remains owned by those features rather than inferred locally by Piner.

### Paid Premium ended / attrition provenance

A Student who previously had paid Premium and is no longer continuing it retains paid-Premium-ended provenance.

Family-facing presentation may say:

`Premium đã kết thúc`

Do not label this as `Trải nghiệm đã kết thúc` merely because both cases have no current active Premium-learning access.

V1 does not require a billing-grade reason taxonomy. Canonical provenance must at minimum retain whether the ended period was temporary Experience-origin or paid-Premium-origin, the effective end, source/actor, and any approved operational reason supplied by the trusted workflow.

### Resume / re-entry

A Student may regain active Premium access after Pause or after ended access.

Resume/re-entry:

- uses the same Student identity;
- preserves existing Path/Journey state according to Journey semantics;
- preserves vested Achievement/Collection/Artifact history;
- does not duplicate historical outcomes;
- does not retroactively complete future progress;
- applies future access from the new effective entitlement and owning-domain rules.

## Access result versus provenance

A broad current-access result such as `premiumLearningActive=false` is insufficient as canonical history.

Canonical state must preserve enough provenance to distinguish at least:

- never had Premium learning access;
- temporary Experience active;
- temporary Experience ended without conversion;
- paid Premium active;
- paid Premium paused;
- paid Premium ended/not continued;
- paid Premium resumed/re-entered.

Consumers must not reconstruct provenance by guessing from one generic active/inactive flag.

## Durable learner-history invariant

Membership Continuity does not own the underlying Journey/Collection/Achievement records, but it establishes the cross-domain rule that access lifecycle is not an ownership lifecycle for vested learner history.

Therefore:

- ending or pausing access does not delete/reset vested historical learner state;
- a consuming feature may still gate future/unowned content according to its own approved access contract;
- historically earned/owned content and future entitlement-gated content remain distinguishable;
- re-entry continues the prior learner history rather than cloning it into a new commercial period.

## Access Control

Membership has two distinct trust models.

### Parent/member reads

Parent/member authorization uses `member-authentication`, not TOS RBAC:

`validated PINO member session -> canonical Parent -> currently authorized Student -> Membership read`

Rules:

- Piner may read Membership state only for the active Student currently authorized to the authenticated Parent;
- a caller-supplied `studentId`, `subscriptionId`, phone, or presentation state never proves ownership;
- relationship revocation takes effect server-side even if the client cached a Student earlier;
- Parent/member surfaces cannot mutate paid Membership lifecycle by posting a desired state.

### TOS staff/founder permissions

Canonical permission keys:

- `membership.lifecycle.view`
- `membership.lifecycle.activate`
- `membership.lifecycle.pause`
- `membership.lifecycle.resume`
- `membership.lifecycle.end`
- `membership.lifecycle.correct`

Scope contract:

- `membership.lifecycle.view`: `GLOBAL | CENTER | PATH`
- `membership.lifecycle.activate`: `GLOBAL | CENTER | PATH`
- `membership.lifecycle.pause`: `GLOBAL | CENTER | PATH`
- `membership.lifecycle.resume`: `GLOBAL | CENTER | PATH`
- `membership.lifecycle.end`: `GLOBAL | CENTER | PATH`
- `membership.lifecycle.correct`: `GLOBAL` only
- none of these permissions are valid at `RUNNING_CLASS` scope.

Contextual rules:

- resource scope is derived from canonical Membership/Student/Path/Center relationships, not display labels or caller-supplied scope claims;
- authorization is deny-by-default;
- role/job-title names, email allowlists, hidden/visible UI controls, and Cloudflare Access group names never substitute for Core authorization;
- UI may hide/disable actions for clarity, but every privileged read/mutation is enforced server-side;
- `correct` is reserved for exceptional provenance-preserving correction and cannot be implemented as destructive history rewrite.

Explicit deny cases include:

- unauthenticated/suspended/unknown TOS User;
- missing permission;
- scope mismatch;
- `RUNNING_CLASS` grant used for Membership lifecycle;
- non-GLOBAL use of `membership.lifecycle.correct`;
- Parent/member caller invoking staff lifecycle mutations;
- caller-supplied Student/subscription used as ownership proof without canonical authorization;
- stale UI permission state after a role/permission was removed.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity — COMPLETE

- Canonical owner: Membership/Access capability in `pino-core`.
- Canonical learner identity: Student.
- Subscription/Experience/Pause/end/re-entry records are commercial/access state, not learner identity.
- Downstream consumers: Journey, Collection, Practice, Piner Home, Explore/member-session access, analytics.
- Exact persistence evolution from current Trial/Subscription tables is technical-readiness work, but authority and identity are closed.

### F2. Access Control, Actor Context, and Trust Zone — COMPLETE

- Parent/member reads use the PINO member-session + Parent→Student relationship boundary.
- TOS reads/mutations use canonical permission + scope + context authorization.
- Permission set and allowed scopes are approved above.
- `membership.lifecycle.correct` is GLOBAL-only.
- Backend authorization is mandatory; UI visibility is not security.

### F3. Lifecycle and Time — COMPLETE

Approved v1 time/lifecycle semantics:

- Experience lasts 14 PINO-local calendar days;
- Experience starts from the first qualifying attended Premium/learning Session;
- paid Premium supports ACTIVE, PAUSED, ENDED and later RESUMED/RE-ENTERED semantics;
- Pause is an effective PINO-local interval as already accepted in ADR 0007;
- lifecycle history/provenance remains reconstructable and is not overwritten into one current flag.

Exact table/enum names are implementation detail.

### F4. Mutation Safety, Idempotency, and Concurrency — COMPLETE at product-contract level

Implementation must preserve:

- retries do not duplicate Experience activation or active commercial periods;
- one qualifying Attendance trigger cannot create repeated Experience activations;
- concurrent activate/pause/resume/end/correct commands resolve under an explicit consistency/revision rule;
- state + provenance + audit commit atomically under existing D1 transaction conventions;
- correction appends/records the corrected history rather than silently rewriting old truth;
- downstream reads do not rely on stale client state as authority.

Exact SQL constraints/receipt schema/revision strategy are technical readiness.

### F5. Audit and Change Provenance — COMPLETE at product-contract level

Material lifecycle mutations are auditable with at least:

- actor/system source;
- target Student and relevant access/commercial period;
- prior and resulting lifecycle state;
- effective time;
- reason/source where supplied;
- request/correlation metadata;
- correction provenance where applicable.

Expected event families include Experience activation, Premium activation, pause, resume/re-entry, end, and lifecycle correction. Exact event keys are technical-readiness detail, but omission of audit for privileged lifecycle mutation is not allowed.

Routine read/projection does not create business audit events.

### F6. Policy, Configuration, and Decision Ownership — COMPLETE

#### INVARIANT

- Student identity is not Subscription/Experience identity.
- Access end/pause does not erase or duplicate vested learner history.
- Experience-ended and paid-Premium-ended provenance remain distinguishable.
- Re-entry continues the same Student.
- Downstream features own their own progression/representation/session entitlement semantics and consume Membership rather than storing competing lifecycle truth.

#### POLICY

Approved Membership policy values include:

- Experience duration = 14 local calendar days;
- Experience activation trigger = first qualifying attended Premium/learning Session;
- Experience learning-access class = active Premium learning class, with downstream feature-specific differences explicitly owned elsewhere;
- Pause remains available under ADR 0007.

If these values later become Founder-configurable through Policy Center, Membership owns validation, targets, composition, effective-time behavior, and impact preview semantics. Approval here does not require immediate Policy Center exposure.

#### OPERATIONAL_DECISION

Authorized staff may perform lifecycle activate/pause/resume/end/correction only through governed workflows and current authorization. Exceptional correction is a privileged operational decision requiring GLOBAL `membership.lifecycle.correct` and explicit provenance.

#### DEPLOYMENT_CONFIG

No commercial lifecycle decision belongs in environment variables. Service endpoints/secrets/bindings remain deployment config only.

### F7. Errors, Observability, and Operational Failure — COMPLETE at product-contract level

Stable failure concepts must distinguish at least:

- authentication required / unauthorized Student;
- TOS permission denied;
- scope mismatch;
- invalid lifecycle transition;
- stale/concurrent lifecycle state;
- duplicate/idempotent command;
- Student/access period not found;
- correction requires GLOBAL authorization;
- required dependency unavailable.

Operational diagnostics must preserve correlation IDs and explain current access/provenance without leaking staff-only details to families.

## UX implications

Piner may naturally render CMS-configurable labels such as:

- `Trải nghiệm`;
- `Trải nghiệm đã kết thúc`;
- `Premium`;
- `Premium đã tạm dừng` where a paused presentation is useful;
- `Premium đã kết thúc`;
- `Đã tiếp tục Premium` or later approved equivalent.

These strings are presentation vocabulary, not canonical lifecycle enum names.

Ended/paused surfaces should retain meaningful learner-owned history rather than becoming blank punishment screens. Exact Home/Journey/Practice/Collection presentation belongs to those features.

## Acceptance Criteria

- One Student retains one learner identity across Experience, Premium, Pause, end, and re-entry.
- Experience is 14 local calendar days starting at first qualifying attended Premium/learning Session.
- Experience grants the same learning-access class as Premium while downstream feature-specific differences remain explicit elsewhere.
- Pause remains supported and does not erase learner history.
- Temporary Experience ending and paid Premium ending preserve distinct provenance.
- Family-facing UI can distinguish `Trải nghiệm đã kết thúc` from `Premium đã kết thúc` without guessing.
- Re-entry/resume does not duplicate Student/Journey/Achievement/Collection/Artifact history.
- Parent/member reads are authorized through member session + current Parent→Student relationship.
- TOS Membership mutations use the approved permission keys/scopes and backend enforcement.
- `membership.lifecycle.correct` is GLOBAL-only and provenance-preserving.
- Physical Session access/Booking and Practice/Journey/Collection-specific rules remain outside this feature.

## Non-goals

- Pricing, checkout, invoice, payment, refund, or billing architecture.
- Physical Session access/Booking/Registration rules.
- Practice Resource retention/access matrix.
- Journey progression or Assessment semantics.
- Collection curation/representation gating.
- UI copy/CMS storage.
- Billing-grade attrition/revenue reason taxonomy.

## Technical Readiness

Approved behavior is **not yet handoff-ready**.

Technical readiness must map this contract onto current Core Trial/Subscription/access entities and define:

- canonical lifecycle/provenance persistence;
- Experience trigger deduplication from Attendance;
- Pause/resume/end/re-entry transition table;
- D1 uniqueness/revision/idempotency/transaction rules;
- audit event schema;
- resource-context derivation for TOS authorization;
- migration/cutover from current reconstructed behavior;
- read contracts for Piner and other consumers;
- dependency/cutover sequencing with `tos-access-control` for staff mutations.

Do not reuse legacy Piner lifecycle mock state or authorization shortcuts as canonical persistence/runtime.

## Related

- `../../adr/0007-membership-access-booking.md`
- `../../adr/0020-membership-continuity-and-staff-authorization.md`
- `tos-access-control.md`
- `member-authentication.md`
- `../current/identity-trial.md`
- `../current/membership-access-booking.md`
- `../proposals/piner-member-experience.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
