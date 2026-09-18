---
title: Little Piner Syllabus Content
feature_id: little-piner-syllabus-content
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved canonical product contract; runtime implementation remains separately gated
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0008-r2-media-foundation.md, docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md
code_modules: src/modules/catalog/application/little-piner-syllabus-profile-service.ts, migrations/0066_pino_house_syllabus_child_profiles.sql
---

# Little Piner Syllabus Content

## Scope classification

`PSP-LP-SYL` is the Little Piner interdisciplinary content profile attached to one exact published or draft `PLT-SYLLABUS` version.

It owns **one canonical A+B+C bundle authored once**. It does not split Little Piner Art and Little Piner Piano into separate content authorities.

The parent Syllabus resolves the Founder-approved neutral curriculum owner `HOUSE_CURRICULUM / little-piner`. Existing Delivery Paths `little-piner-art` and `little-piner-piano` both map to that owner; neither Path owns the shared A+B+C lineage and no new delivery Path is invented.

## Founder ownership decision - 2026-09-02

Canonical ownership is frozen as **one neutral Little Piner curriculum owner**:

- owner kind: `HOUSE_CURRICULUM`;
- owner key: `little-piner`;
- one Syllabus/version lineage and one A+B+C profile per exact version;
- `little-piner-art` and `little-piner-piano` remain distinct Delivery Paths mapped to this owner;
- stored Delivery Path chooses projection only: Art -> A+B, Piano -> B+C.

No existing Path is promoted to content owner, no duplicate profile/version lineage is permitted, and no new delivery Path `little-piner` is created. The shared Syllabus owner-kind/mapping extension remains a technical implementation prerequisite; this decision does not by itself grant runtime authority.

## Intent

Let Founder or an authorized curriculum lead compose Little Piner content once, publish one immutable bundle, and let TOS expose the correct subset for the staff context without duplicating authored content.

Doctrine:

> Author A+B+C once. Project A+B or B+C at consumption time.

## Canonical block composition

Every publishable Little Piner profile contains exactly three conceptual blocks:

- **Block A — Rich Content**: one structured rich-text document for Art-facing guidance/content.
- **Block B — Shared Worksheets**: one-or-more worksheet Media references shared by both Art and Piano projections.
- **Block C — Piano Sheet relation**: one exact published `PSP-PIANO` Practice Page reference.

A, B, and C are profile semantics, not generic `PLT-SYLLABUS` fields and not Delivery timing blocks.

### Block A — Rich Content

Block A is a **single rich-text field**, not an ordered generic lesson-block editor.

The rich-text representation may contain multiple formatting structures such as headings, paragraphs, emphasis, lists, and toggle/details sections. The canonical contract stores structured rich content rather than presentation HTML as authority.

Block A also carries bounded **Họa cụ** tags/metadata used for authoring and operational filtering. Họa cụ metadata does not create inventory/procurement authority.

### Block B — Shared Worksheets

Block B contains **one-or-more** canonical Media asset references. It is intentionally not limited to one worksheet.

The local authoring UI may query a folder-scoped Worksheet Library backed by R2/media metadata, but raw R2 object keys, folder prefixes, public URLs, and mutable filenames are never worksheet identity in this profile.

Publish requires every referenced worksheet asset to resolve as an allowed canonical Media asset. TOS may preview and print those published assets.

### Founder-authorized Block B Media Picker continuation — 2026-09-05

`PSP-SYL/F1-MEDIA-PICKER` lets an authorized BO Manager upload or choose Block B worksheets without manually pasting UUIDs. Upload uses canonical Core Media ingestion and returns `MediaAssetId`; the picker lists only Core-valid `ready` `PROTECTED_MEMBER` PDF/image candidates and resolves protected preview by Media ID through the BO facade. The UI may reorder/remove selected worksheets before save.

Media remains identity/storage authority and raw R2 bucket/object keys, folder prefixes, or public URLs never become profile authority. Upload retry is idempotent and the existing A+B+C profile save/publish validation remains authoritative. Piano Block C continues to use the exact published PSP-PIANO Practice Page picker and is not reimplemented here.

### Block C — Piano Sheet relation

Block C stores exactly one reference to an **exact published `PSP-PIANO` Practice Page**.

The Little Piner profile does not copy Sheet or Worksheet bytes, does not own Practice Page order/format, and does not store raw media keys as Piano Sheet identity. `PSP-PIANO` remains authority for the Practice Resource/version/page and its Sheet/optional Worksheet representations.

If the referenced Practice Page later receives a newer published Practice Resource version, the historical Little Piner SyllabusVersion keeps its original exact reference.

## TOS projection

TOS consumes one published A+B+C profile and resolves visibility from canonical Session curriculum/Path + authorized Workforce/Access context:

- Little Piner Art-facing context -> **A + B**;
- Little Piner Piano-facing context -> **B + C**.

Block B is the same canonical worksheet collection in both projections. TOS must not create, fork, or persist a second B copy.

TOS is a **read-only published-content projection**, not the authoring surface. Staff may read rich content, preview/print worksheets, and open the linked Piano Sheet/Worksheet representation permitted by `PSP-PIANO` and Access Control.

UI visibility is not authorization. Role labels, job titles, email allowlists, Workforce identity alone, or client-provided Path claims must never choose A+B versus B+C. The projection discriminator is resolved from the stored Session/curriculum context.

