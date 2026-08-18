---
title: Piner Member Experience
feature_id: piner-member-experience
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; not implementation authority
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: 0007
code_modules:
---

# Piner Member Experience

## Intent

Define the canonical product boundary for Piner as PINO's learner/Parent member experience without turning the application surface into a competing owner of identity, membership, learning, booking, or operational truth.

This proposal reconciles product/UX findings from the pre-Governance Piner cluster identified by issue #12. Legacy branch documents and V1-V23 prototypes are evidence only. This document does not authorize runtime implementation.

Piner should answer four learner/Parent questions clearly:

1. What should I do or notice next?
2. Where am I in my learning journey?
3. What have I created, achieved, or retained?
4. What meaningful PINO experience can I return to next?

## Behavior

### Household shell and active Student context

- Parent/member authentication belongs to the household/account context and is governed by the separate `member-authentication` feature.
- One authenticated Parent may be authorized for one or more Students.
- Piner renders exactly one active Student context at a time.
- Switching Students changes all Student-owned learner state together; sibling state must never be merged.
- Account, security, membership-administration, and Student switching remain in the Parent/Household shell rather than becoming a fifth learner tab.

Product mental model:

> Parent owns the account context. Student owns the learner experience.

### Primary learner information architecture

The reconciled product direction retains four primary learner-facing surfaces:

- Home -> `Trang chủ`
- Journey -> `Hành trình`
- Collection -> `Thành quả`
- Explore -> `Khám phá`

`Continue` is a contextual action pattern, not a fifth primary destination.

The four surfaces are presentation boundaries. They do not create four new canonical domain stores.

### Home

Home is an action-oriented scene, not an administrative dashboard. It composes authorized canonical state into one most meaningful next action plus a bounded number of supporting modules.

Detailed prioritization belongs to the separate candidate feature `piner-home-scene` and is not approved by this proposal.

### Journey

Journey presents Path-native learner progress. It must not normalize Little Piner, ArtChitect, PianoHouse, and future Paths into one fake global level merely for implementation convenience.

Canonical progress semantics belong to the separate candidate feature `learner-journey`.

### Thành quả

`Thành quả` is the family-facing presentation of durable learner outcomes such as artwork, recordings, milestones, selected moments, and future canonical artifacts/collectibles.

It is not a raw staff Evidence feed and must not expose internal audit/review queues.

Canonical ownership, curation, and retention semantics belong to the separate candidate feature `learner-collection`.

### Khám phá

`Khám phá` is the learner/Parent surface for relevant physical return-to-PINO opportunities such as eligible Open Studio experiences and other approved session families.

Piner must consume canonical eligibility/session/booking access decisions rather than maintain a local pass ledger or duplicate booking rules.

Member-facing Explore composition belongs to the separate candidate feature `piner-explore`; canonical physical-session access decisions belong to `member-session-access`.

### Product vocabulary

Latest Founder product evidence supersedes older branch copy that used `Trial`, `Dùng thử`, `Expired`, or `hết hạn` for the Experience lifecycle.

Current proposed learner/Parent vocabulary baseline:

- non-Premium exploration tier -> `Khám Phá`
- temporary Premium experience -> `Trải nghiệm`
- ended temporary experience -> `Trải nghiệm đã kết thúc`
- active paid tier -> `Premium`
- ended paid Premium provenance -> `Premium đã kết thúc`

Internal/domain enums may remain different. Presentation vocabulary must not redefine canonical lifecycle semantics.

### Prototype boundary

The legacy `pino-team-os` Piner V1-V23 lineage is retained as product/UX evidence only.

Reusable findings include:

- one-Student-at-a-time Household shell;
- four-tab information architecture;
- Parent-legible lifecycle presentation;
- Path-native Journey presentation;
- durable Thành quả framing;
- Explore and Practice interaction findings;
- Vietnamese typography and interaction hierarchy.

Prototype-only DOM post-processing, MutationObserver-based composition, mock business state, CSS hash/structural selectors, and branch-local access logic are not implementation architecture.

## Domain Rules

1. `pino-core` remains canonical authority for Core-owned identity, membership/access, booking, progress, artifact/outcome, and other domain state.
2. Piner is an application/presentation surface. It does not become domain owner because it needs a convenient local model.
3. One active Student context is rendered at a time; sibling data is never merged.
4. Student/Journey/owned-outcome continuity must not be keyed by a temporary Subscription or UI scenario identifier.
5. Access state may limit future behavior without erasing already-canonical learner history that the owning domain defines as durable.
6. Piner must not infer authorization from a Student ID, phone number, URL, UI selection, or locally cached entitlement state.
7. Piner must not invent Open Studio pass balances, curriculum progress, Premium benefits, pricing, or session eligibility when Core has not made them canonical.
8. Application copy and presentation configuration may be externally managed, but copy/configuration cannot become access, membership, booking, progression, or identity policy.
9. Staff operations, evidence obligations, workforce state, internal exception handling, and privileged operational controls remain outside learner Piner surfaces.
10. Pinoria or other world/presentation layers may enrich learner experience but must not become canonical learning or entitlement authority.

