# ADR 0024: Campaign Content is shared structured editorial content with explicit publication and placement

## Status

Accepted

Date: 2026-08-18

## Context

Pre-Governance Piner work introduced an Explore hero/campaign surface and treated campaign content as Founder-managed CMS data. Governance reconciliation now needs to preserve the useful product behavior without collapsing campaigns into static Piner copy keys or allowing campaign content to own eligibility, pricing, Booking, or other business rules.

The platform also needs one campaign identity that may be reused by Piner and `pino-web` when explicitly public, rather than duplicating editorial content independently in each surface.

## Decision

### 1. Campaign Content is a separate structured feature

Campaigns are structured editorial entities with their own identity/lifecycle/media/placement semantics.

They are not static semantic Piner copy and are therefore separate from `piner-content-cms`.

### 2. Core owns canonical Campaign identity and publication state

`pino-core` owns canonical Campaign identity, structured metadata, publication/visibility state, effective display window, placement metadata, read contracts, and audit semantics.

Exact persistence schema is deferred to technical readiness and must be designed from current main.

`pino-team-os` is the Founder authoring/control surface. Piner and `pino-web` are read-only consumers of published projections.

### 3. One Campaign may serve multiple approved surfaces

One canonical Campaign may project to Piner and public web when its visibility and placement explicitly allow that projection.

Initial visibility modes are:

- `PINER_ONLY` — eligible for approved member/Piner placements only;
- `PUBLIC` — eligible for approved Piner and public-web placements.

`PUBLIC` does not imply placement everywhere. Placement remains explicit.

### 4. Placement is explicit structured metadata

Piner Explore supports a campaign hero placement identified by the product-meaning key:

`PINER_EXPLORE_HERO`

A published Campaign appears there only when its visibility, placement, and active display window permit it.

UI animation timing and carousel mechanics are presentation details, not Campaign domain state.

### 5. Media uses canonical Media references

Hero/body media references use canonical Media/R2 asset identity/contracts. Storage URL/path is not Campaign identity.

### 6. CTA is presentation routing, not business authority

Campaign CTA data may reference a safe destination/action intent, but Campaign Content never grants entitlement, computes price, confirms a Booking, mutates Membership, or bypasses owning-domain authorization.

The destination flow re-evaluates canonical state and permissions.

### 7. Active display window is canonical content lifecycle

A Campaign may define an optional display start/end window distinct from publication state and record timestamps.

Frontend-local clocks must not invent active eligibility. Technical readiness must define canonical time interpretation and projection behavior.

### 8. Founder writes use canonical TOS Access Control

Approved v1 permissions are GLOBAL-only:

- `content.campaign.view`
- `content.campaign.manage`
- `content.campaign.publish`
- `content.campaign.unpublish`

Role names, email allowlists, route visibility, or client-supplied claims are not authorization.

## Consequences

- static Piner UI copy remains under `piner-content-cms`;
- campaigns are not represented as hundreds of semantic copy keys;
- Piner and public web can reuse one campaign identity without duplicating publication truth;
- campaign publication/placement/window changes become auditable canonical actions;
- Campaign CTA remains decoupled from access/pricing/Booking policy;
- technical readiness must define fresh current-main schema, versioning/edit concurrency, publication lifecycle, read projections, caching, media references, and migration/import if useful.

## Non-goals

- pricing/payment;
- ad attribution/analytics;
- Session access/Booking rules;
- general-purpose page builder;
- static Piner copy registry;
- arbitrary executable campaign code.
