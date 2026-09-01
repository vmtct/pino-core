---
title: Toppi Open Studio Acquisition Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: toppi-open-studio-acquisition
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Toppi Open Studio Acquisition Integration spec
parent_spec: docs/features/approved/toppi-open-studio-acquisition.md
---

# Toppi Open Studio Acquisition Runtime Handoff v1

## Purpose

Authorize F0 only: make Toppi a governed Open Studio child-discovery target and provide an explicit post-attendance conversion handoff into `TPP-ENR`.

Parent spec and durable owner specs win on conflict.

## Scope

Implementation may add:

1. the bounded PLT-DELIVERY `OPEN_STUDIO_DISCOVERY` Session compatibility seam and Open Studio dual-mode Listing compatibility needed to represent Toppi discovery without a House Path;
2. canonical resolution that marks an Open Studio Listing as Toppi discovery from its exact published shared Syllabus owner;
3. bounded public projection fields needed to render Toppi discovery in the existing Open Studio acquisition shell;
4. bounded discovery/conversion provenance interpretation and projections; durable successful source-to-Enrollment provenance is written only through the TPP-ENR owner seam below;
5. a staff conversion-candidate read;
6. the narrow TPP-ENR owner extension required for atomic creation-source provenance: optional `creationSource` input, source replay/lookup, and owner-owned persistence;
7. an idempotent `convertOpenStudioParticipationToToppi` command that delegates to that TPP-ENR seam;
8. pino-web Toppi discovery presentation using existing public Registration/capacity contracts;
9. pino-team-os BO conversion action inside the existing Toppi workspace using Core authority.

## Non-goals

Do not implement:

- a new Lead table/service;
- a Toppi-specific Registration or Attendance aggregate;
- automatic conversion from form submission, check-in, or Attendance settlement;
- adult/Afterwork acquisition;
- payment/checkout;
- Toppi placement assessment automation;
- Toppi Session teaching/progression changes;
- Open Studio Pass redesign;
- direct writes from Open Studio code into Toppi persistence;
- TOS conversion action or widening `toppi.enrollment.*` surface applicability;
- production deployment or remote database mutation.

## Dependencies and prerequisites

Require:

- `PLT-OPEN-STUDIO` locally integrated;
- `PLT-SYLLABUS` published-version/owner contract available;
- `PLT-PARTICIPATION` Registration/Booking/Attendance contract available;
- `PLT-DELIVERY` Session and hard-capacity contract available;
- `PLT-MEMBER-AUTH` canonical Student/Guardian contract available;
- `TPP-ENR` enrollment-create domain contract available; this F0 handoff includes the additive owner-owned `creationSource` seam defined by the TPP-ENR parent spec and must land that seam before the orchestration command;
- `PLT-ACCESS`, audit, command receipt, Center/time, and error foundations.

## Module and ownership boundary

`PLT-OPEN-STUDIO`, `PLT-SYLLABUS`, `PLT-DELIVERY`, `PLT-PARTICIPATION`, and `TPP-ENR` remain separate owning modules. The integration may introduce a narrow orchestration/service seam in Core, but it must consume owner services/contracts and must not import or mutate foreign persistence directly.

This handoff authorizes the following owner-owned extensions and no others:

- **PLT-DELIVERY:** extend canonical `Session` persistence/application contracts with the explicit `HOUSE_PATH | OPEN_STUDIO_DISCOVERY` union. The owner service creates/reads discovery Sessions, validates exact shared Syllabus publication/owner through a catalog port, and exposes a discriminated projection. TPP-OS/Open Studio never insert/update `sessions` directly.
- **PLT-OPEN-STUDIO:** extend Listing persistence/application contracts to branch on the Delivery Session union. `HOUSE_PATH` keeps the existing required legacy `syllabusId`; `OPEN_STUDIO_DISCOVERY` forbids a legacy syllabus ID and inherits `learningSyllabusVersionId` from Session. Create/publish/read validate through owner ports; TPP-OS never inserts/updates `open_studio_listings` directly.
- **PLT-PARTICIPATION:** extend first-PRESENT promotion, direct `EXPLORE` Booking PRESENT, Attendance outcome correction, day-of roster/Arrival Desk projection, and TOS resource resolution to branch only on the persisted Session union. Discovery creates shared Student/Guardian/Visit/Participation/Attendance but no House Membership/Diary/Learning Owner; House behavior remains unchanged.
- **TPP-ENR:** extend the canonical create-DRAFT application/repository contract with optional `creationSource`, owner-level source replay/lookup, and atomic source persistence.

