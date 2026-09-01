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

1. canonical resolution that marks an Open Studio Listing as Toppi discovery from its published shared Syllabus owner;
2. bounded public projection fields needed to render Toppi discovery in the existing Open Studio acquisition shell;
3. immutable discovery/conversion provenance where existing participation/audit records are insufficient;
4. a staff conversion-candidate read;
5. an idempotent `convertOpenStudioParticipationToToppi` command that delegates to `TPP-ENR`;
6. pino-web Toppi discovery presentation using existing public Registration/capacity contracts;
7. pino-team-os BO conversion action inside the existing Toppi workspace using Core authority.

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
- `TPP-ENR` enrollment-create domain contract available;
- `PLT-ACCESS`, audit, command receipt, Center/time, and error foundations.

## Module and ownership boundary

`PLT-OPEN-STUDIO`, `PLT-SYLLABUS`, `PLT-PARTICIPATION`, and `TPP-ENR` remain separate owning modules. The integration may introduce a narrow orchestration/service seam in Core, but it must consume owner services/contracts and must not import or mutate foreign persistence directly. Web and Team consume bounded Core transports only.

## Canonical model and contracts

No new learner, Guardian, Registration, Attendance, Program, Enrollment, LevelPackage, or DeliverySlot aggregate is authorized. The only new durable record permitted is a narrow immutable conversion link if existing audit/provenance cannot enforce one-source-to-one-conversion safely.

Inputs are opaque source participation identity, actor/context, and reviewed placement inputs required by `TPP-ENR`. Outputs are conversion eligibility/reasons and, after successful mutation, canonical Toppi Enrollment/Package identifiers.

A Toppi discovery Listing is recognized only when:

- the Listing is a valid published Open Studio Listing;
- its exact published Syllabus version resolves through `PLT-SYLLABUS`;
- Syllabus owner type is `TOPPI_PROGRAM`;
- owner ID resolves to an active canonical Toppi Program;
- experience type is `KHAM_PHA` in F0.

Do not add duplicate `toppi_program_id` fields to Listing when the Program can be resolved from Syllabus authority.

Public projection may expose only bounded non-sensitive fields such as discovery kind, public Program label, Listing/session timing, availability state, and public copy/media already authorized by owning surfaces.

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
2. re-resolve Syllabus -> Toppi Program;
3. re-resolve Student + Guardian eligibility;
4. reject duplicate/conflicting conversion;
5. invoke the canonical `TPP-ENR` create-DRAFT Enrollment/LevelPackage command;
6. record conversion lineage and audit only after the delegated command succeeds;
7. return canonical Enrollment/Package identifiers and current state.

No direct Toppi table write is authorized from this integration module.

Same idempotency key + same payload returns the prior canonical result. Same key + changed source, Program, placement, or reviewed Level conflicts.

## Persistence and migration

Prefer zero schema change. If a conversion-link table is required, migration is additive, stores no child contact PII, enforces unique source participation and command identity, and can coexist harmlessly with rollback of the orchestration runtime. No backfill or production mutation is authorized.

Prefer existing immutable Registration/Participation/Attendance/audit provenance. Add a narrow conversion-link table only if required to enforce one-source-to-one-conversion idempotency and querying.

If added, the table stores opaque source participation identity, resolved Toppi Program, resulting Enrollment/Package identities, actor, command/correlation identity, and record time. It must not duplicate learner contact data, Attendance status, Level progress, or enrollment lifecycle fields.

## Access and trust boundary

Public reads/submission reuse the existing Open Studio public-safe, rate-limited, idempotent Registration contract. No public conversion endpoint exists.

Conversion candidate reads are BO-only: require `team.bo.access`, `toppi.enrollment.view`, bounded `student.profile.view`, and canonical Center/scope resolution. Conversion mutation is BO-only: require `team.bo.access` plus `toppi.enrollment.manage`, with source and target Center context re-resolved server-side. Client-supplied Student, Program, Attendance, or Enrollment IDs are hints only and are re-resolved server-side.

## Lifecycle and time

Discovery lifecycle remains owned by Open Studio/Participation. Conversion eligibility is evaluated against current canonical identity/enrollment constraints at command time while preserving immutable source Attendance and discovery timestamps. Conversion itself is a one-way recorded handoff; later Toppi lifecycle changes do not rewrite discovery provenance.

## Mutation safety, idempotency, and concurrency

Conversion is server-authoritative and retry-safe. One source participation can produce at most one successful Toppi conversion. The final check, delegated `TPP-ENR` command, conversion lineage, command receipt, and required audit must not leave contradictory success state. Concurrent attempts for the same source resolve to one canonical result or a stable conflict.

## Audit and provenance

Audit successful conversion and material denial/exception where operationally required. Preserve source Listing/Session/Syllabus, Attendance, Student, Program, resulting Enrollment/Package, actor, Center, reason, time, and correlation.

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

- valid Toppi Syllabus owner resolves a discovery Listing;
- non-Toppi Syllabus never resolves as Toppi discovery;
- public registration creates no Enrollment;
- ABSENT/no-show/nonqualifying source is not conversion-eligible;
- PRESENT qualifying source becomes eligible only with canonical Student + active Guardian;
- Program is server-resolved from Syllabus provenance;
- duplicate conversion is rejected or replayed idempotently;
- changed-payload replay conflicts;
- conflicting active Toppi cycle preserves `TPP-ENR` rules;
- successful conversion delegates to `TPP-ENR` and records immutable lineage;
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

Merge order is Core contract/orchestration first, then public Web and BO consumers. Prove synthetic/staging Toppi discovery registration, PRESENT Attendance, conversion eligibility, delegated DRAFT Enrollment creation, replay safety, and PINO House Open Studio regression before any production decision. Rollback must leave source discovery and any successful Toppi Enrollment history intact.

## Implementation stop conditions

Stop rather than invent behavior if Syllabus cannot uniquely resolve a Toppi Program, conversion would require fake Student/Guardian identity, `TPP-ENR` lacks a bounded create-DRAFT service seam, the implementation needs direct Toppi table writes, existing Open Studio Registration/capacity contracts cannot represent the discovery participation safely, or implementation would require a TOS conversion action / permission widening not authorized by ADR 0039.

## Definition of Done

Toppi discovery can be listed and registered through Open Studio, qualifying participation can surface an explicit server-authorized conversion candidate, the conversion creates canonical Toppi enrollment through `TPP-ENR`, retries are safe, owner boundaries are preserved, PINO House regressions pass, and independent audit finds no unresolved P0/P1 correctness/security/spec drift.

## Independent audit

A fresh reviewer must trace Open Studio Listing/Syllabus resolution, Registration/Attendance provenance, Student/Guardian eligibility, server authorization, delegated `TPP-ENR` creation, idempotency/concurrency, public PII bounds, and Web/BO surface behavior. Any unresolved P0/P1 correctness, security, authority, or approved-spec drift is HOLD.
