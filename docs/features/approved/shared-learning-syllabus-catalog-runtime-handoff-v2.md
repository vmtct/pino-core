---
title: Shared Learning Syllabus Catalog Runtime Handoff v2 — F1 Profiles
document_type: IMPLEMENTATION_HANDOFF
feature_id: learning-syllabus-catalog
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Bounded F1 continuation subordinate to the approved Shared Learning Syllabus Catalog spec
parent_spec: docs/features/approved/shared-learning-syllabus-catalog.md
completed_predecessor: docs/features/approved/shared-learning-syllabus-catalog-runtime-handoff-v1.md
---

# Shared Learning Syllabus Catalog Runtime Handoff v2 — F1 Profiles

## Purpose

Authorize `PLT-SYLLABUS/F1-PROFILES`, the next bounded continuation after the locally integrated F0 catalog backbone.

F1 adds the platform substrate required by the approved ArtChitect, PianoHouse, and Little Piner syllabus-content profiles without taking their pedagogy or consumer authority.

## Completed predecessor

F0 is merged and locally integrated. Migration `0061_shared_learning_syllabus_catalog.sql`, shared Syllabus/SyllabusVersion lifecycle, BO catalog transport, catalog permissions, immutable publication, audit, and owner-scoped authoring remain the baseline and are not reimplemented here.

## Scope

F1 may:

- extend the canonical curriculum-owner model with `HOUSE_CURRICULUM`;
- create one canonical neutral curriculum owner with code `little-piner`;
- map the existing `little-piner-art` and `little-piner-piano` Paths explicitly to that owner;
- add bounded profile-attachment persistence keyed by exact `learning_syllabus_versions.id`;
- add a server-side profile applicability resolver for `artchitect`, `pianohouse`, and `HOUSE_CURRICULUM / little-piner`;
- add a publication coordinator that refuses generic Syllabus publish when a required profile is absent or invalid;
- add shared fail-closed reference-validation seams for canonical Media assets and exact published PSP-PIANO Practice Pages;
- add migration safety, audit, errors, and focused tests for these invariants.

## Non-goals

F1 does not:

- own ArtChitect rich-content/Họa cụ/worksheet semantics;
- own PianoHouse Practice Page semantics;
- own Little Piner A+B+C semantics;
- implement the local Founder authoring browser or localhost authentication/CORS flow;
- implement ordinary House Session -> exact SyllabusVersion binding;
- implement TOS published-content projection;
- create a generic Media CMS/upload system;
- copy or reinterpret Piano Practice resources/media;
- deploy or mutate production.

## Canonical owner extension

Add `HOUSE_CURRICULUM` as a third `LearningSyllabusOwner` kind.

Do not store `little-piner` directly in `learning_syllabi.owner_id`. Preserve canonical opaque-ID shape by introducing a bounded owner catalog such as:

- `learning_curriculum_owners(id, code, lifecycle, provenance...)`;
- seeded canonical row with `code = little-piner`;
- explicit immutable mapping rows from canonical Path IDs to curriculum-owner ID.

The existing Paths remain unchanged:
- `little-piner-art`;
- `little-piner-piano`.

Both resolve to the same curriculum owner. The stored Delivery Path remains the later projection discriminator; the mapping does not merge or alias the Paths.

Owner identity and mapping are immutable after dependent Syllabus/history exists. Missing, duplicate, inactive, or ambiguous mappings fail closed.

## Access and trust boundary

`HOUSE_CURRICULUM` is not reinterpreted as PATH scope.

Until Access Control has an exact curriculum-owner scope, manage/publish for `HOUSE_CURRICULUM` requires the existing GLOBAL `catalog.learning.manage` / `catalog.learning.publish` grants plus BO surface entitlement.

Path-scoped grants remain valid only for actual `HOUSE_PATH` owners. Clients may not supply a Path claim to authorize a neutral curriculum owner.

## Profile attachment substrate

F1 may persist typed attachment records keyed by exact SyllabusVersion, but the approved child specs remain semantic authority.

Required profile kinds are bounded to:

- `ARTCHITECT`;
- `PIANOHOUSE`;
- `LITTLE_PINER`.

Do not introduce one nullable generic profile blob. Storage may use separate typed tables or equivalent typed repositories. Published attachment state is immutable with its parent published version.

The platform attachment layer owns identity, parent linkage, lifecycle, revision/concurrency, and publication coordination only. Domain fields and validation rules are defined by `PSP-ART-SYL`, `PSP-PIANO-SYL`, and `PSP-LP-SYL` and implemented through bounded adapters.

## Applicability

Server-side applicability is exact and fail closed:

- `HOUSE_PATH / artchitect` requires `ARTCHITECT`;
- `HOUSE_PATH / pianohouse` requires `PIANOHOUSE`;
- `HOUSE_CURRICULUM / little-piner` requires `LITTLE_PINER`.

