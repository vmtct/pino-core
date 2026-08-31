---
title: Piner Member Experience
feature_id: piner-member-experience
feature_kind: EXPERIENCE_SLICE
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved Piner learner and Parent product-shell contract
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: docs/adr/0019-pino-member-authentication-boundary.md, docs/adr/0021-learner-state-and-collection-boundary.md, docs/adr/0023-piner-content-cms-release-model.md, docs/adr/0029-learner-delivery-greenfield-ontology.md
code_modules:
---

# Piner Member Experience

> Greenfield rebaseline: this shell/IA contract remains approved, but all Trial/Experience, Membership, Session access, Explore, and participation semantics now defer to the four ADR 0029 greenfield features. Historical family-facing vocabulary in this document is presentation evidence only where it conflicts with `FREE -> PREMIUM -> SPECIALTY` and universal Open Studio PLG.

## Intent

Define the canonical product boundary for Piner as PINO's learner/Parent member experience without turning the application surface into a competing owner of identity, Membership, learning, Booking, or operational truth.

Doctrine:

> Parent owns the account context. Student owns the learner experience. Core owns canonical truth.

Piner should answer four learner/Parent questions clearly:

1. What should I do or notice next?
2. Where am I in my learning journey?
3. What have I created, achieved, or retained?
4. What meaningful PINO experience can I return to next?

Legacy Piner V1-V23 and related pre-Governance branch documents remain UX/product evidence only. They are not production implementation architecture.

## Household shell and active Student

- One authenticated Parent may be authorized for one or more Students through `member-authentication`.
- Piner renders exactly one active Student context at a time.
- Switching Student changes all Student-owned learner state together.
- Journey, Thành quả, Membership presentation, Session/Booking state, Practice state, and Home composition must never merge across siblings.
- Account/security/member-session actions and Student switching remain in the Parent/Household shell rather than becoming a fifth learner destination.
- Client-side Student selection is convenience only; every protected read/write re-resolves Parent→Student authorization server-side.

## Primary learner information architecture

Piner v1 has exactly four primary learner-facing surfaces:

- Home -> **Trang chủ**
- Journey -> **Hành trình**
- Collection -> **Thành quả**
- Explore -> **Khám phá**

`Continue` is a contextual action pattern, not a fifth primary destination.

These are presentation boundaries, not separate canonical business stores.

### Trang chủ

Home is an action-oriented scene rather than an administrative dashboard. Its deterministic composition/prioritization is governed by `piner-home-scene`.

### Hành trình

Journey presents Path-native learner progress from `learner-journey`. Piner must not normalize all Paths into one fake global level model for frontend convenience.

### Thành quả

Thành quả presents durable learner-facing outcomes from `learner-collection`. It is not a raw Evidence feed and must not expose staff-only review/audit state.

### Khám phá

Khám phá presents meaningful physical return opportunities through `piner-explore`, while `member-session-access` owns actual eligibility, age-fit, Booking, Registration, capacity and lifecycle decisions.

## Family-facing vocabulary

Approved baseline presentation vocabulary:

- non-Premium exploration experience -> `Khám Phá`
- temporary Premium experience -> `Trải nghiệm`
- ended temporary experience -> `Trải nghiệm đã kết thúc`
- active paid tier -> `Premium`
- ended paid Premium provenance -> `Premium đã kết thúc`

Learner/Parent-facing Piner must not render `Free` or `Miễn phí` as the product tier label.

Internal/domain enum names remain independent. Presentation wording must not merge or redefine canonical lifecycle provenance.

Static product copy is governed by `piner-content-cms` and may be edited there within its approved semantic boundaries.

## Product readability and typography floor

The previously validated **10px minimum learner/Parent-facing text floor** remains a Piner v1 product requirement at intended baseline mobile viewports.

This is a minimum readability constraint, not a requirement to flatten visual hierarchy. Headings, body, labels and supporting text should retain clear hierarchy while avoiding text below the approved floor.

Founder/audit/debug tooling is outside this learner-facing floor.

Production fonts must reliably support Vietnamese glyphs.

## Prototype boundary

Reusable product evidence from the legacy Piner prototype includes:

- one-Student-at-a-time Household shell;
- the four-surface information architecture;
- Parent-legible Membership lifecycle presentation;
- Path-native Journey presentation;
- durable Thành quả framing;
- Explore and Piano Practice interaction findings;
- Vietnamese typography/readability hierarchy.

The following are explicitly non-production patterns:

- MutationObserver-based composition;
- broad DOM text scanning/replacement;
- portal mounting by ancestor text containment;
- CSS-hash or nth-child business behavior;
- mock scenario state as canonical truth;
- frontend-local access/eligibility ledgers;
- V-numbered prototype wrappers as product architecture.

Production Piner must be reconstructed from typed Core contracts/components rather than evolving those hacks.

## Domain rules

1. `pino-core` remains canonical authority for Core-owned identity, Membership/access, Booking, Journey progress, Collection outcomes, Practice resources/submissions, and other domain state.
2. Piner is a learner/Parent application surface and composition layer.
3. Exactly one active Student context is rendered at a time.
4. Student/Journey/owned-outcome continuity is never keyed by temporary Subscription, Experience, UI scenario, or frontend cache identity.
5. Access may limit future actions/content without erasing durable history defined by owning domains.
6. Piner never infers authorization from Student ID, phone number, URL, cached selection, Membership label, or visible CTA.
7. Piner never invents pass balances, progress, Premium benefits, pricing, Session eligibility, Booking state, or entitlement.
8. Copy/configuration can change presentation but cannot create business policy or canonical state.
9. Staff operations, workforce state, internal Evidence obligations, privileged corrections, and audit details stay outside learner Piner surfaces.
10. Pinoria/world layers may enrich presentation but cannot become canonical learning or entitlement authority.

