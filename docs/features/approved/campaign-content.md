---
title: Campaign Content
feature_id: campaign-content
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: APPROVED_NOT_IMPLEMENTATION_READY
canonical_repo: pino-core
authority: Founder-approved shared campaign identity, publication, placement, and Founder access contract
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: docs/adr/0008-r2-media-foundation.md, docs/adr/0024-campaign-content-shared-structured-publication.md
code_modules:
---

# Campaign Content

## Intent

Define shared structured editorial Campaign content that can promote meaningful PINO opportunities inside Piner and, when explicitly public, on `pino-web` without hard-coding or duplicating campaign truth in each application.

Doctrine:

> One campaign identity, explicit publication and placement, many approved projections.

Campaign Content is distinct from `piner-content-cms`: static semantic product-copy keys are not Campaign entities.

## Boundary

Campaign Content owns structured editorial semantics including:

- canonical Campaign identity;
- title/eyebrow/summary/body content;
- canonical hero/body Media references;
- CTA presentation and safe target reference;
- draft/published state;
- optional active display window;
- visibility mode;
- placement/order/priority metadata;
- publication and change provenance.

It does not own Membership eligibility, Session access, pricing computation, payment, Booking/Registration, Journey progression, Practice entitlement, feature flags, or the canonical target action.

Campaign CTA routes to an owning flow. Campaign content cannot make a forbidden action legal.

## Relationship to Piner Content CMS

`piner-content-cms` manages static semantic copy such as navigation labels, helper text, membership wording, locked-state copy and modal text.

`campaign-content` manages structured repeatable editorial items with identity, lifecycle, media and placement.

Rules:

- do not model one Campaign as hundreds of static Piner copy keys;
- do not use Campaign entities for ordinary UI labels;
- one Campaign may reference static copy conventions but keeps its own structured identity/lifecycle.

## Canonical ownership

Approved v1 ownership:

- `pino-core` owns Campaign identity, structured metadata, publication/visibility state, active-window semantics, placement metadata, read contracts and audit;
- `pino-team-os` is the Founder authoring/control surface;
- Piner and `pino-web` consume read-only published projections;
- canonical Media/R2 assets provide hero/body media references;
- storage URL/path is never Campaign identity.

Exact D1 schema/persistence design is technical-readiness work and must be derived from current main rather than copied from legacy CMS implementation.

## Visibility modes

Initial canonical visibility modes:

### `PINER_ONLY`

Campaign may appear only in approved member/Piner placements. It must never leak into public-web projections.

### `PUBLIC`

Campaign may be projected to both approved Piner placements and approved public-web placements.

`PUBLIC` does not mean render everywhere. Surface placement remains explicit.

One Campaign should be reusable across approved surfaces rather than copied into separate Piner/web records.

## Placement

Placement is explicit structured metadata rather than source-code ordering.

Approved initial Piner placement:

`PINER_EXPLORE_HERO`

Piner Explore may render a bounded hero/carousel from Campaigns whose publication, visibility, placement and active window all permit display.

Animation cadence, swipe behavior and visual transition are UI concerns, not Campaign domain state.

Future placements require explicit product-meaning keys and technical validation rather than ad hoc component identifiers.

## Active display window

A Campaign may have an optional canonical display start/end window.

The model preserves separate concepts:

- publication state;
- display-effective start/end;
- record/create/update timestamps.

A published Campaign outside its active window remains historical published content but is not currently displayable in that placement.

Frontend-local clocks cannot decide canonical activity. Technical readiness must define timezone/effective-time representation and read projection behavior.

## CTA boundary

Campaign CTA data may reference a safe destination or action intent such as:

- Campaign detail;
- Piner route;
- Session discovery;
- Premium information;
- approved public page.

CTA data is presentation routing only.

It must never:

- execute arbitrary code;
- grant Membership/access;
- compute or guarantee pricing;
- create/confirm Booking by itself;
- bypass Parent/member or TOS authorization;
- mutate Journey/Collection/Practice state.

The destination feature re-evaluates canonical state and authorization.

## Media boundary

Campaign hero/body media uses canonical Media/R2 references.

Rules:

- Media identity is separate from Campaign identity;
- raw storage URL/path is not canonical Campaign linkage;
- published read projections expose safe usable media projection rather than privileged storage internals;
- replacing media after publication must preserve change provenance according to Campaign version/edit rules defined in technical readiness.

## Access Control

Founder writes use canonical TOS Access Control.

Approved v1 permissions:

- `content.campaign.view`
- `content.campaign.manage`
- `content.campaign.publish`
- `content.campaign.unpublish`