## Authoring and publication model

Little Piner uses the same local-first lifecycle as the other syllabus-content profiles:

1. local working draft — private, disposable authoring state;
2. canonical DRAFT — synchronized through governed Core commands;
3. immutable PUBLISHED profile frozen with the exact parent SyllabusVersion.

The local workspace presents A+B+C in one composition flow. Founder or curriculum lead sets all three once before review/publish; separate LPA/LPP authoring screens are not canonical.

The local workspace never writes D1 directly. Save/review/publish must cross Core authorization, revision, validation, and audit boundaries.

## Domain rules

- `PLT-SYLLABUS` owns shared Syllabus identity/version/publication and the neutral `HOUSE_CURRICULUM / little-piner` owner identity once the approved owner-model extension is implemented.
- `PSP-LP-SYL` owns only the Little Piner A+B+C profile semantics.
- `PSP-ART-SYL` does not own Little Piner Block A or B.
- `PSP-PIANO-SYL` does not own Little Piner Block B or C.
- `PSP-PIANO` owns Practice Resource/Page, Sheet/Worksheet representations, format and access.
- Media identity/storage stays with the media layer; this profile stores references only.
- Delivery/Session owns dated occurrence and exact SyllabusVersion binding.
- Delivery owns stored Session/Path context used to choose the projection mode; Workforce/Access owns staff identity and authorization to read that context.
- Publishing does not create Session, Attendance, Journey progress, Evidence, Achievement, Collection, or print-completion state.
- No `term_week_id`, clock timetable, or 90-minute delivery shell becomes a Little Piner profile invariant.

## Publish validation

Publish requires a valid parent DRAFT SyllabusVersion, non-empty valid Block A rich content, at least one valid Block B worksheet Media ref, exactly one published Block C Practice Page ref, and no cross-owner or stale-revision conflict.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Little Piner owns one interdisciplinary A+B+C profile. ArtChitect, PianoHouse, Practice, Media, Delivery, Workforce, and shared Syllabus retain their separate authorities.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE at product-contract level. Manage/publish is server-authorized through canonical catalog owner context. TOS projection consumes canonical Session curriculum/Path + authorized Workforce/Access context; UI visibility never authorizes.

### F3. Lifecycle and Time

COMPLETE. Local scratch, canonical DRAFT, immutable PUBLISHED, Session occurrence, and future curriculum-week planning are distinct clocks/lifecycles.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE at requirements level. Save/publish must be revision-safe, retry-safe, validate A+B+C atomically, preserve exact Practice Page reference, and reject stale/cross-owner writes.

### F5. Audit and Change Provenance

COMPLETE at requirements level. Canonical publish records actor, exact Syllabus/version, profile revision, worksheet Media refs, exact Practice Page ref, source/time/correlation. Local keystrokes and printing are not business audit.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. A+B+C grammar is versioned Little Piner curriculum content; R2 bindings/folder-prefix configuration is deployment/editorial infrastructure, not profile identity or Policy Center state.

### F7. Errors, Observability, and Operational Failure

COMPLETE at product-contract level. Stable failures cover missing/stale parent DRAFT, invalid rich content, missing/invalid worksheet refs, missing/unpublished Practice Page, unauthorized owner/scope, cross-owner relation, publish conflict, and dependency unavailable.

## Acceptance Criteria

- One exact Little Piner SyllabusVersion has at most one A+B+C profile.
- Founder/curriculum lead authors A+B+C once in one local composition flow.
- Block A is one structured rich-content document with bounded Họa cụ metadata.
- Block B supports one-or-more worksheet Media refs and is shared, not duplicated.
- Block C references exactly one published `PSP-PIANO` Practice Page without copying Practice media.
- Stored Session curriculum/Path resolves Art to A+B and Piano to B+C; canonical Workforce/Access authorization independently decides whether the staff actor may read that projection.
- TOS never becomes a Little Piner content editor and never treats visibility as authorization.
- Publishing does not schedule a Session or mutate learner/workforce/progression state.
- Historical published profiles remain interpretable after newer worksheet or Practice versions exist.

## Non-goals

- separate Little Piner Art and Little Piner Piano content authorities;
- generic rich-text CMS for all PINO domains;
- generic/unbounded Media CMS or Media storage ownership;
- Piano Practice Resource/Page authoring;
- Session scheduling, Attendance, roster mutation, or print-tracking state;
- learner-specific syllabus copies;
- embedding PINO Week or a 90-minute timetable into Syllabus identity.

## Technical Readiness

`IMPLEMENTING`. The A+B+C profile runtime and neutral owner mapping are locally integrated. Founder-authorized PSP-SYL/F1-MEDIA-PICKER now completes Block B authoring by reusing Core Media authority under `pino-house-syllabus-media-picker-runtime-handoff-v1.md`; Delivery/TOS consumer packets remain separate dependencies.

A future handoff may split Core authoring/publish and TOS read projection into bounded packets while preserving this single owner and A+B+C contract.

## Related

- `../approved/shared-learning-syllabus-catalog.md`
- `../approved/piano-practice.md`
- `little-piner-syllabus-content-boundary.md`
- `pino-house-syllabus-content-founder-review-2026-09-01.md`