## UX Implications

- Active Student identity/context must always be visually obvious.
- Learner surfaces may be playful, but membership, schedule, and access consequences must remain Parent-legible.
- Free/Khám Phá should be a coherent exploration experience rather than a broken Premium screen filled with locks.
- Premium aspiration may be visible without making retained learner value feel hostage to conversion.
- Use natural Vietnamese family-facing copy; avoid raw state-machine language.
- Production fonts must reliably support Vietnamese glyphs.
- Learner/Parent-facing text must preserve the previously validated minimum readability floor of 10px at intended baseline viewports unless later design governance explicitly supersedes it.
- The product should optimize meaningful learning/creation/return behavior rather than generic engagement mechanics.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Canonical owner/module: Piner owns presentation/composition only. Canonical business entities remain owned by their Core domains.
- Canonical entities/IDs: no new canonical entity is introduced by this shell proposal.
- External mappings/presentation identifiers: navigation keys, copy keys, UI route names, visual scenario IDs, and CMS semantic keys are presentation identifiers, not Student/Parent/domain identity.
- Cross-module dependencies and contracts: Piner requires explicit read/command contracts from Identity/Member Auth, Membership, Session/Booking, Journey, Collection/Media, Practice, and Content domains as those governed features become available.
- Status: `GAP` until the dependent feature contracts are individually governed.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

- authenticated Parent/member acting for an authorized Student;
- learner using the active Student surface under the Parent/member session;
- unauthenticated public users only on explicitly public acquisition surfaces outside normal authenticated Piner state.

#### Trust Zone and Data Exposure

Piner member state is an authenticated member/Parent trust zone. Public Open Studio acquisition remains a separate public trust boundary.

Piner may expose only data belonging to Students authorized by the current member session plus intentionally public content.

#### Permissions

Member access is ownership/relationship based rather than TOS role-permission based. Exact member authorization contracts belong to `member-authentication` and owning domains.

#### Scope

The key member scope is the authenticated Parent's current authorized Student relationship set. TOS `GLOBAL/CENTER/PATH/RUNNING_CLASS` role scopes do not automatically apply to member UX.

#### Context / Ownership Rules

Every learner-specific read/write must resolve resource ownership server-side from the member session and canonical Parent↔Student relationships.

#### UI Visibility

Hiding a card, route, or CTA is UX only. It never authorizes the underlying server operation.

#### Server Enforcement

All protected learner/member reads and writes must validate the current member session and Student/resource ownership at the owning Core boundary.

#### Explicit Deny Cases

- caller supplies another Student's ID;
- stale local Student selection no longer belongs to the authenticated Parent;
- expired/revoked member session;
- UI-visible Premium action without canonical entitlement;
- direct API call bypassing hidden/disabled UI.

- Status: `GAP`; blocked on governed member-authentication and domain authorization contracts.

### F3. Lifecycle and Time

- Piner shell has no independent commercial/learning lifecycle.
- Home/Journey/Thành quả/Khám phá render canonical current/historical state from owning domains.
- Membership/session/progress timestamps must retain the timezone/effective-time semantics of their owners.
- UI must not infer lifecycle from card absence, local timers, or text labels where a canonical state exists.
- Status: `GAP` until membership-continuity, Journey, and session-access features define their canonical lifecycle contracts.

### F4. Mutation Safety, Idempotency, and Concurrency

- The Piner shell should own no correctness-sensitive domain write.
- Booking, profile, practice submission, membership, curation, and progress mutations must use owning-domain commands that enforce their own transactions/idempotency/concurrency rules.
- Client-side read/check/write sequences cannot enforce eligibility, ownership, capacity, or entitlement.
- Status: `NOT_APPLICABLE` for pure shell presentation; required in each delegated write feature.

### F5. Audit and Change Provenance

- Presentation navigation/state changes do not require privileged audit.
- Material underlying mutations retain audit/domain-history requirements from their owning features.
- Founder-managed product copy/presentation publishing is separately auditable under `piner-content-cms` if that feature is approved.
- Status: `NOT_APPLICABLE` for the shell itself; delegated to owning features.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- Core owns canonical business truth; Piner is presentation.
- exactly one active Student context is rendered at a time;
- four primary learner surfaces remain Home/Journey/Thành quả/Khám phá unless Founder later changes product IA through a new material product decision;
- UI visibility does not authorize behavior;
- learner-facing presentation cannot create canonical progress/access/booking truth.