All four are **GLOBAL-only** in v1 because Campaign identity/publication is shared editorial content. Audience/placement targeting is Campaign data, not staff authorization scope.

If Center/Path-owned campaign editorial operations later become necessary, that requires a new explicit scoping decision.

Piner and public web remain read-only consumers of published projections.

Role names, email allowlists, route visibility and client claims never substitute for backend authorization.

## Lifecycle and versioning direction

Conceptual lifecycle:

`draft -> published -> [edited draft/new publication | unpublished]`

Technical readiness may refine exact version/entity names but must preserve:

- draft versus published distinction;
- immutable/reconstructable publication provenance;
- optional active display window separate from publication;
- explicit unpublish action;
- history for material placement/order/media/CTA changes.

Routine edit should not silently mutate a historical published snapshot without version/change provenance.

## Mutation safety

Implementation must protect against:

- stale concurrent Founder edits;
- duplicate publish/unpublish effects under retry;
- ordering/priority races;
- partial publish where content changes but audit/placement does not;
- invalid media/target references;
- Piner-only content leaking into public projection;
- frontend-derived active-window decisions.

Exact revision, idempotency, transaction and query strategy belongs to technical readiness.

## Audit and provenance

Material events include:

- create/edit draft;
- publish;
- unpublish;
- visibility change;
- placement/order/priority change;
- active-window change;
- material Media or CTA replacement.

Audit records actor, Campaign/version/target context, prior/resulting material state references, timestamp and request/correlation context without exposing unnecessary large content payloads when canonical version references suffice.

## Policy and configuration classification

- Campaign copy/media/placement/window = editorial content/lifecycle configuration.
- Campaign visibility = publication/audience content state.
- Membership/access/pricing/Booking rules = not Campaign policy; owned elsewhere.
- Carousel animation timing = UI presentation.
- CTA target reference = routing metadata, not authorization/business policy.

## Failure and observability

Stable product/operational failure classes must cover:

- unauthorized Founder action;
- Campaign not found;
- stale draft/revision;
- invalid publication transition;
- invalid display window;
- invalid/unavailable Media reference;
- invalid/unsafe target reference;
- persistence/dependency failure;
- safe empty/degraded consumer projection.

Public/member read projections must never leak privileged audit/internal editing information.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Core owns canonical Campaign/placement/publication identity; Media and external URLs remain references.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. Four GLOBAL-only Founder permissions govern writes; consumer projections are read-only.

### F3. Lifecycle and Time

COMPLETE. Draft/publication/display-window/history concepts are distinct; exact storage representation belongs to technical readiness.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE in product contract. Required stale-edit, idempotency, ordering and transaction protections are explicit.

### F5. Audit and Change Provenance

COMPLETE. Material editorial/publication changes are auditable.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Campaign editorial state is separated from business policy and owning-domain authorization.

### F7. Errors, Observability, and Operational Failure

COMPLETE in product contract. Stable categories and safe consumer degradation are defined.

## Acceptance Criteria

- Campaign Content remains separate from static `piner-content-cms` copy;
- one canonical Campaign can serve approved Piner and public-web projections;
- `PINER_ONLY` never leaks to public web;
- `PUBLIC` never implies placement everywhere;
- `PINER_EXPLORE_HERO` is an explicit approved placement;
- Piner Explore can render active Campaign hero content from a canonical read projection;
- hero/body media uses canonical Media/R2 references;
- CTA routes to owning flows and cannot grant access/pricing/Booking authority;
- active display windows are canonical content lifecycle, not frontend timers;
- Founder writes use `content.campaign.*` GLOBAL-only permissions;
- publication/window/placement/order history is auditable.

## Non-goals

- pricing/payment architecture;
- advertising attribution/analytics;
- Session access or Booking rules;
- general-purpose page builder;
- static Piner UI-copy registry;
- arbitrary executable Campaign code.

## Technical Readiness

Not handoff-ready.

A future current-main handoff must define:

- canonical Campaign/version/placement schema;
- exact persistence/migration strategy;
- Media references and safe projection contracts;
- draft/revision/edit lifecycle;
- publish/unpublish transaction and idempotency;
- active-window time representation;
- Piner/public read projections and caching;
- TOS Founder command APIs and permission enforcement;
- audit/test coverage;
- safe import from any legacy campaign content if useful.

## Related

- `piner-explore.md`
- `piner-content-cms.md`
- `tos-access-control.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- `../../adr/0024-campaign-content-shared-structured-publication.md`
