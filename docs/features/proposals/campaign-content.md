---
title: Campaign Content
feature_id: campaign-content
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; legacy campaign CMS behavior is evidence only
surfaces: piner, pino-core, pino-team-os, pino-web
related_adrs: docs/adr/0008-r2-media-foundation.md
code_modules:
---

# Campaign Content

## Intent

Define shared structured editorial campaign content that can promote meaningful PINO opportunities inside Piner and, when explicitly public, on `pino-web` without hard-coding campaigns independently into each application.

Doctrine:

> One campaign identity, explicit publication/placement, many approved projections.

This feature is distinct from `piner-content-cms`: static product-copy keys are not campaign items.

## Boundary

Campaign Content may own structured editorial content such as:

- campaign identity;
- title/eyebrow/summary/body;
- hero/media references;
- CTA presentation/target reference;
- draft/published state;
- active display window;
- audience/surface visibility;
- placement/order/priority metadata;
- publication provenance.

It does not own Membership eligibility, Session access, pricing computation, payment, Booking/Registration, Journey progression, feature flags, or the canonical target action itself.

A campaign CTA routes to an owning product flow. Campaign content cannot make an otherwise forbidden action legal.

## Relationship to Piner Content CMS

`piner-content-cms` manages semantic static copy such as navigation labels, helper text, membership wording, and modal copy.

`campaign-content` manages structured, repeatable editorial items with identity/lifecycle/media/placement.

Do not model a campaign as hundreds of static semantic copy keys, and do not use Campaign entities for ordinary UI labels.

## Canonical ownership direction

Proposed target:

- `pino-core` owns Campaign identity, structured content metadata, publication/visibility state, and read contracts;
- D1 is the likely canonical structured-content persistence alongside Core conventions, subject to technical readiness;
- canonical Media/R2 references provide hero/body assets rather than embedding storage URLs as Campaign identity;
- `pino-team-os` is the Founder authoring/control surface;
- Piner and pino-web consume read-only published projections.

## Visibility modes

Legacy evidence supports two initial visibility modes.

### Piner-only / member-internal

Campaign is eligible for approved Piner placements but not public-web placements.

Examples may include member re-engagement, Specialty discovery, internal events, or member-only launch messaging.

### Public

Campaign may be projected to both approved Piner placements and approved public-web placements.

`Public` does not mean globally auto-rendered everywhere. Placement remains explicit.

One canonical campaign item should be reusable across surfaces instead of duplicating copy/content in Piner and pino-web.

## Placement

Piner Explore may expose a bounded campaign hero/carousel before routine session discovery when active eligible campaign content exists.

Proposed placement semantics are explicit structured metadata, not source-code ordering.

Potential placement keys include product-meaning identifiers such as:

- `PINER_EXPLORE_HERO`;
- future public-web campaign placements.

Exact keys and multi-placement model require technical review.

Animation timing is UI presentation, not Campaign domain state.

## Active window

A campaign may have an optional effective display window.

Need to preserve separate concepts:

- publication state;
- intended display start/end;
- record/update time.

A published campaign outside its active window is not currently displayable but remains historical published content.

Center/local-time versus UTC interpretation must be explicit in technical readiness. Do not let frontend-local clocks invent campaign eligibility.

## CTA boundary

A campaign CTA may reference a safe destination/action intent such as a Piner route, campaign detail, Session discovery, Premium information, or public page.

The campaign stores presentation/target reference only.

It must not encode arbitrary executable code or bypass owning-domain authorization. Eligibility/pricing/Booking state is re-evaluated by the destination feature.

## Access Control proposal

Candidate TOS permissions:

- `content.campaign.view`
- `content.campaign.manage`
- `content.campaign.publish`
- `content.campaign.unpublish`

Recommended v1 scope: `GLOBAL` only, because Campaign identity/publication is shared editorial content and audience/placement targeting is campaign metadata rather than staff authorization scope.

If Center-specific editorial ownership later becomes a real operating need, add it through an explicit future scoping decision.

## Platform Foundations Review

### F1 — IN_PROGRESS

Need canonical Campaign/placement/version identity and exact relationship to Media and read projections. External URLs/media paths are not Campaign identity.

### F2 — GAP

Need Founder permission approval, GLOBAL-only validation, member/public field classification, and explicit deny cases. Piner/public consumers remain read-only.

### F3 — GAP

Need draft/published/unpublished lifecycle, active-window semantics, version/history strategy, and publication versus display-effective time.

### F4 — GAP

Need idempotent publish/unpublish, concurrent edit strategy, ordering/placement race handling, and transactional content/audit consistency.

### F5 — GAP

Material events likely include create/edit, publish, unpublish, placement/order change, and material media/CTA replacement.

### F6 — IN_PROGRESS

Campaign text/media/placement is editorial content. It is not Membership/access/pricing Policy. Display window/order are content-lifecycle/presentation configuration unless later proven to affect business eligibility.

### F7 — GAP

Need stable errors for invalid target/media, stale revision, unauthorized publish, invalid active window, unavailable media, missing campaign, and safe public/member degraded rendering.

## Founder Review / Decisions Required

1. Confirm Campaign Content remains a **separate structured feature** from static `piner-content-cms` copy.
2. Confirm one canonical Campaign can project to Piner and pino-web rather than duplicate content per surface.
3. Keep initial visibility modes `Piner-only` and `Public`, with explicit placements rather than auto-publish everywhere.
4. Keep a Piner Explore hero/carousel placement for active campaigns.
5. Confirm hero/body media references use canonical Media/R2 assets rather than storage URLs as identity.
6. Confirm Campaign CTA never owns entitlement/pricing/Booking logic and must route into canonical product flows.
7. Approve `content.campaign.view/manage/publish/unpublish` as GLOBAL-only TOS permissions for v1.
8. Confirm active display windows are optional structured content lifecycle, not frontend-only timers.

## Acceptance Criteria for approval direction

- one campaign identity may serve approved Piner and public-web projections;
- Piner-only campaign never leaks to public projection;
- Public does not imply placement everywhere;
- Piner Explore can render active campaign hero content from canonical read projection;
- CTA routes to owning flows and cannot grant access;
- campaign content does not duplicate static Piner copy registry;
- media is referenced canonically rather than identified by URL/path;
- Founder writes use canonical Access Control;
- publication/window/order history is auditable.

## Non-goals

- pricing/payment architecture;
- ad attribution/analytics;
- Session access or Booking rules;
- general-purpose page builder;
- static Piner UI-copy registry;
- arbitrary executable campaign code.

## Technical Readiness

Not ready. After Founder approval, technical readiness must define Campaign/version/placement schema, media references, publication/window semantics, read projections for Piner/web, permissions/audit, idempotency/concurrency, caching, and migration from any existing CMS content if relevant.

## Related

- `../approved/piner-explore.md`
- `../approved/piner-content-cms.md`
- `../approved/tos-access-control.md`
- `../intakes/piner-cluster-issue-12-2026-08-18.md`
- Legacy evidence: `feat/founder-docs-local-preview:docs/features/approved/piner-explore-campaigns.md`