#### `POLICY`

No business-operating policy is approved inside this shell proposal. Home prioritization, membership/access, Explore access, and practice access are separate domain policy questions.

#### `OPERATIONAL_DECISION`

None owned by the Piner shell.

#### `DEPLOYMENT_CONFIG`

- application origin/routing;
- service bindings/endpoints;
- secrets and environment identifiers.

Presentation copy may be configurable content under `piner-content-cms`; it is not automatically business `POLICY` merely because Founder can edit it.

- Status: `IN_PROGRESS`; boundary is clear, dependent feature classifications remain pending.

### F7. Errors, Observability, and Operational Failure

- Piner must distinguish authentication failure, authorization/ownership denial, unavailable canonical data, and ordinary empty state.
- Public/member responses must not expose raw vendor errors, stack traces, secrets, unrelated child data, or internal identifiers.
- Request/correlation IDs should flow through Core calls where cross-boundary diagnosis matters.
- Partial dependency failure should degrade bounded modules where safe rather than fabricate business state.
- If identity/authorization cannot be established, fail closed rather than rendering cached sibling/member data.
- Status: `GAP`; concrete stable errors come from governed dependent contracts.

## Founder Review / Open Decisions

This proposal intentionally does not re-approve all legacy Piner behavior. Before approval, Founder review should confirm at least:

1. the four-surface IA remains the canonical Piner v1 product shell;
2. `Khám Phá / Trải nghiệm / Premium` remains the family-facing vocabulary baseline while internal enums stay unchanged;
3. one-Student-at-a-time Household shell remains the required sibling separation model;
4. the 10px learner/Parent readability floor remains a product requirement rather than prototype-only styling.

These are product/presentation decisions only. Authentication, lifecycle, Journey, Collection, Practice, Explore access, and Content CMS receive their own governed specs.

## Acceptance Criteria

- Piner has one Parent/Household shell and one active Student context at a time.
- Switching Students never merges sibling Journey, Thành quả, booking, membership, or practice state.
- Primary learner navigation is Trang chủ / Hành trình / Thành quả / Khám phá.
- Continue remains contextual rather than a fifth primary tab.
- Piner consumes canonical Core-owned state rather than duplicating business invariants in frontend state.
- Parent/member reads and writes are authorized against the current member session and canonical Student ownership.
- Khám Phá is presented as a coherent exploration experience rather than a fake Premium learner history.
- Staff/internal operational data does not leak into learner Piner surfaces.
- Prototype-only DOM/mock architecture is not promoted as production architecture.
- Family-facing product vocabulary is presentation-only and does not rename canonical enums or lifecycle state.
- Failure of a required identity/ownership check fails closed.

## Non-goals

- Defining member authentication implementation.
- Defining membership lifecycle or Trial/Premium commercial policy.
- Defining Journey entities/progression rules.
- Defining Collection/Artifact schema.
- Defining Practice Resource storage/submission workflow.
- Defining Open Studio/Premium Session eligibility, Booking, Registration, capacity, or attendance rules.
- Defining Piner Content CMS storage/runtime.
- Defining pricing/payment/billing.
- Implementing the Pinoria world layer.
- Reusing V1-V23 runtime architecture.

## Technical Readiness

Not ready for implementation.

Before `READY_FOR_CODEX`:

- Founder decisions above must be approved and reconciled into this spec;
- `member-authentication` must at least expose a governed member-session/authorized-Student contract;
- dependent read-model feature boundaries must be registered or explicitly stubbed as non-canonical prototype inputs;
- a current-main technical handoff must define Piner application/runtime ownership and Core contracts;
- prototype-only implementation patterns must be explicitly excluded from the handoff.

## Related

- GitHub issue #12 — Governance intake: reconcile pre-governance Piner cluster
- `docs/features/intakes/piner-cluster-issue-12-2026-08-18.md`
- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/founder-delivery-entry-contract.md`
- `docs/features/current/identity-trial.md`
- `docs/features/current/membership-access-booking.md`
- `docs/features/current/open-studio.md`
- Legacy evidence: `feat/piner-content-cms:docs/features/approved/piner-member-space.md`
- Legacy evidence: `feat/piner-content-cms:docs/features/approved/piner-ui-language-and-journey-context.md`

## Registry update requirement

Registered as `piner-member-experience` with `PROPOSAL_ONLY` readiness while reconciliation is in progress.
