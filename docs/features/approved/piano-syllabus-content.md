---
title: Piano Syllabus Content
feature_id: piano-syllabus-content
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved canonical product contract; runtime implementation remains separately gated
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md
code_modules: src/modules/catalog/application/piano-syllabus-profile-service.ts, migrations/0066_pino_house_syllabus_child_profiles.sql
---

# Piano Syllabus Content

## Scope classification

`PSP-PIANO-SYL` owns the **PianoHouse** content profile attached to one exact `PLT-SYLLABUS` SyllabusVersion.

The bounded v1 profile is deliberately minimal: one exact reference to a **published `PSP-PIANO` Practice Page**. The referenced Practice Page owns its Sheet and optional Worksheet representations.

This slice does not create a second Piano sheet/resource/page model and does not duplicate Practice media.

## Intent

Let Founder or an authorized Piano curriculum lead choose the exact published Practice Page that represents the teachable PianoHouse unit, then publish that relation with the parent SyllabusVersion.

Doctrine:

> Syllabus tells TOS which published Practice Page this unit uses; PSP-PIANO still owns what the Sheet/Worksheet is.

## Authoring and publication model

Three states remain distinct:

1. **Local working draft** — private page-selection scratch/preview; never shared truth.
2. **Canonical DRAFT** — relation synchronized through governed Core commands for review.
3. **PUBLISHED** — the exact parent SyllabusVersion and exact published Practice Page reference are frozen consistently.

Local authoring never writes D1 directly. Editing after publication creates a later parent DRAFT/profile; historical published relations remain immutable.

## PianoHouse profile payload

One PianoHouse profile belongs to one exact parent SyllabusVersion and contains:

- exactly one required `publishedPracticePageRef`;
- bounded provenance/private authoring metadata required by the shared publication contract.

The canonical reference must identify the exact published Practice resource/version/page through the owning `PSP-PIANO` contract. It must not store a raw R2 key, copied Sheet URL, copied Worksheet URL, mutable title, or duplicated page payload as PianoHouse Syllabus content.

## Domain rules

- Parent Syllabus must have a compatible `HOUSE_PATH` owner.
- Referenced Practice Page must belong to an exact published Practice Resource version and be readable through `PSP-PIANO` authority.
- Practice Resource/Page/Sheet/Worksheet identity, format, media, access, and player behavior remain `PSP-PIANO` authority.
- PianoHouse Syllabus content does not own lesson blocks, six-week cadence, repertoire grammar, Journey levels, technique targets, or sheet geometry in v1.
- No direct `PLT-JOURNEY` dependency is required for this profile; any Journey mapping needed to resolve the Practice Page remains inside the owning Practice contract.
- Publish never advances Journey or creates Practice Submission, Attendance, Evidence, Achievement, or Session state.
- Missing required Practice Page blocks publication; consumers must not fabricate substitute sheet media.

## TOS published projection

TOS is a **read-only consumer** after publication. After Delivery resolves the stored Session curriculum/Path and Access Control authorizes the staff actor, it may:

- resolve the exact published Practice Page;
- display the Sheet representation on staff mobile;
- display the optional Worksheet representation when it exists;
- provide full-screen/open/print affordances appropriate to the representation.

TOS never becomes a second Practice CMS and does not copy the Practice Page into Session or learner rows.

## Little Piner composition boundary

The Founder-reviewed Little Piner model is one combined `A + B + C` bundle authored once, where Block C relates to an exact published `PSP-PIANO` Practice Page. That combined bundle is **not owned by this PianoHouse profile**.

This spec rejects duplicating Block B or C into a separate Little Piner Piano profile merely to support Workforce visibility. Canonical ownership of the interdisciplinary Little Piner bundle belongs to `PSP-LP-SYL`.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
COMPLETE for the bounded PianoHouse scope. PianoHouse owns only the Syllabus-to-published-Practice-Page relation; Little Piner A+B+C ownership belongs to `PSP-LP-SYL` and is explicitly outside this slice.

### F2. Access Control, Actor Context, and Trust Zone
COMPLETE at product-contract level. Canonical save/publish reuses catalog manage/publish authority in exact House Path context. TOS projection requires canonical TOS/Workforce authorization; UI visibility never grants Practice access.

### F3. Lifecycle and Time
COMPLETE at product-contract level. Local scratch -> canonical DRAFT -> immutable PUBLISHED. Publishing a new Syllabus version does not rewrite prior Session bindings or prior Practice history.

### F4. Mutation Safety, Idempotency, and Concurrency
COMPLETE at requirements level. Save/publish requires revision conflict detection, retry safety, exact published-page validation, and atomic parent/profile publication.

### F5. Audit and Change Provenance
COMPLETE at requirements level. Publish records actor, exact Syllabus/version, exact Practice resource/version/page reference, time, and correlation. Practice media bytes are never copied into audit.

### F6. Policy, Configuration, and Decision Ownership
COMPLETE. Selecting a Practice Page is versioned curriculum content. Practice format definitions remain `PSP-PIANO` domain definitions; infrastructure bindings remain deployment configuration.

### F7. Errors, Observability, and Operational Failure
COMPLETE at requirements level. Stable failures must cover incompatible Path, stale/missing parent DRAFT, unresolved/unpublished Practice Page, unauthorized manage/publish, publish conflict, and dependency unavailable.

## Acceptance Criteria

- PianoHouse authoring selects exactly one exact published `PSP-PIANO` Practice Page per SyllabusVersion.
- PianoHouse does not duplicate Sheet, Worksheet, Practice Resource, page payload, format, or media identity.
- No generic lesson-block, six-week-cycle, technique, Journey-level, or notation schema is required in this profile.
- Published TOS projection can open the referenced Sheet and optional Worksheet on staff mobile without becoming a Practice CMS.
- Canonical save/publish goes through Core; local UI never writes D1 directly.
- Publication never advances Journey or mutates Practice Submission, Attendance, Evidence, Achievement, or Session state.
- Little Piner A+B+C is not silently split between Art and Piano ownership.

## Non-goals

- Practice Resource/Page/player/access redesign;
- notation or sheet editor;
- Journey level/progression ownership;
- lesson-block/timing authoring;
- Session scheduling/Attendance;
- Little Piner A+B+C profile implementation;
- per-learner content copies;
- multi-user realtime editing.

## Technical Readiness

`APPROVED_NOT_IMPLEMENTATION_READY`. The PianoHouse content shape and foundation boundary are approved. Runtime handoff remains blocked until `PLT-SYLLABUS/F1-PROFILES` is locally integrated and the PianoHouse payload/read adapter is frozen against the existing PSP-PIANO published Practice Page contract. `PSP-LP-SYL` remains the separate Little Piner owner and must not be folded into this slice.

## Related

- `../approved/shared-learning-syllabus-catalog.md`
- `../approved/piano-practice.md`
- `../../adr/0029-learner-delivery-greenfield-ontology.md`
- `../../adr/0030-piano-member-content-and-delivery-topology.md`
