---
title: Public Web Editorial CMS
feature_id: public-web-editorial-cms
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved multi-site public editorial copy and media publication contract
surfaces: pino-core, pino-team-os, pino-web, toppi, pino-afterwork
related_adrs:
code_modules:
---

# Public Web Editorial CMS

## Intent

Provide one governed editorial CMS for PINO House, Toppi, and PINO Afterwork public websites without turning presentation content into business authority.

Doctrine:

> Core owns the publication contract. BO edits it. Public websites render only published/fallback content.

The initial sites are `PINOHOUSE`, `TOPPI`, and `AFTERWORK`. New sites require an explicit manifest extension, not arbitrary runtime namespaces.
## Boundary

This feature owns:

- site/page/slot manifest identity for public editorial content;
- locale-aware text values and image-slot references;
- private draft state, published revision history, rollback, and audit;
- public read bundles for registered sites;
- image-slot alt text and approved public-media references.

It does not own price, schedules, Session identity, capacity, availability, registration, enrollment, syllabus identity/content, access/entitlement, payment/deposit/refund rules, customer/member identity, feature flags, or arbitrary page layout.

Page structure, component behavior, CTA destinations that invoke business actions, and interpolation logic remain code-owned. CMS values may change wording or a registered editorial image, never application behavior.

`PSP-CMS` remains Piner-specific. `PLT-CAMPAIGN` remains structured campaign/editorial feed content. Neither is expanded by this feature.

## Semantic manifest

A slot is identified by `site + page + key`. `key` is stable semantic identity and is declared by source-controlled consumer manifests. Manifest synchronization is a trusted source/deployment operation, never a BO/editor command.

Allowed v1 content kinds are `HEADING | BODY | LABEL | CTA_LABEL | SEO_TITLE | SEO_DESCRIPTION | IMAGE`. Unknown keys and arbitrary BO-created keys fail closed.
## Locale and fallback

V1 supports `vi` and `en`. Each text-like slot may have independent locale values. Image identity is locale-neutral in v1 while alt text is locale-aware.

Every registered slot has a source-controlled fallback. Public runtime resolution is:

1. latest published value for the requested site/page/key/locale;
2. source fallback for that exact registered slot;
3. never a private draft.

Missing CMS dependencies therefore degrade to the deployed safe copy/media rather than blanking a production page.

## Draft, publish, rollback

Saving a draft changes control-plane working state only. Public bundles never expose draft values.

Publishing creates an immutable new revision for the selected semantic slot. Text and image+alt publication for one IMAGE slot are atomic as one slot revision. V1 does not require a whole-page multi-key release transaction.

Rollback creates a later revision reproducing a selected historical published value. Historical revisions are never rewritten.

Draft mutation and publish require expected revision checks. Stale editors fail closed instead of silently overwriting a newer draft/publication.
## Media

IMAGE slots reference canonical public media; raw arbitrary external URLs are not accepted as published image authority.

Public media must resolve through the governed media foundation / canonical PINO asset host. Uploading a source file and publishing that file are separate operations. A media upload does not change a public website until its IMAGE slot is explicitly published. Once referenced by a source fallback or published revision, delivery identity/bytes are immutable; replacement requires a new media asset ID and CMS revision.

## Access and trust

Approved GLOBAL-only permissions:

- `content.web.view`
- `content.web.edit`
- `content.web.publish`
- `content.web.rollback`
- `content.web.media.manage`

Authorization is `Cloudflare Access -> canonical TOS User -> permission @ GLOBAL -> Core command -> audit`. Route visibility, email allowlists, client claims, and role labels are not authority.

Public website reads are read-only and return published/fallback presentation data only. BO users may edit registered slots but cannot create/retire slots or change source fallbacks through the editorial API.

## Transition from existing Notion CMS

Existing `PINO Web Content` and `PINO Web Image Assets` are migration/transition evidence. Existing production PINO House readers may continue consuming them during bounded reconciliation.

New canonical runtime must not depend on Notion for revision/concurrency authority. Migration may import published values and canonical media references, but Notion draft/update races cannot define final publication semantics.
## Platform Foundations Review

### F1 — COMPLETE
Canonical identity is the registered `site/page/key` slot plus locale for text. Consumer manifests own fallback and structural registration.

### F2 — COMPLETE
BO mutations use explicit GLOBAL permissions. Public reads expose only published/fallback editorial data.

### F3 — COMPLETE
Draft, published revision, retirement, locale, image reference, and rollback lifecycle are explicit.

### F4 — COMPLETE
Expected revisions, idempotent command receipts, atomic per-slot publication, and immutable history are required.

### F5 — COMPLETE
Draft save, publish, rollback, media association, and manifest lifecycle changes are auditable with actor, target, before/after revision references, timestamp, and correlation ID.

### F6 — COMPLETE
Editorial values are presentation data, not Policy Center or owning-domain business rules.

### F7 — COMPLETE
Stable failures cover unauthorized action, unknown/retired slot, invalid locale/type/media, stale revision, publish conflict, missing rollback target, persistence failure, and safe fallback reads.

## Acceptance criteria

- one BO surface can manage registered editorial slots for all three production public sites;
- text and image slots support `vi`/`en` presentation needs;
- drafts never leak to public runtime;
- public reads always have source fallback behavior;
- image publication accepts only canonical public media;
- stale edits fail closed;
- rollback creates a new published revision;
- business truth and page structure cannot be changed through CMS;
- each consumer can migrate independently without coupling repository deploys.

## Non-goals

Page builder/layout authoring, business/config policy, campaign feed authoring, Piner product-copy CMS, syllabus/practice authoring, arbitrary HTML/JS/CSS, private/member media, or production release authorization.