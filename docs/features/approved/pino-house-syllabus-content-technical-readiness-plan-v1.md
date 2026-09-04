---
title: PINO House Syllabus Content Technical Readiness Plan v1
document_type: TECHNICAL_READINESS_PLAN
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: NOT_READY
canonical_repo: pino-core
authority: Technical readiness plan subordinate to PSP-ART-SYL, PSP-PIANO-SYL, PSP-LP-SYL and PLT-SYLLABUS
parent_specs: docs/features/approved/art-syllabus-content.md, docs/features/approved/piano-syllabus-content.md, docs/features/approved/little-piner-syllabus-content.md
---

# PINO House Syllabus Content — Technical Readiness Plan v1

## Purpose

Prepare a bounded future implementation handoff without opening implementation authority.

This plan covers:

- `PSP-ART-SYL` — ArtChitect rich content + worksheets;
- `PSP-PIANO-SYL` — PianoHouse exact published Practice Page relation;
- `PSP-LP-SYL` — Little Piner A+B+C authored once.

Parent specs win on conflict. `TPP-SYL` is out of scope.

## Current readiness reconciliation — 2026-09-02

This reconciliation records evidence only; it does not promote any child feature to implementation-ready.

| Gate | Current assessment | Evidence / remaining work |
| --- | --- | --- |
| 1. Shared Syllabus backbone | **SATISFIED** | `PLT-SYLLABUS` is canonical `IMPLEMENTED / LOCAL_INTEGRATED` on `main` after PR #465 merged as `4072727`. Child readiness may now evaluate the remaining profile, trust-boundary, Delivery, and Little Piner ownership gates without a parent-merge dependency. |
| 2. Typed-profile publish composition | **SATISFIED** | Core PR #477 locally integrates exact-owner profile applicability, required-profile fail-closed publication, and an atomic parent/profile publish coordinator with concurrent losing-writer rollback coverage. |
| 3. Local authoring authentication/origin | **OPEN** | Canonical BO/TOS principals and Access scopes exist, but no approved localhost/browser-origin token or CORS contract exists for the local authoring workspace. |
| 4. Worksheet Media library/ingestion | **OPEN** | Generic Media identity/storage exists and ADR 0008 keeps ingestion trusted/internal. Piano protected-media ingest is domain-specific and must not be reused as an Art/Little Piner worksheet CMS by convention. |
| 5. House Delivery exact-version binding | **F2 AUTHORIZED / IMPLEMENTATION OPEN** | `PLT-DELIVERY/F2-HOUSE-SYLLABUS-BINDING` is the bounded continuation: persist one exact published shared SyllabusVersion on ordinary `HOUSE_PATH` Sessions, including neutral Little Piner owner mapping, while legacy `primary_syllabus_id` remains compatibility state. TOS projection remains separately gated. |
| 6. Exact published Practice Page validation | **AVAILABLE** | Current `PSP-PIANO` owner runtime exposes exact Practice Resource version/page identity and fail-closed published-version resolution. Child code can validate the exact resource/version/page without copying media. |
| 7. Little Piner parent ownership | **SATISFIED** | Core PR #477 locally integrates the neutral `HOUSE_CURRICULUM / little-piner` owner plus explicit fail-closed mappings from `little-piner-art` and `little-piner-piano`; the delivery Paths remain distinct identities. |

Until all remaining OPEN implementation rows are resolved, all three feature handoffs remain `NOT_READY`.

## Founder decision - Little Piner neutral curriculum owner

Founder approval on 2026-09-02 freezes the canonical ownership shape:

- curriculum owner kind: `HOUSE_CURRICULUM`;
- canonical curriculum owner key: `little-piner`;
- one shared Little Piner Syllabus/version lineage is owned by `HOUSE_CURRICULUM / little-piner`;
- one exact A+B+C profile attaches to each exact version in that lineage;
- existing Paths `little-piner-art` and `little-piner-piano` remain distinct Delivery Path identities and are not renamed, merged, or aliased;
- Delivery resolves both Paths to the same curriculum owner, then uses the stored Path to select projection: Art -> A+B, Piano -> B+C.

This decision explicitly rejects the other candidate shapes: neither existing Path becomes the content owner, the A+B+C profile is not duplicated across two Path-owned versions, and no new delivery Path named `little-piner` is introduced.

`PLT-SYLLABUS/F1-PROFILES` owns the shared owner-model and mapping implementation fail-closed. Until F1 is locally integrated, clients must not emulate the mapping, attach across owners, or infer the curriculum owner from display names.

Non-negotiable behavior:

- authoring remains one logical A+B+C composition flow;
- Block B remains one canonical worksheet collection, never two divergent copies;
- TOS projection remains `little-piner-art -> A+B` and `little-piner-piano -> B+C` from stored Delivery context;
- Workforce/Access authorization remains independent from the projection discriminator;
- historical published curriculum remains addressable by exact immutable identity.