Other owners keep F0 behavior unless a separately approved profile contract says otherwise.

A client-provided `profileKind` never overrides canonical owner applicability.

## Atomic publication coordinator

The existing generic `publishSyllabusDraft` must not bypass required profile validation.

For an applicable owner, publication succeeds only when, in one governed command boundary:

1. the exact parent SyllabusVersion is the current DRAFT at the expected revision;
2. exactly one compatible required profile attachment exists;
3. the profile adapter validates its approved domain rules and references;
4. all required canonical Media refs are ready and permitted for the profile contract;
5. any PSP-PIANO relation resolves to an exact FROZEN Practice Resource version/page with valid publication certificate;
6. parent publish, profile freeze, audit, and command receipt commit atomically or all fail.

DB-authoritative guards must prevent a direct generic publish from producing a PUBLISHED applicable SyllabusVersion without a valid profile.

Retry with the same idempotency identity and same request returns the same result; changed request conflicts. Stale parent/profile revisions fail closed.

## Shared reference validation seams

Media validation reuses canonical `media_assets` identity/status/delivery class. F1 does not invent raw R2-key identity or an upload workflow.

Practice validation reuses PSP-PIANO owner runtime and exact `(PracticeResourceVersionId, PracticePageId)` identity. The validator must reject DRAFT/unpublished versions, mismatched page/version pairs, invalid publication certificates, and unavailable owner runtime.

## Commands and reads

F1 may add bounded internal/application contracts to:

- resolve curriculum owner for a Path;
- read profile applicability for an exact Syllabus/SyllabusVersion;
- save/replace the current DRAFT profile attachment through its typed adapter;
- read exact profile attachment state for BO/domain adapters;
- publish through the coordinated parent/profile command.

No public/member route is added by F1.
## Persistence and migration safety

Migration is additive. Do not rewrite `0061_shared_learning_syllabus_catalog.sql` or `0063_piano_practice_f0.sql`.

Existing F0 `HOUSE_PATH` and `TOPPI_PROGRAM` rows remain valid. New owner/mapping/profile tables and owner-type support must coexist with historical rows and preserve exact IDs/version history.

No production backfill is authorized. The canonical Little Piner curriculum owner and its two Path mappings may be seeded only as deterministic reference identity, not as published syllabus/profile content.

## Audit and observability

Audit the new owner/mapping seed provenance and coordinated profile publication. Publication audit must identify exact SyllabusVersion, profile kind, profile revision/identity, bounded referenced Media IDs, and exact Practice relation where applicable without copying protected content.

Stable failures include unsupported/missing curriculum owner, ambiguous Path mapping, profile required/missing, profile kind mismatch, stale profile revision, invalid Media ref, unpublished Practice Page, cross-owner relation, dependency unavailable, and coordinated publish conflict.

## Required tests

At minimum cover:

- F0 owners continue working unchanged;
- `little-piner-art` and `little-piner-piano` resolve to exactly one shared neutral owner;
- neither Path can become the shared content owner by aliasing;
- PATH-scoped grants cannot mutate `HOUSE_CURRICULUM`;
- GLOBAL grants can manage/publish the neutral owner;
- applicability resolves exact expected profile kind and rejects client override;
- applicable parent publish without profile fails;
- wrong/multiple profile attachment fails;
- stale parent or profile revision fails;
- invalid/archived Media fails;
- unpublished or mismatched Practice version/page fails;
- coordinated publish is atomic and retry-safe;
- published parent/profile history is immutable;
- non-applicable existing owners retain F0 publication behavior;
- migration portability and governance remain green.

## Delivery boundary

This F1 handoff deliberately stops before Delivery/TOS/local-authoring integration.

After F1 is locally integrated, separate governed continuations may:

- implement the three domain profile payload/services under their existing `PSP-*-SYL` feature identities;
- add ordinary House Session -> exact published SyllabusVersion binding under Delivery authority;
- add the read-only TOS Session projection;
- define a trusted local-authoring authentication/facade flow;
- add a bounded worksheet ingestion/library workflow under Media authority.

## Acceptance

F1 is complete when the shared catalog can safely represent the neutral Little Piner curriculum owner, resolve both Little Piner Paths to it, attach a required typed profile lifecycle to an exact draft version, and fail closed/atomically coordinate publication without assuming domain pedagogy or consumer authority.

## Dependencies and prerequisites

Required before material implementation:

- current `PLT-SYLLABUS` F0 runtime remains present and migration `0061` is intact;
- `PLT-ACCESS` domain contract is available for BO surface and catalog permission enforcement;
- PSP-PIANO published Practice Page owner runtime remains available for exact read/validation;
- canonical Media identity/status/delivery-class reads remain available;
- the Founder-approved `HOUSE_CURRICULUM / little-piner` ownership decision in the approved Little Piner spec remains unchanged.

