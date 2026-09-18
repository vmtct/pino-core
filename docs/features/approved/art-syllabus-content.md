---
title: Art Syllabus Content
feature_id: art-syllabus-content
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved canonical product contract; runtime implementation remains separately gated
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0008-r2-media-foundation.md, docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0037-pino-umbrella-canonical-ownership-and-toppi-boundary.md
code_modules: src/modules/catalog/application/art-syllabus-profile-service.ts, migrations/0066_pino_house_syllabus_child_profiles.sql
---

# Art Syllabus Content

## Scope classification

`PSP-ART-SYL` owns the **ArtChitect** content profile attached to one exact `PLT-SYLLABUS` SyllabusVersion.

The bounded v1 profile is intentionally small. ArtChitect content is:

1. one structured rich-content document; and
2. one or more referenced worksheet Media assets at publish time.

`PLT-SYLLABUS` continues to own Syllabus identity/version/publication. This profile does not create a second Path, EV, Journey, Session, or Media identity.

## Intent

Let Founder or an authorized Art curriculum lead author the exact teaching content for an ArtChitect Syllabus locally, then publish it through canonical Core review/versioning.

Doctrine:

> The Syllabus carries curriculum identity/framework context. The Art profile carries only the content needed to teach that unit.

## Authoring and publication model

Three states remain distinct:

1. **Local working draft** — private scratch/preview on the Founder workstation; never shared truth.
2. **Canonical DRAFT** — synchronized through governed Core commands for review.
3. **PUBLISHED** — the exact parent SyllabusVersion and Art profile are frozen consistently and become selectable by authorized consumers.

Local authoring never writes D1 directly. Editing after publication creates a later parent DRAFT/profile; historical published content remains immutable.

## ArtChitect profile payload

One ArtChitect profile belongs to one exact parent SyllabusVersion and contains:

- one `richContent` document;
- ordered `worksheetMediaRefs` (DRAFT may be empty; publish requires at least one);
- zero or more normalized `toolTags` (`Họa cụ`) used as filter/search metadata;
- bounded provenance/private authoring metadata required by the shared publication contract.

`richContent` is one document, not a generic ordered lesson-block schema. Its structured rich-text grammar may support headings, paragraphs, emphasis, lists, and expandable/toggle sections. Runtime storage must use a bounded/sanitized structured representation; arbitrary executable HTML is not canonical content.

`worksheetMediaRefs` is a collection, not a single worksheet slot. DRAFT may temporarily contain none, but publish validation requires at least one worksheet for the bounded ArtChitect v1 profile. Authoring may use a folder-scoped Media picker, but the canonical profile stores provider-neutral Media references rather than R2 object keys, public URLs, mutable filenames, or folder paths.

`toolTags` may contain multiple values because one unit may require multiple art tools/materials. They are content-discovery metadata and do not become inventory authority.

## Domain rules

- Parent Syllabus must have a compatible `HOUSE_PATH` owner.
- Published ArtChitect content is immutable with its parent published SyllabusVersion.
- Path/framework/EV identity is inherited/resolved from canonical curriculum context and is not duplicated as mutable profile fields merely to drive the editor.
- There is no generic Art lesson-block/timing schema in v1.
- Worksheet assets remain Media references. PSP-SYL/F1-MEDIA-PICKER may invoke a bounded Core Media ingestion/library capability from BO, but Media remains the owner of bytes, R2 storage, canonical MediaAsset identity, and lifecycle; the Art profile never stores an R2 key.
- A DRAFT may be incomplete, but publish requires at least one valid worksheet Media ref; consumers must never fabricate missing assets.
- Publish never records learner progress, Attendance, Assessment, Achievement, Collection, or Session state.

## Founder-authorized BO Media Picker continuation — 2026-09-05

`PSP-SYL/F1-MEDIA-PICKER` completes authoring without changing profile authority. In BO, an authorized Manager may upload a worksheet or choose an already-canonical worksheet from a bounded Media Library. Upload returns only canonical `MediaAssetId` plus display metadata; browser and profile payloads never receive R2 bucket/object-key authority.

The picker exposes only Core-valid worksheet candidates: `ready`, `PROTECTED_MEMBER`, and MIME `application/pdf`, `image/png`, `image/jpeg`, or `image/webp`. Image/PDF preview is resolved by canonical Media ID through the protected BO facade. Upload retries are idempotent, errors remain visible/retryable, and ordered worksheet references can be reordered or removed before profile save. Existing profile save/publish validation remains the final authority.

