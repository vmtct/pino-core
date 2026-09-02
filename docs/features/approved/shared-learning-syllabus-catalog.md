---
title: Shared Learning Syllabus Catalog
feature_id: learning-syllabus-catalog
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved shared catalog backbone for teachable learning-unit identity and publication across PINO House and Toppi
surfaces: pino-core, pino-team-os, pino-web, piner
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0030-piano-member-content-and-delivery-topology.md, docs/adr/0037-pino-umbrella-canonical-ownership-and-toppi-boundary.md, docs/adr/0039-child-open-studio-and-toppi-acquisition-boundary.md
code_modules: src/modules/catalog; src/transport/bo/learning-syllabus-transport.ts
---

# Shared Learning Syllabus Catalog

## Scope classification

`PLT-SYLLABUS` is a shared Platform `PRODUCT_CAPABILITY`.

It supersedes the historical `PLT-SYLLABUS-LEGACY` snapshot as the canonical authority for future Syllabus behavior. The legacy document remains historical evidence only.

## Bounded runtime implementation status

F0 Core and Team BO runtime are merged and locally integrated. Canonical main contains migration `0061_shared_learning_syllabus_catalog.sql`, the shared catalog domain/application service, governed BO transport, and the Team OS `Learning -> Syllabus` authoring desk.

The integrated F0 proves stable Syllabus identity, DRAFT/PUBLISHED version lifecycle, create/save/publish/archive/read contracts, catalog permissions, immutable publication/history, audit provenance, and bounded owner-scoped BO authoring.

Founder-approved continuation `F1-PROFILES` is implementation-ready under `shared-learning-syllabus-catalog-runtime-handoff-v2.md`. F1 extends the same platform authority with neutral House curriculum ownership, profile attachment lifecycle/applicability, and atomic profile-aware publication. It still does **not** authorize Delivery/TOS consumer cutover, local-authoring authentication, generic Media CMS behavior, production deployment, or domain pedagogy ownership.

The capability intentionally overlaps consumer domains without taking their authority:

- Learner Journey owns progression grammar, checkpoints, prerequisites, assessment, and recognized learner progress.
- Member Content Access owns protected digital-content entitlement and practice-media access.
- Delivery owns dated occurrence, Session materialization, and dated Syllabus binding for PINO House.
- Open Studio owns child-learner PLG eligibility, Pass, Listing lifecycle, and the Open Studio-specific discovery/participation contract, including Toppi child discovery under ADR 0039.
- Toppi owns Toppi Session, Attendance, Evidence, ProgressionDecision, Specialty, Enrollment, Level/Service Unit lifecycle, and post-conversion paid-learning semantics.

## Intent

Provide one shared, versioned catalog backbone for teachable learning units across PINO House and Toppi.

Doctrine:

> Syllabus identifies the learning unit. Domain-specific content modules define how that unit is taught.

A Syllabus answers “what learning unit is this?” It does not attempt to model the union of every subject’s pedagogy.

Examples:

- Toppi: a Syllabus may later compose slides, worksheet, teacher script, block usage, and level-fit through a Toppi-specific profile.
- ArtChitect: an exact SyllabusVersion composes one structured rich-content document, Họa cụ tags, and worksheet Media references through `PSP-ART-SYL`.
- PianoHouse: an exact SyllabusVersion relates to one exact published PSP-PIANO Practice Page through `PSP-PIANO-SYL`; Practice retains Sheet/Worksheet/media authority.
- Little Piner: an exact SyllabusVersion composes one interdisciplinary A+B+C bundle through `PSP-LP-SYL`; TOS projects A+B or B+C from canonical Session curriculum/Path + authorized Workforce/Access context without duplicating Block B.

The shared catalog stays thin enough that these specializations can evolve independently without creating a nullable mega-schema.

## Canonical concept separation

Three layers are explicit:

1. **Catalog identity — PLT-SYLLABUS**
   - stable Syllabus identity;
   - curriculum-owner association;
   - title/catalog metadata;
   - immutable published versions;
   - publication/provenance.

2. **Domain profile — owning learning domain**
   - Toppi lesson profile;
   - Art lesson plan;
   - Piano lesson content;
   - Little Piner specialization;
   - future learning-domain structures.