`PLT-DELIVERY`, TOS projection, local-authoring authentication, and generic Media ingestion are not implementation dependencies for F1 and remain later bounded work.

## Required module and ownership boundary

Keep the continuation inside the shared catalog boundary (`src/modules/catalog` plus its governed BO transport and additive migration).

F1 may add profile-lifecycle/coordinator infrastructure and narrow validation adapters. It must not move Art/Piano/Little Piner pedagogy into Platform, write Delivery tables, mutate Practice-owned tables, or become a Media upload owner.

The child `PSP-ART-SYL`, `PSP-PIANO-SYL`, and `PSP-LP-SYL` specs remain semantic authority for their profile payloads. F1 provides shared attachment/publication mechanics only.

## Lifecycle and time

Curriculum owner lifecycle is stable `ACTIVE -> ARCHIVED` only if later required; the seeded Little Piner owner starts ACTIVE and is not time-windowed.

Profile attachment lifecycle follows its exact parent version: mutable only while the parent is DRAFT, frozen when coordinated publication succeeds, and immutable thereafter. Publication time remains distinct from Delivery effective/session time.

## Mutation safety and concurrency

All owner/mapping/profile mutations use D1-authoritative constraints and optimistic revision checks. The coordinated publish path must be one atomic write boundary and must preserve the existing command-receipt/idempotency semantics.

Concurrent profile saves or publish attempts for one SyllabusVersion must produce at most one valid resulting revision/publication. Cross-owner, stale, duplicate mapping, multiple-profile, or partial-publish states fail closed.

## Errors and operational failure

Use stable domain errors for unsupported or missing curriculum owner, invalid/ambiguous Path mapping, required profile missing, profile kind mismatch, stale profile revision, invalid Media reference, unpublished/mismatched Practice relation, cross-owner relation, dependency unavailable, and coordinated publish conflict.

No error response may leak protected media details, unpublished rich content, or internal storage keys.

## Policy and configuration implications

No new Policy Center stream is introduced. Profile applicability and publication completeness are versioned catalog invariants, not mutable policy.

Environment bindings/secrets remain deployment configuration. Little Piner owner code and canonical Path mappings are seeded reference identity, not operator-editable config.

## Rollout and rollback safety

F1 is additive and local-first. Do not deploy production as part of this handoff.

Rollback before production means reverting the F1 code/migration branch while leaving F0 `0061` history untouched. After any environment contains F1 data, rollback must preserve owner/profile history and may disable new commands rather than drop or reinterpret rows.

No automatic legacy backfill or House Session cutover is permitted.

## Implementation stop conditions

Stop and require reconcile if implementation would:

- reinterpret either Little Piner Path as the shared content owner;
- require a new Delivery Path `little-piner`;
- widen PATH authorization to cover `HOUSE_CURRICULUM` by convention;
- modify Practice-owned publication/media semantics;
- require direct browser-to-D1 or production credentials;
- introduce a generic profile JSON blob that erases typed domain contracts;
- require destructive migration of F0 or legacy syllabus history;
- encounter main drift in Access, Media, Practice, or shared catalog contracts that changes an approved invariant.

## Independent audit

Before merge, run an independent PRE-MAIN review on the exact head. The audit must inspect owner identity/mapping, authorization scope separation, generic-publish bypass prevention, profile immutability, Practice/Media trust boundaries, migration safety, and absence of Delivery/TOS/local-auth authority creep.

Unresolved P0/P1 security, correctness, data-history, authorization, or approved-spec drift is HOLD.

## Validation commands

Required local validation on the implementation head:

- `npm run types`
- `npm run migrate:local`
- focused shared Syllabus/Profile tests
- focused Access authorization tests for GLOBAL vs PATH behavior
- focused PSP-PIANO relation validation tests
- `npm run verify:feature-contracts`
- `npm test` or the repository's full canonical verify command
- `git diff --check`

Exact-head CI must pass before merge readiness.

## Definition of Done — F1 readiness

F1 is done only when:

- neutral `HOUSE_CURRICULUM / little-piner` identity is canonical and both existing Little Piner Paths resolve to it exactly;
- F0 HOUSE_PATH/TOPPI_PROGRAM behavior remains compatible;
- profile applicability and attachment lifecycle are server-owned and fail closed;
- generic publish cannot bypass a required profile;
- coordinated publish is atomic, retry-safe, revision-safe, audited, and immutable after publication;
- Media and Practice references are validated through their existing authorities;
- PATH scope is not widened to neutral curriculum ownership;
- migration portability, focused tests, governance, full verify, exact-head CI, and independent audit pass;
- no Delivery/TOS/local-authoring/production authority is added.