The Delivery read contract must be a discriminated union equivalent to: `HOUSE_PATH { pathProgramId, learningSyllabusVersionId: null } | OPEN_STUDIO_DISCOVERY { pathProgramId: null, learningSyllabusVersionId }`. Caller-supplied context kind, Path, or Syllabus IDs never establish authority; Core re-resolves persisted Session/curriculum truth. Web and Team consume bounded Core transports only.

TPP-OS invokes the Delivery owner command equivalent to `createOpenStudioDiscoverySession({ centerId, learningSpaceId, localDate, scheduledStartsLocal, scheduledEndsLocal, learningSyllabusVersionId, optimalConcurrentCapacity, hardConcurrentCapacity, replay })`; the command itself fixes `OPEN_STUDIO_DISCOVERY`, resolves timezone/catalog owner, and owns receipt/audit. TPP-OS is not allowed to build an INSERT statement or pass `pathProgramId = null` as a workaround to a House-only service.

## Canonical model and contracts

No new learner, Guardian, Registration, Attendance, Program, Enrollment, LevelPackage, DeliverySlot, or second discovery-occurrence aggregate is authorized. Durable changes are limited to owner-owned compatibility of the existing `sessions` and `open_studio_listings` tables plus the TPP-ENR-owned `toppi_enrollment_creation_sources` provenance row. None of those become TPP-OS persistence authority.

### Discovery occurrence and Listing contract

The F0 discovery occurrence is exactly one `PLT-DELIVERY` Session with `session_context_kind = OPEN_STUDIO_DISCOVERY`. It must have `path_program_id = null`, `running_class_id = null`, no legacy `primary_syllabus_id`, canonical Center/time/Learning Space, positive optimal capacity and hard capacity, and one exact `learning_syllabus_version_id`. The referenced version must resolve through `PLT-SYLLABUS` as `PUBLISHED`, owner type `TOPPI_PROGRAM`, and owner ID accepted by TPP-ENR `parseToppiProgram`.

It is forbidden to satisfy legacy constraints by creating a fake House Path, fake Running Class, House Subscription/Enrollment, or TPP-ENR `ToppiSession`. `OPEN_STUDIO_DISCOVERY` Session is shared discovery/physical-capacity truth only.

`OpenStudioListing` continues to use its ordinary `session_id`. In this mode legacy `syllabus_id` is null; the exact shared Syllabus version comes from the Session binding, so Listing and Session cannot diverge on curriculum provenance. Existing `HOUSE_PATH` Listing validation remains unchanged and continues to use the legacy Session/Syllabus Path match until a different separately approved consumer migration.

Inputs are opaque source participation identity, actor/context, and reviewed placement inputs required by `TPP-ENR`. Outputs are conversion eligibility/reasons and, after successful mutation, canonical Toppi Enrollment/Package identifiers.

A Toppi discovery Listing is recognized only when:

- the Listing is a valid published Open Studio Listing;
- its exact published Syllabus version resolves through `PLT-SYLLABUS`;
- Syllabus owner type is `TOPPI_PROGRAM`;
- owner ID is one canonical TPP-ENR `ToppiProgramCode`; both approved v1 codes are active Programs and no separate Program UUID/row lookup exists;
- experience type is `KHAM_PHA` in F0.

Do not add duplicate `toppi_program_id` fields or invent a Program UUID. Resolve the stable ProgramCode from Syllabus authority and validate it through the TPP-ENR domain contract.

Public projection may expose only bounded non-sensitive fields such as discovery kind, public Program label, Listing/session timing, availability state, and public copy/media already authorized by owning surfaces.

Public Open Studio projection must branch by Session mode. `HOUSE_PATH` keeps the current Path projection. `OPEN_STUDIO_DISCOVERY` must not call `PathProgramService`, expose a fake Path, or require `pathProgramId`; its public Program label/context comes only from the resolved shared Syllabus owner + TPP-ENR ProgramCode mapping. The existing public acquisition mutation remains the same bounded Registration + hard-capacity admission contract.

House member/home/Pass opportunity readers are `HOUSE_PATH`-only in F0 and must filter out `OPEN_STUDIO_DISCOVERY` listings before Path/Pass evaluation. Monthly Path and Bring-a-Friend Pass claims therefore cannot reserve a Toppi discovery Listing in F0. For an already-canonical Student, an authorized staff flow may use the existing `PLT-PARTICIPATION` Booking contract with `bookingBasis = EXPLORE` and ordinary hard-capacity confirmation directly against the discovery Session; it must not manufacture a House Pass or House Membership relationship.