3. **Content assets — Media/content owners**
   - slides;
   - worksheets;
   - sheet music;
   - protected practice pages;
   - images/audio/video;
   - other domain-owned artifacts.

Consumers may reference one exact Syllabus version without understanding every profile attached to it.

## Canonical identity

### Syllabus

A `Syllabus` is the stable identity of one teachable learning unit.

Minimum semantics:

- stable opaque `syllabusId`;
- stable human-managed `code` unique inside one curriculum owner;
- `ownerType`;
- `ownerId`;
- lifecycle `ACTIVE | ARCHIVED`;
- revision;
- create/archive provenance.

F0 owner types are:

- `HOUSE_PATH` - ownerId references a canonical PINO House Path opaque ID;
- `TOPPI_PROGRAM` - ownerId is the canonical stable TPP-ENR `ToppiProgramCode` (`CONFIDENT_COMMUNICATION | LANGUAGE_FOUNDATION`).

F1 adds:

- `HOUSE_CURRICULUM` - ownerId references a canonical neutral curriculum-owner opaque ID. The first approved owner has stable code `little-piner`; the two existing Little Piner delivery Paths map explicitly to that owner and remain distinct delivery identities.

The shared model does not require `path_program_id`, `curriculum_week`, one 12-week cycle, or one global lesson numbering grammar.

### SyllabusVersion

A `SyllabusVersion` is one exact authored version of the unit.

Minimum common payload:

- `syllabusVersionId`;
- parent `syllabusId`;
- positive monotonic `versionNumber`;
- `DRAFT | PUBLISHED`;
- `title`;
- nullable `shortDescription`;
- nullable `publicDescription`;
- bounded tags/topics metadata;
- nullable canonical thumbnail/cover Media references;
- bounded source/provenance metadata;
- author/publisher identity and timestamps.

Published versions are immutable.

A new edit after publication creates a later DRAFT version. Publishing that version never rewrites earlier published versions.

There may be at most one current DRAFT version per Syllabus.

## Title and presentation

The Syllabus title is the canonical title of the learning unit, not necessarily the final marketing title of every dated Session or Open Studio Listing.

A consumer may present a bounded display override without changing curriculum identity, for example:

- Syllabus: `Color Harmony`
- Open Studio display title: `Vẽ Khu Rừng Mùa Thu`

Presentation override never changes the referenced Syllabus version.

## Behavior

Authorized staff can:

- create a Syllabus under an allowed curriculum owner;
- create/edit its current DRAFT version;
- review catalog metadata and exact version history;
- publish a DRAFT as an immutable version;
- create the next DRAFT from a published version;
- archive the stable Syllabus identity when it should no longer be selected for future work.

Consumers can:

- resolve exact published versions by ID;
- list bounded published catalog projections by curriculum owner;
- bind/reference exact versions through their own authority;
- retain historical references indefinitely.

## Domain rules

- Published versions are immutable.
- DRAFT versions are never public authority.
- Syllabus is reusable and is not inherently a dated Session.
- No global `curriculumWeek` invariant exists.
- No Syllabus completion automatically changes learner progression.
- No `isPremium` or entitlement state belongs to Syllabus.
- Syllabus does not own Attendance, Diary, Evidence, Booking, Registration, Subscription, Service Units, or Open Studio Pass.
- Domain-specific payloads do not expand the shared core schema by default.
- Cross-owner attachment is rejected server-side.
- Archived Syllabi remain readable for historical references but are excluded from ordinary future authoring/selection.
- Toppi is a first-class curriculum-owner domain of the shared catalog, while Toppi progression/delivery semantics stay Toppi-owned. `TOPPI_PROGRAM` owner validation consumes the stable TPP-ENR ProgramCode contract and does not invent a separate Program ID or lifecycle.

## Consumer boundaries

### PINO House Delivery

Delivery may bind an exact published Syllabus version to future dated delivery authority and snapshot that exact version into materialized Session context.

Publishing a newer Syllabus version does not automatically update existing or already-planned delivery. A future delivery-binding change is an explicit Delivery decision.

### Learner Journey

Journey may consume Syllabus context when interpreting learning facts, but Journey owns topology, levels/checkpoints, prerequisites, milestone criteria, assessment, and learner progress.

`Syllabus completed -> level changed` is never a generic Syllabus rule.

### Member Content Access