## Access Control and trust boundary

Piner member state is an authenticated Parent/member trust zone.

Protected learner flow is conceptually:

`member session -> canonical Parent -> currently authorized Student -> owning-domain read/command`

TOS staff RBAC (`User -> Permission -> Scope -> Context`) is a separate authorization model and does not automatically apply to Parent UX.

Explicit deny cases include:

- caller supplies another Student's ID;
- stale selected Student is no longer authorized for the Parent;
- expired/revoked member session;
- visible/locked UI action without canonical entitlement;
- direct API call attempting to bypass a hidden/disabled control.

If identity/ownership cannot be established, Piner fails closed and does not render cached sibling/private state.

## Lifecycle and time

The Piner shell owns no independent commercial or learning lifecycle.

It renders canonical state from:

- `member-authentication`;
- `membership-continuity`;
- `piner-home-scene`;
- `learner-journey`;
- `learner-collection`;
- `piano-practice`;
- `member-session-access`;
- `piner-explore`;
- `piner-content-cms`.

Piner must preserve the timezone/effective-time semantics supplied by those owners and must not infer lifecycle from card absence, local timers, or copy labels when canonical state exists.

## Mutation safety and audit

The shell itself owns no correctness-sensitive business mutation.

Booking, cancellation, Practice submission, profile/account, curation, progress, Membership, and other writes delegate to owning-domain commands that enforce their own authorization, idempotency, concurrency, transaction and audit rules.

UI navigation/filter/switching itself does not create privileged business audit. Material underlying changes retain audit according to their owning feature.

## Policy and configuration classification

### Invariants

- Core owns canonical business truth.
- Piner is presentation/composition.
- one active Student at a time;
- four primary surfaces: Trang chủ / Hành trình / Thành quả / Khám phá;
- UI visibility does not authorize;
- presentation cannot create canonical progress/access/Booking truth;
- learner/Parent-facing minimum readability floor is 10px at intended baseline viewports.

### Presentation content/configuration

- static Piner copy -> `piner-content-cms`;
- campaign/editorial items -> `campaign-content` when approved;
- visual design and layout may evolve without redefining domain invariants.

### Business policy

Home priority, Membership access, Practice access, Member Session Access and other business-operating decisions remain in their owning feature/policy boundaries rather than this shell.

## Failure and observability

Piner must distinguish at least:

- authentication failure;
- Parent→Student authorization failure;
- canonical dependency unavailable;
- locked/not-entitled action;
- ordinary empty state;
- stale/conflicting command result returned by owning domain.

Public/member responses must not expose vendor errors, stack traces, secrets, unrelated child data, internal notes, or privileged audit fields. Request/correlation context should flow across Core calls where useful for diagnosis.

A bounded noncritical module may degrade when its dependency is unavailable, but Piner must never fabricate business state to fill the gap.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Piner introduces no competing canonical learner/business identity; owning Core feature contracts are explicit.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Parent/member relationship authorization is distinct from TOS RBAC and server-enforced by owning domains.

### F3. Lifecycle and Time

COMPLETE. The shell has no independent lifecycle; current/historical state and time semantics are consumed from governed owners.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE / delegated. The shell owns no correctness-sensitive business write.

### F5. Audit and Change Provenance

COMPLETE / delegated. Navigation/presentation is not privileged business audit; owning mutations remain auditable.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Shell invariants, copy/configuration and business policy ownership are separated.

### F7. Errors, Observability, and Operational Failure

COMPLETE in product contract. Stable categories and fail-closed behavior are defined; exact transport codes belong to technical readiness.

## Acceptance Criteria

- one Parent/Household shell and one active Student context at a time;
- sibling Journey/Thành quả/Booking/Membership/Practice state never merges;
- primary navigation is Trang chủ / Hành trình / Thành quả / Khám phá;
- Continue remains contextual;
- family-facing baseline is Khám Phá / Trải nghiệm / Premium with distinct ended provenance;
- learner/Parent-facing text respects the 10px minimum floor at baseline viewports;
- Piner consumes canonical Core-owned state rather than duplicating business invariants;
- protected reads/writes re-authorize current Parent→Student/resource ownership;
- staff/internal operational data does not leak into learner surfaces;
- legacy DOM/mock architecture is not promoted to production;
- required identity/ownership failures fail closed.

## Non-goals

- implementing member authentication;
- defining billing/payment/pricing;
- implementing Journey/Collection/Practice/Session domain persistence;
- defining public Open Studio acquisition UX;
- implementing Pinoria world mechanics;
- reusing V1-V23 runtime architecture.

## Technical Readiness

Not handoff-ready yet.

A future Piner production handoff must define:

- production Piner application/repository/runtime ownership;
- typed Core read models and command clients for the approved dependent features;
- content helper integration with `piner-content-cms`;
- authenticated Household/Student switching implementation;
- failure/degraded-state mappings;
- clean component architecture using the prototype only as visual/product reference;
- explicit exclusion of prototype DOM post-processing patterns.

## Related

- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `member-authentication.md`
- `membership-continuity.md`
- `piner-home-scene.md`
- `learner-journey.md`
- `learner-collection.md`
- `piano-practice.md`
- `member-session-access.md`
- `piner-explore.md`
- `piner-content-cms.md`