On day-of TOS, discovery uses existing Reception/PINORIA participation authority only. Session/roster/Arrival projections must render with `pathProgramId=null`; authorization uses canonical `{centerId}` and existing `student.arrival.manage`, `session.participation.manage`, `session.attendance.submit`, and `session.roster.view`. `session.evidence.submit`, Learning Owner, Diary, and Toppi enrollment permissions/actions are absent for discovery. Public unresolved Registration first-PRESENT uses the PLT-PARTICIPATION discovery promotion branch; confirmed existing-Student discovery Booking PRESENT uses the dedicated owner settlement branch.

A source participation becomes conversion-eligible only when Core can prove:

- one canonical Open Studio participation source;
- qualifying PRESENT Attendance;
- source Listing resolves to exactly one Toppi Program;
- participant resolves to an ACTIVE StudentProfile;
- at least one ACTIVE GuardianRelationship exists;
- the source has not already produced a successful Toppi conversion;
- no conflicting active Toppi cycle violates `TPP-ENR` invariants.

The read returns stable reason codes when conversion is not eligible; UI must not recreate these rules.

`convertOpenStudioParticipationToToppi` accepts an opaque source participation reference, explicit reviewed Toppi placement inputs required by `TPP-ENR`, actor context, reason/source, and idempotency identity.

Inside the authoritative command boundary:

1. re-resolve source participation and Attendance;
2. re-resolve Syllabus -> canonical TPP-ENR ProgramCode;
3. re-resolve Student + Guardian eligibility;
4. reject a known prior conversion through the TPP-ENR creation-source lookup/replay contract;
5. invoke the canonical `TPP-ENR` create-DRAFT Enrollment/LevelPackage command with `creationSource = { type: OPEN_STUDIO_PARTICIPATION, sourceRef, sourceFingerprint }` and the same canonical idempotency identity;
6. inside the TPP-ENR owner transaction, atomically commit the unique source-to-Enrollment link, Enrollment, LevelPackage, +12 PURCHASED movement, command receipt, and required audit;
7. return canonical Enrollment/Package identifiers and current state. No correctness-critical TPP-OS write occurs after step 6.

No direct Toppi table write is authorized from this integration module.

Same idempotency key + same payload returns the prior canonical result. Same key + changed source, Program, placement, or reviewed Level conflicts.

## Persistence and migration

F0 is the separately approved bounded consumer-migration handoff anticipated by PLT-SYLLABUS. It authorizes no general House consumer cutover and no TPP-OS-owned table.

Required migration/order is:

1. land/prove the PLT-SYLLABUS published exact-version + owner-resolution contract;
2. under PLT-DELIVERY ownership, rebuild/extend `sessions` to add `session_context_kind` and `learning_syllabus_version_id`, preserving every current row/ID/reference as `HOUSE_PATH`, and permit null `path_program_id` only for the fully checked `OPEN_STUDIO_DISCOVERY` mode;
3. under PLT-OPEN-STUDIO ownership, rebuild/extend `open_studio_listings` so legacy `syllabus_id` may be null only for a referenced `OPEN_STUDIO_DISCOVERY` Session; update create/publish/read validation to branch by Session mode while preserving all House triggers/service behavior;
4. under PLT-PARTICIPATION ownership, add the discovery-safe roster/TOS resource + first-PRESENT/direct-Booking/correction branches with no schema-owned duplicate and prove House promotion/Diary regressions;
5. add the TPP-ENR-owned `toppi_enrollment_creation_sources` table and `creationSource` seam;
6. only after 1-5 are verified may TPP-OS orchestration, public projection, and BO conversion consumers land.

No existing House Session/Listing is reclassified or backfilled to shared catalog IDs by this slice. No production mutation is authorized by this handoff.

F0 requires the additive TPP-ENR-owned `toppi_enrollment_creation_sources` table because one-source-to-one-conversion is correctness-critical and cannot be appended after Enrollment commit.

Canonical minimum shape:

- opaque row ID;
- opaque source type `OPEN_STUDIO_PARTICIPATION`;
- opaque source reference;
- request/source fingerprint;
- resulting Toppi Enrollment and LevelPackage identifiers;
- actor/correlation and recorded time needed for audit/replay.

The TPP-ENR persistence layer enforces unique `(source_type, source_ref)`, foreign keys only to TPP-ENR-owned Enrollment/LevelPackage rows, and commits this row in the same D1 batch/finite transaction as Enrollment, LevelPackage, +12 PURCHASED movement, command receipt, and required audit. There is no foreign key or direct query from this table to Open Studio/Participation persistence; `source_ref` is opaque provenance. It stores no child contact PII, copied Attendance status, Level progress, or duplicate enrollment lifecycle fields. Rollback of the orchestration runtime leaves canonical Enrollment plus its creation provenance intact.

