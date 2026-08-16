---
title: Piner Explore Campaigns
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-web, pino-team-os, pino-core
related_adrs:
code_modules:
---

# Piner Explore Campaigns

## Intent

Give PINO a managed internal-promotion surface inside Piner Explore without hard-coding campaigns into the learner app.

Explore should be able to promote new specialties, seasonal programs, acquisition/upgrade offers, events, and other return-to-PINO opportunities through a hero slider/carousel.

Examples include:

- a newly launched specialty;
- a piano enrollment campaign that includes a piano benefit/gift;
- a seasonal Pinoria program;
- a new Open Studio or member event.

## CMS item model

Each campaign is a CMS-managed content item rather than UI source code.

A campaign should be able to carry presentation content equivalent to:

- stable campaign/content identity;
- title;
- eyebrow/category;
- short summary;
- hero media;
- CTA label;
- detail/body content;
- publication state;
- active/display window where needed;
- audience/surface visibility;
- ordering/priority where needed.

Exact schema and field names remain implementation work.

TOS is the management/control surface for creating, editing, publishing, unpublishing, and ordering these campaign items.

Piner and pino-web consume published read projections; they do not independently fork campaign truth.

## Visibility types

Current approved visibility has two product modes:

### Piner only / internal member promotion

The item appears inside Piner/member Explore but is not published to the public website.

This is appropriate for member-only campaigns, internal re-engagement, specialty upsell, or promotions that should not become public acquisition content.

### Public

The item may appear in Piner and also be projected to the corresponding public campaign/content surface on `pino-web`.

`Public` does not mean every public campaign must appear everywhere automatically. Surface placement/order remains explicit content configuration.

The important rule is that one CMS item can be the shared source rather than requiring duplicate copy in Piner and pino-web.

## Explore hero slider

Piner Explore should provide a prominent campaign hero slider/carousel ahead of routine Open Studio discovery where active campaign content exists.

The slider may:

- auto-advance at a non-disruptive cadence;
- support manual previous/next navigation;
- show a bounded set of active items;
- expose enough visibility/category context for Founder review/debug surfaces without cluttering the learner UI.

Exact animation timing and visual styling are presentation decisions.

## Campaign detail

Selecting a hero item opens that campaign's CMS detail content rather than a hard-coded bespoke screen.

The detail may later contain richer media, terms, eligibility explanation, pricing links, booking/upgrade CTA, or other structured modules when separately approved.

A campaign CMS item must not silently invent canonical entitlement, pricing, payment, or booking rules. Calls to action eventually route into the appropriate canonical product flow.

## Authority and storage boundary

Target ownership:

- `pino-core` owns canonical campaign identity, publication/visibility state, and shared content/read contracts once implemented;
- `pino-team-os` is the authoring and management surface;
- `piner` renders member/internal campaign projections;
- `pino-web` renders public campaign projections.

If campaign content temporarily uses an explicitly approved unmigrated CMS backend during implementation, that is an implementation transition and must not create competing business rules across surfaces.

## Acceptance Criteria

- Piner Explore can render a hero slider from CMS-managed campaign items.
- Clicking a hero opens the corresponding CMS item/detail rather than a hard-coded campaign component.
- TOS is the management surface for campaign content.
- A campaign can be configured as Piner-only/internal or Public.
- A Public campaign can be reused by pino-web rather than duplicated manually.
- Piner and pino-web do not independently redefine campaign publication state.
- Campaign content does not hard-code unapproved pricing, payment, entitlement, or booking policy.

## Non-goals

- Defining final billing/payment architecture.
- Defining final Premium pricing.
- Defining advertising attribution/analytics architecture.
- Replacing Open Studio eligibility or booking rules.
- Making every Explore campaign public by default.

## Related

- `piner-member-space.md`
- `open-studio-guest-eligibility.md`
- `piner-home-state-engine.md`