Syllabus may reference content context, but Member Content Access decides what protected member media/capabilities a learner can actually open. Syllabus has no `isPremium` shortcut.

### Open Studio

An Open Studio Listing may reference only a published exact Syllabus version compatible with its Session/domain context. A Toppi child-discovery Listing resolves a published Syllabus with owner type `TOPPI_PROGRAM`; its ownerId is the stable TPP-ENR `ToppiProgramCode` under ADR 0039.

For the separately approved `TPP-OS` consumer migration, Delivery binds that exact published version into an `OPEN_STUDIO_DISCOVERY` Session via `learning_syllabus_version_id`; the Session has no House Path and Open Studio Listing inherits that exact binding rather than fabricating a legacy House `syllabus_id`. This is a bounded new-consumer seam only and does not migrate current House Session/Open Studio rows.

Open Studio owns experience type, Pass, eligibility, child-discovery acquisition, and its Open Studio-specific participation contract while Delivery/Participation retain their underlying capacity/Registration/Booking/Attendance authority.

### Toppi

Toppi uses the same catalog identity/version model for learning units while retaining ownership of:

- ToppiSession;
- ToppiAttendance for recurring Toppi delivery;
- EvidenceObservation;
- ProgressionDecision / ToppiLevel;
- Toppi Specialty;
- Toppi Enrollment / LevelPackage / Service Unit lifecycle and explicit conversion decision;
- A/B/C instructional orchestration.

Toppi child Open Studio discovery does not create a parallel Toppi Registration/Open Studio authority; it composes `PLT-OPEN-STUDIO` through the bounded `TPP-OS` integration.

Toppi-specific slides, worksheets, supported blocks, level fit, source unit, and teacher-script structures belong in a Toppi-specific Syllabus profile/module, not the generic catalog row.

## UX implications

Primary authoring surface is BO desktop under the existing Learning/Operations control-plane structure.

The BO experience should provide:

- Syllabus catalog list with curriculum owner filters;
- create Syllabus;
- edit current DRAFT;
- version history;
- explicit Review & Publish;
- archive;
- publication impact explanation.

Publish UX must communicate that publication:

- makes an exact version selectable by authorized consumers;
- does not rewrite existing Sessions/Listings/history;
- does not grant learner entitlement;
- does not cause Journey progression.

Public/member surfaces receive only public-safe fields from published versions.

## Access control

Approved permission keys:

- `catalog.learning.view`
- `catalog.learning.manage`
- `catalog.learning.publish`

Scope:

- `catalog.learning.view`: `GLOBAL`, `PATH`, and future exact Toppi-program context through canonical context resolution;
- `catalog.learning.manage`: `GLOBAL` or the canonical curriculum-owner scope;
- `catalog.learning.publish`: intentionally separate from manage and requires the same or stronger curriculum-owner context.

BO entry requires canonical BO surface entitlement separately. UI placement is never authorization.

Direct API attempts that reference another curriculum owner, a DRAFT version where published authority is required, or a stale revision fail closed.

## Lifecycle and time

Syllabus:

`ACTIVE -> ARCHIVED`

SyllabusVersion:

`DRAFT -> PUBLISHED`

Published is terminal and immutable.

Archive is not delete. Historical references remain valid.

Created time, last draft edit time, publication time, archive time, consumer delivery effective time, and Session occurrence time remain distinct.

## Mutation safety

Implementation must guarantee:

- one stable identity per `(ownerType, ownerId, code)`;
- unique positive version number per Syllabus;
- at most one DRAFT version per Syllabus;
- publish cannot mutate a previously published version;
- stale draft edits fail with revision conflict;
- publish is idempotent/retry-safe;
- cross-owner references fail;
- required audit and state commit atomically;
- archive cannot erase historical consumer references.

## Audit and provenance

Material events include:

- Syllabus created;
- Syllabus version published;
- Syllabus archived;
- privileged correction/migration where applicable.

Routine draft keystrokes/autosave need observability but do not require noisy business audit for every field mutation.

Publish audit records actor, Syllabus, version, curriculum owner, prior published version if any, source/provenance, published time, and correlation ID.

## Policy / configuration classification

### `INVARIANT`