## Required implementation packets

### Packet 1 — Core profile persistence and publication coordinator

Future Core work may add typed domain-profile persistence keyed by exact `learning_syllabus_versions.id`. The Little Piner owner decision is frozen; implementation must add the neutral `HOUSE_CURRICULUM / little-piner` owner + Path mapping seam before Little Piner publication is enabled.

Required semantics:

- at most one profile of the applicable type per exact SyllabusVersion;
- DRAFT profile data is editable only while the parent version is DRAFT;
- PUBLISHED parent/profile meaning is immutable;
- profile save is revision-safe and retry-safe;
- profile references are validated through their owning domain;
- no consumer writes profile tables directly;
- Core resolves profile applicability from canonical curriculum-owner context, not a client-supplied profile type;
- for Paths where a profile is required, the ordinary parent publish command must fail closed unless the applicable profile passes validation;
- one owner-side publish coordinator commits parent publication, profile publication state, audit, and replay evidence atomically.

The known v1 applicability set is bounded by canonical curriculum-owner and Path mapping:

- `artchitect` -> ArtChitect profile;
- `pianohouse` -> PianoHouse profile;
- `HOUSE_CURRICULUM / little-piner` -> Little Piner profile; `little-piner-art` and `little-piner-piano` are mapped Delivery consumers of that owner and select A+B or B+C respectively.

Technical table/module names may be chosen by the handoff, but ArtChitect, PianoHouse, and Little Piner must remain distinct typed contracts rather than one nullable generic profile blob.

### Packet 2 — Local authoring workspace transport

The reviewed authoring UX remains local-first, but local storage is never runtime truth.

A future handoff must define authenticated Core reads/commands for:

- resolve exact Syllabus/current DRAFT;
- load/save the server-resolved applicable typed profile;
- validate referenced Media or Practice Page identities;
- `Save for Review` with revision/precondition;
- explicit publish through the same parent/profile publication coordinator used by every trusted authoring surface.

The local workspace must not receive production D1 credentials. The handoff must freeze:

- browser origin policy for the authorized local workspace;
- credential/token transport and expiry;
- mapping from authenticated identity to canonical `AccessPrincipal`/StaffMember where applicable;
- `catalog.learning.manage` / `catalog.learning.publish` enforcement in exact owner context;
- CSRF/CORS behavior and failure semantics;
- no authority derived from localhost origin, UI route, job title, or client-selected Path.

### Packet 3 — Trusted worksheet Media library seam

ArtChitect and Little Piner authoring need a bounded trusted worksheet-selection contract. The handoff must define either an existing trusted Media ingestion path that is safe for this purpose or a new bounded internal editorial adapter under Media authority.

Required rules:

- canonical profile stores only `MediaAssetId` references;
- accepted asset state/class/MIME are server-validated;
- picker folders/tags are editor configuration, never curriculum identity;
- no raw R2 object key or public URL is accepted as a profile reference;
- no generic public upload endpoint is introduced;
- Piano protected-member ingest remains PSP-PIANO-specific unless Media authority explicitly generalizes it.

### Packet 4 — House Delivery exact SyllabusVersion binding + TOS projection

This packet belongs to Delivery/TOS integration authority, not profile persistence. It must extend ordinary `HOUSE_PATH` delivery without reusing the `OPEN_STUDIO_DISCOVERY` exception as a shortcut.

Future read projection must:

- bind or resolve one exact published shared SyllabusVersion for the dated House Session under Delivery authority;
- preserve existing House Path/Running Class/commercial semantics;
- never infer the shared version from “latest published” at TOS read time;
- resolve projection mode from persisted canonical Path context;
- authorize the authenticated staff actor through canonical Workforce/Access context;
- ArtChitect -> return Rich + all worksheets;
- PianoHouse -> return the exact published Practice Page relation;
- Little Piner Art-facing context -> return A+B;
- Little Piner Piano-facing context -> return B+C;
- never return a hidden Little Piner block merely because the client requests it;
- keep learner roster and attendance separate from curriculum-content identity.

TOS remains read-only for these profiles.

### Packet 5 — Composed regression and independent audit

The final implementation packet must compose parent Syllabus publication, typed profile persistence, exact foreign references, House Delivery binding, local authoring transport, and TOS projection. It must not infer readiness from isolated green unit tests.

## Profile-specific validation seams

### ArtChitect

Publish requires:

- one valid bounded structured rich-content document;
- at least one ordered provider-neutral worksheet Media reference;
- bounded multi-value Họa cụ tags;
- all required Media references resolvable through the trusted Media seam.

### PianoHouse

Publish requires exactly one reference equivalent to:

- `practiceResourceId`;
- exact `practiceResourceVersionId`;
- exact `practicePageId`.