## Access and trust boundary

Public reads/submission reuse the existing Open Studio public-safe, rate-limited, idempotent Registration contract. No public conversion endpoint exists.

Conversion candidate reads are BO-only: require `team.bo.access`, `toppi.enrollment.view`, bounded `student.profile.view`, and canonical Center/scope resolution. Conversion mutation is BO-only: require `team.bo.access` plus `toppi.enrollment.manage`, with source and target Center context re-resolved server-side. Client-supplied Student, Program, Attendance, or Enrollment IDs are hints only and are re-resolved server-side.

## Lifecycle and time

Discovery lifecycle remains owned by Open Studio/Participation. Conversion eligibility is evaluated against current canonical identity/enrollment constraints at command time while preserving immutable source Attendance and discovery timestamps. Conversion itself is a one-way recorded handoff; later Toppi lifecycle changes do not rewrite discovery provenance.

## Mutation safety, idempotency, and concurrency

Conversion is server-authoritative and retry-safe. One source participation can produce at most one successful Toppi conversion. The authoritative success boundary is the single TPP-ENR transaction that commits source uniqueness/lineage, Enrollment, LevelPackage, +12 PURCHASED movement, receipt, and audit together. TPP-OS performs no required durable mutation afterward. If the response is lost after commit, retrying the same idempotency identity and fingerprint replays the canonical result; a changed payload or competing source claim fails closed. Concurrent attempts for the same source resolve to one canonical result or a stable conflict.

## Audit and provenance

Successful conversion audit/provenance is part of the atomic TPP-ENR create transaction and preserves source Listing/Session/Syllabus references, Attendance reference, Student, ProgramCode, resulting Enrollment/Package, actor, Center, reason, time, and correlation. TPP-OS may separately audit material denial/exception where operationally required, but it must not require a second post-success write to establish canonical conversion truth.

## Policy and configuration implications

No new Policy Center stream in F0. Child-only Open Studio audience and explicit conversion are invariants. Program/Level/slot review remains Toppi operational decision. Public copy/media and campaign attribution are presentation/content inputs, not authorization. Rate limiting, hostnames, secrets, and bindings remain deployment config.

## Team Surface Decision

Public Web remains in the existing Open Studio acquisition shell and may render Toppi discovery listings resolved by Core. Its only mutation is the existing bounded Open Studio Registration contract.

```yaml
surface: BO
primary_device: DESKTOP
tos:
  app_family: NONE
  entry_context:
  footer_items: []
  theme:
  primary_action:
  capture_requirements:
bo:
  sidebar_group: Toppi / Learners
  subnavigation: Students
  primary_layout: SPLIT_VIEW
shared:
  permission_context: team.bo.access + toppi.enrollment.view/toppi.enrollment.manage + student.profile.view with canonical CENTER scope
  cross_domain_links: Open Studio participation / StudentProfile / Guardian / TPP-ENR
founder_layout_review: APPROVED
```

Use the existing Toppi Students/detail surface with a discovery-candidate state or filter; do not create new global navigation. Do not create a TOS conversion action or widen BO-only Toppi enrollment permissions. Do not create a second Toppi public registration stack.

## Errors and observability

Stable integration failures should include `TOPPI_DISCOVERY_NOT_FOUND`, `TOPPI_DISCOVERY_NOT_ATTENDED`, `TOPPI_DISCOVERY_PROGRAM_INVALID`, `TOPPI_DISCOVERY_GUARDIAN_REQUIRED`, `TOPPI_DISCOVERY_ALREADY_CONVERTED`, plus canonical Toppi enrollment conflict/authorization/dependency failures.

## Required tests

Core:

