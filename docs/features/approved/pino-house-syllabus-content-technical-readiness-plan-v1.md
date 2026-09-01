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
## Required implementation packets

### Packet 1 — Core profile persistence and authoring contract

Future Core work may add domain-profile persistence keyed by exact `learning_syllabus_versions.id`.

Required semantics:

- at most one profile of the applicable type per exact SyllabusVersion;
- DRAFT profile data is editable only while the parent version is DRAFT;
- PUBLISHED parent/profile meaning is immutable;
- profile save is revision-safe and retry-safe;
- profile references are validated through their owning domain;
- no consumer writes profile tables directly.

Technical table/module names may be chosen by the handoff, but ArtChitect, PianoHouse, and Little Piner must remain distinct typed profile contracts rather than one nullable generic profile blob.
### Packet 2 — Local authoring workspace transport

The reviewed authoring UX remains local-first, but local storage is never runtime truth.

A future handoff must define authenticated Core reads/commands for:

- resolve exact Syllabus/current DRAFT;
- load/save the applicable typed profile;
- validate referenced Media or Practice Page identities;
- `Save for Review` with revision/precondition;
- explicit publish of parent version + required profile in one governed operation.

The local workspace must not receive production D1 credentials. Browser origin/CORS, actor session/token transport, and permission enforcement must be explicit before implementation.
### Packet 3 — TOS published projection

TOS consumes only an exact published SyllabusVersion/profile resolved from canonical delivery context.

Future read projection must:

- resolve Session -> exact published SyllabusVersion through Delivery-owned binding;
- resolve the projection mode from the stored Session curriculum/Path context;
- resolve the authenticated staff actor and read authorization through canonical Workforce/Access context;
- ArtChitect -> return Rich + all worksheets;
- PianoHouse -> return exact published Practice Page relation;
- Little Piner Art-facing context -> return A+B;
- Little Piner Piano-facing context -> return B+C;
- never return a hidden Little Piner block merely because the client requests it;
- keep learner roster and attendance separate from curriculum-content identity.

TOS remains read-only for these profiles.
## Profile-specific validation seam

### ArtChitect

Publish requires:

- one valid bounded structured rich-content document;
- at least one provider-neutral worksheet Media reference;
- bounded multi-value Họa cụ tags;
- all required Media references resolvable.

The handoff must define the trusted worksheet-library ingestion/picker seam. It must not invent a canonical R2 prefix merely from the local prototype.

### PianoHouse

Publish requires exactly one reference that resolves to an exact **published** PSP-PIANO Practice Resource version + Practice Page. Raw Sheet/Worksheet URLs or R2 keys are invalid profile identity.
### Little Piner

Publish requires all three canonical parts together:

- A: one valid structured rich-content document + bounded Họa cụ tags;
- B: at least one ordered provider-neutral worksheet Media reference;
- C: exactly one exact published PSP-PIANO Practice Page reference.

A, B, and C are one profile publication unit. Partial publication is invalid. Block B has one canonical ordered collection and is never copied into separate Art/Piano profile records.

## Atomic publication requirement

A future handoff must choose a transaction boundary where parent SyllabusVersion publication and required typed-profile validation/publication succeed or fail together. A profile must never become published after a parent publish has already committed without it, and a parent must never publish with a profile that fails required validation.
## Explicit blockers before handoff can become READY

1. `PLT-SYLLABUS` F0 must be `LOCAL_INTEGRATED` with exact SyllabusVersion IDs, draft revision, immutable publish, and consumer read contract proven.
2. The parent publish service must expose a supported typed-profile extension/composition seam; child slices must not patch catalog tables directly.
3. Local authoring authentication/origin transport must be specified and server-authorized.
4. Worksheet Media selection must have an approved trusted ingestion/library contract; no unapproved R2 folder prefix may become canonical by convention.
5. TOS projection requires an approved Delivery binding from Session to the exact new published SyllabusVersion; these content slices do not own calendar/session binding.
6. `PSP-PIANO` must expose the exact published Practice Page validation/read seam required by PianoHouse and Little Piner C.

Until these are proven, all three feature handoffs remain `NOT_READY`.
## Required composed tests for a future handoff

Core:

- stale profile revision fails closed;
- invalid/unpublished Media or Practice Page reference blocks publish;
- parent + profile publication is atomic and retry-safe;
- published profile history remains immutable;
- Little Piner B has one canonical collection.

TOS:

- exact Session/SyllabusVersion resolution;
- ArtChitect Rich + Worksheets only;
- PianoHouse Practice Page only;
- Little Piner Art A+B and Piano B+C with server-side visibility enforcement;
- mobile asset viewer/print works without authoring capability;
- learner roster does not create per-learner curriculum copies.

## Non-goals

No calendar/TermWeek allocation authority, attendance mutation, learner progress mutation, generic Media CMS, Practice redesign, Toppi content, or production deployment is authorized by this readiness plan.