Validation must resolve the exact version through the `PSP-PIANO` owner service, require verified `PUBLISHED` state, require the resource/version identity to match, and require the page to belong to that exact version. Raw Sheet/Worksheet URLs, copied media payloads, or R2 keys are invalid profile identity.

### Little Piner

After the Founder review hold is resolved, publish requires all three canonical parts together:

- A: one valid structured rich-content document + bounded Họa cụ tags;
- B: at least one ordered provider-neutral worksheet Media reference;
- C: exactly one exact published PSP-PIANO Practice Resource version + Practice Page relation.

A, B, and C are one logical publication unit. Partial publication is invalid. Block B has one canonical ordered collection and is never copied into separate Art/Piano content authorities.

## Atomic publication requirement

The handoff must define one transaction boundary where the parent SyllabusVersion and its server-resolved required typed profile succeed or fail together.

For an applicable House Path:

- generic parent publish cannot bypass child-profile validation;
- a profile cannot become published after its parent publish has already committed without it;
- a parent cannot publish when its required profile is missing or invalid;
- replay with the same request is idempotent;
- changed payload with the same idempotency identity conflicts;
- parent/profile publish audit and durable state are committed atomically;
- published parent/profile history remains immutable.

## Explicit blockers before a handoff can become READY

1. **Parent canonicalization — SATISFIED:** `PLT-SYLLABUS` is canonical `IMPLEMENTED / LOCAL_INTEGRATED` on `main` after PR #465 (`4072727`).
2. **Profile applicability + publish coordinator — SATISFIED:** Core PR #477 implements owner-side typed-profile applicability plus atomic parent/profile publication, including bypass prevention and concurrent losing-writer rollback.
3. **Local authoring trust boundary:** freeze browser origin, credential/token, CORS/CSRF, actor mapping, and server authorization contract.
4. **Worksheet Media trust boundary:** freeze a trusted internal ingestion/library selection contract under Media authority.
5. **House Delivery binding - F2 AUTHORIZED / IMPLEMENTATION OPEN:** implement `PLT-DELIVERY/F2-HOUSE-SYLLABUS-BINDING` so ordinary `HOUSE_PATH` Sessions persist one exact published shared SyllabusVersion before TOS content consumers rely on it.
6. **Practice Page seam:** owner-service contract is available; the handoff must name and test the exact fail-closed validation adapter rather than create a second Practice model.
7. **Little Piner neutral owner implementation — SATISFIED:** Core PR #477 implements `HOUSE_CURRICULUM / little-piner` plus explicit fail-closed mappings from `little-piner-art` and `little-piner-piano`; no client-side aliasing or cross-owner attachment is required.

With blockers 2 and 7 closed by PLT-SYLLABUS/F1, the bounded Core persistence packet may proceed under the three child runtime handoffs frozen on 2026-09-04. Browser auth/CORS, trusted worksheet ingestion/library, Delivery F2, and TOS projection remain later consumer/integration gates and are not silently included. The child registry entries may therefore be `IMPLEMENTING` with `READY_FOR_IMPLEMENTATION` handoffs while remaining below `LOCAL_INTEGRATED` and `PRE_AUDIT_READY`.

## Required composed tests for a future handoff

Core publication:

- server resolves applicable profile type from canonical owner context;
- applicable parent publish without a valid profile fails closed;
- stale profile or parent revision fails closed;
- invalid/unpublished Media or Practice Page reference blocks publish;
- parent + profile publication is atomic and retry-safe;
- published profile history remains immutable;
- Little Piner B has one canonical ordered collection.

Practice relation:

- exact resource/version/page validation accepts only a verified published version;
- page from another version or resource is rejected;
- historical profile keeps the exact old relation after a newer Practice version publishes;
- no Practice media identity is copied into the Syllabus profile.

House Delivery/TOS:

- exact Session/SyllabusVersion resolution comes from persisted Delivery authority, not latest-catalog inference;
- ArtChitect returns Rich + Worksheets only;
- PianoHouse returns the selected Practice Page relation only;
- Little Piner Art returns A+B and Piano returns B+C with server-side projection enforcement;
- wrong client-requested projection mode cannot reveal hidden blocks;
- staff authorization is checked independently of projection mode;
- mobile asset viewer/print works without authoring capability;
- learner roster does not create per-learner curriculum copies.

Local authoring:

- browser origin alone grants no authority;
- unauthorized owner/manage/publish requests fail closed;
- no production D1 credential is delivered to the local workspace;
- `Save for Review` and publish honor revision/precondition semantics.

## Non-goals

No calendar/TermWeek allocation authority, attendance mutation, learner progress mutation, generic Media CMS, Practice redesign, Toppi content, silent Little Piner ownership migration, or production deployment is authorized by this readiness plan.