This is a bounded authoring adapter, not a generic Media CMS. The BO surface may list only assets readable from the configured protected-member media store; absence from the picker does not change Media identity or historical profile truth.

## TOS published projection

TOS is a **read-only consumer** after publication. After Delivery resolves the stored Session curriculum/Path and Access Control authorizes the staff actor, it may show:

- the published rich content;
- `Họa cụ` tags;
- all referenced worksheets;
- worksheet preview/print actions.

Content remains Session-level curriculum context. TOS roster visibility does not create per-learner copies of the Syllabus/profile. UI visibility is not authorization.

## Little Piner composition boundary

The Founder-reviewed Little Piner authoring model is one combined `A + B + C` bundle authored once. Delivery-owned stored Session curriculum/Path chooses the projection (`Art -> A+B`, `Piano -> B+C`); Workforce/Access authorizes the staff reader. That bundle is **not owned by this ArtChitect profile**.

This spec therefore rejects two shortcuts:

- duplicating shared Block B across separate Art and Piano profiles; and
- expanding generic `PLT-SYLLABUS` with Little Piner A/B/C fields.

Canonical ownership of the interdisciplinary Little Piner bundle belongs to `PSP-LP-SYL`; this slice must not duplicate it.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
COMPLETE for the bounded ArtChitect scope. ArtChitect owns rich content + worksheet references; Little Piner A+B+C ownership belongs to `PSP-LP-SYL` and is explicitly outside this slice.

### F2. Access Control, Actor Context, and Trust Zone
COMPLETE at product-contract level. Canonical save/publish reuses catalog manage/publish authority in exact House Path context. TOS read projection requires a Delivery-resolved stored Session curriculum/Path plus canonical staff authorization through Workforce/Access; UI placement never grants access or chooses projection mode.

### F3. Lifecycle and Time
COMPLETE at product-contract level. Local scratch -> canonical DRAFT -> immutable PUBLISHED. Publication remains distinct from TermWeek planning and Session occurrence.

### F4. Mutation Safety, Idempotency, and Concurrency
COMPLETE at requirements level. Save/publish requires revision conflict detection, retry safety, valid Media refs, and atomic parent/profile publication.

### F5. Audit and Change Provenance
COMPLETE at requirements level. Canonical publish records actor, exact Syllabus/version, profile revision, referenced Media, source/time/correlation; local keystrokes are not business audit.

### F6. Policy, Configuration, and Decision Ownership
COMPLETE. Rich content, worksheet selection, and Họa cụ tags are versioned curriculum content. R2 bindings/folder configuration are deployment/editor configuration, not curriculum identity.

### F7. Errors, Observability, and Operational Failure
COMPLETE at requirements level. Stable failures must cover incompatible Path, stale/missing parent DRAFT, malformed rich content, unresolved Media ref, unauthorized manage/publish, publish conflict, and dependency unavailable.

## Acceptance Criteria

- ArtChitect authoring uses one rich-content document plus one-or-more worksheet Media refs at publish time.
- Rich content supports bounded formatting without becoming arbitrary executable HTML.
- Họa cụ is multi-value filter/search metadata, not inventory authority.
- ArtChitect does not require a generic lesson-block/timing schema or direct Journey dependency.
- Published TOS projection is read-only and can preview/print all referenced worksheets.
- Canonical save/publish goes through Core; local UI never writes D1 directly.
- Publication never mutates Session, Attendance, learner progress, Assessment, Achievement, or Collection.
- Little Piner A+B+C is not silently split between Art and Piano ownership.

## Non-goals

- generic Syllabus identity/publication;
- Little Piner A+B+C profile implementation;
- Journey/EV definition ownership;
- generic/unbounded Media CMS or caller-visible R2 prefix contract;
- Session scheduling/Attendance;
- per-learner content copies;
- multi-user realtime editing.

## Technical Readiness

`IMPLEMENTING`. The ArtChitect profile runtime is locally integrated. Founder-authorized PSP-SYL/F1-MEDIA-PICKER now completes BO worksheet attachment by reusing Core Media authority under the bounded handoff `pino-house-syllabus-media-picker-runtime-handoff-v1.md`. `PSP-LP-SYL` remains the separate Little Piner owner.

## Related

- `../approved/shared-learning-syllabus-catalog.md`
- `../../adr/0008-r2-media-foundation.md`
- `../../adr/0029-learner-delivery-greenfield-ontology.md`