- a `TOPPI_PROGRAM` published shared Syllabus can materialize an `OPEN_STUDIO_DISCOVERY` Session with no House Path/Running Class and a bounded hard-capacity snapshot;
- that discovery Session can publish an Open Studio Listing with no legacy `syllabus_id`;
- discovery public DTO does not resolve or expose a House Path and derives the public Program context only from shared Syllabus owner / ProgramCode;
- House member/home/Pass opportunity readers exclude `OPEN_STUDIO_DISCOVERY`; Monthly Path and Bring-a-Friend Pass claim paths fail closed for that mode;
- an authorized existing Student `EXPLORE` Booking can confirm through PLT-PARTICIPATION against discovery Session hard capacity without creating a Pass/House Membership;
- valid Toppi Syllabus owner resolves a discovery Listing;
- non-Toppi Syllabus never resolves as Toppi discovery;
- public Registration -> hard-capacity admission -> TOS first-PRESENT creates shared Student/active Guardian + Visit + `EXPLORE` Participation + Attendance, with no House Membership/Diary/Learning Owner and no Toppi paid-learning state;
- confirmed existing-Student `EXPLORE` Booking -> hard-capacity admission -> discovery PRESENT settlement succeeds with no Pass/Membership/Diary;
- discovery day/roster/Arrival projection carries null House Path and Center-scoped authorization; Path-only grants do not authorize it; evidence/Learning Owner endpoints deny discovery;
- discovery Attendance correction remains diary-free while House correction retains diary coupling;
- all existing `HOUSE_PATH` Session/Open Studio/Participation promotion/Diary tests remain unchanged/green;
- public registration creates no Enrollment;
- ABSENT/no-show/nonqualifying source is not conversion-eligible;
- PRESENT qualifying source becomes eligible only with canonical Student + active Guardian;
- Program is server-resolved from Syllabus provenance;
- duplicate conversion is rejected or replayed idempotently;
- changed-payload replay conflicts;
- conflicting active Toppi cycle preserves `TPP-ENR` rules;
- successful conversion delegates to `TPP-ENR` with creationSource and atomically records immutable lineage with Enrollment/Package/+12/receipt/audit;
- injected failure before the owner transaction commits leaves no Enrollment and no source link;
- lost/interrupted response after owner commit replays the same canonical result without a second Enrollment;
- no direct cross-domain table mutation;
- child/guardian PII remains bounded in public projections.

Web/BO:

- Toppi discovery renders inside the existing Open Studio shell;
- existing PINO House Open Studio listings remain unchanged;
- public Toppi submission uses the existing Registration contract;
- BO conversion action renders only from Core candidate state;
- candidate read denies without `team.bo.access` + `toppi.enrollment.view` + bounded learner visibility;
- conversion denies without `team.bo.access` + `toppi.enrollment.manage` in canonical Center scope;
- no TOS conversion action exists in F0;
- Afterwork/adult content never enters this path.

## Validation commands

Run feature-contract validation, targeted Open Studio/Toppi/Participation tests, fresh migration verification if persistence changes, full Core verify, Web build/tests, Team typecheck/tests/build, and `git diff --check`.

F0 rollout stops at merge/staging evidence. No production traffic, production D1 mutation, or adult acquisition cutover is authorized.

## Rollout and rollback safety

Merge order is PLT-SYLLABUS contract first, then PLT-DELIVERY discovery-Session compatibility, then PLT-OPEN-STUDIO Listing compatibility, then the TPP-ENR creation-source seam and TPP-OS orchestration, then public Web and BO consumers. Prove synthetic/staging Toppi discovery registration, PRESENT Attendance, conversion eligibility, delegated DRAFT Enrollment creation, replay safety, and PINO House Open Studio regression before any production decision. Rollback must leave source discovery and any successful Toppi Enrollment history intact.

## Implementation stop conditions

Stop rather than invent behavior if implementation would require a fake House Path/Running Class, a paid-learning `ToppiSession`, a second discovery occurrence aggregate, a House Membership/Classroom Diary solely to make discovery Attendance work, or a broader House Syllabus consumer cutover; if Syllabus cannot resolve a canonical TPP-ENR ProgramCode, conversion would require fake Student/Guardian identity, `TPP-ENR` lacks the bounded atomic create-DRAFT + creationSource seam defined by its parent spec, implementation would require TPP-OS to write Toppi tables directly or append correctness-critical lineage after Enrollment commit, existing Open Studio Registration/capacity contracts cannot represent the discovery participation safely, or implementation would require a TOS conversion action / permission widening not authorized by ADR 0039.

## Definition of Done

Toppi discovery can be listed and registered through Open Studio, qualifying participation can surface an explicit server-authorized conversion candidate, the conversion creates canonical Toppi enrollment through `TPP-ENR`, retries are safe, owner boundaries are preserved, PINO House regressions pass, and independent audit finds no unresolved P0/P1 correctness/security/spec drift.

## Independent audit

A fresh reviewer must trace Open Studio Listing/Syllabus resolution, Registration/Attendance provenance, Student/Guardian eligibility, server authorization, delegated `TPP-ENR` creation, idempotency/concurrency, public PII bounds, and Web/BO surface behavior. Any unresolved P0/P1 correctness, security, authority, or approved-spec drift is HOLD.