- Syllabus is teachable-unit identity, not dated participation truth.
- published versions are immutable;
- domain-specific pedagogy stays outside the shared base model;
- no global curriculum-week grammar;
- publish does not imply delivery, entitlement, attendance, or progression;
- history remains interpretable against the exact referenced version.

### `POLICY`

No v1 Syllabus business rule is required to be a Policy Center stream.

If a later domain introduces time-varying rules about who may publish or how catalog exposure behaves, that rule requires a separate typed Policy decision rather than being hidden in Syllabus rows.

### `OPERATIONAL_DECISION`

- authoring a draft;
- choosing title/metadata;
- publishing an approved version;
- archiving a Syllabus;
- creating domain-specific profile content.

### `DEPLOYMENT_CONFIG`

Bindings, storage endpoints, environment identity, and infrastructure configuration only.

## Errors and observability

Stable failure concepts include:

- Syllabus not found;
- curriculum owner not found/unsupported;
- duplicate Syllabus code;
- invalid/stale draft revision;
- published version immutable;
- publish validation failed;
- cross-owner reference denied;
- archived Syllabus unavailable for new binding;
- unauthorized permission/scope/context;
- dependency unavailable;
- media reference unavailable where required.

Diagnostics retain correlation IDs and private technical context without leaking internal notes or unpublished content to public/member clients.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Platform owns stable shared Syllabus identity/version/publication. Domain-specific profiles and consumer semantics remain with their owners.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. BO authoring uses explicit catalog permissions plus BO entry; public/member reads receive only whitelisted published fields.

### F3. Lifecycle and Time

COMPLETE. Stable Syllabus lifecycle, DRAFT/PUBLISHED version lifecycle, immutable publication, archive, and distinct consumer effective/occurrence clocks are explicit.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE at product contract. Uniqueness, single draft, immutable publication, stale revisions, retry-safe publish, and cross-owner enforcement are required.

### F5. Audit and Change Provenance

COMPLETE. Creation, publication, archive, and privileged migration/correction preserve bounded actor/version/owner/source/time provenance.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Stable catalog invariants, operational authoring decisions, possible future typed Policy, and deployment config are separated.

### F7. Errors, Observability, and Operational Failure

COMPLETE. Stable failure classes, private diagnostics, correlation, safe public projection, and fail-closed dependency behavior are defined.

## Migration / supersession direction

The current `syllabi` runtime and `PLT-SYLLABUS-LEGACY` document are migration evidence, not future authority.

Existing 26C Syllabus identities/provenance and dated delivery windows must be preserved through a governed compatibility/migration plan. No legacy row is auto-published merely because it exists.

PianoHouse must not receive invented normalized source data solely to fill the catalog.

Consumer cutover from legacy `syllabi` references to exact shared Syllabus versions is a later bounded integration step after the F0 catalog backbone is implemented and proven.

## Acceptance criteria

- one shared catalog can author both PINO House and Toppi learning-unit identities;
- common catalog rows do not contain a union of slides/timeline/sheet-music fields;
- published versions are immutable and historically addressable;
- no global curriculum-week invariant exists;
- BO separates manage from publish;
- public/member projections never expose DRAFT/internal fields;
- later publication does not rewrite prior consumer history;
- Toppi, Journey, Delivery, Content Access, and Open Studio retain their existing semantic authority;
- legacy Syllabus authority has an explicit canonical successor.

## Non-goals

- generic LMS/course builder;
- Toppi slides/worksheet implementation;
- Art lesson-plan timeline implementation;
- Piano sheet/practice-content implementation;
- Journey progression definition;
- learner entitlement;
- Session/calendar redesign;
- Attendance/Diary;
- Open Studio eligibility/Pass;
- Toppi Enrollment/Attendance/Progression/Open Studio redesign;
- wholesale consumer cutover in the F0 backbone.

## Technical readiness

`READY_FOR_IMPLEMENTATION` for the bounded F1 Profiles continuation defined in `shared-learning-syllabus-catalog-runtime-handoff-v2.md`.

F0 is the completed locally integrated predecessor and remains preserved in `shared-learning-syllabus-catalog-runtime-handoff-v1.md`. F1 does not make the three domain content slices implementation-ready by itself; they remain separately governed and may proceed only after this platform substrate is locally integrated. Delivery/TOS/local-authoring integrations remain later bounded handoffs under their owning features.
