---
title: Shared Learning Syllabus Catalog Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: learning-syllabus-catalog
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Shared Learning Syllabus Catalog feature spec
parent_spec: docs/features/approved/shared-learning-syllabus-catalog.md
---

# Shared Learning Syllabus Catalog Runtime Handoff v1

## Purpose

Authorize only F0 of `PLT-SYLLABUS`: a shared catalog backbone with stable Syllabus identity, draft authoring, immutable publication, BO authoring, bounded read projections, and legacy compatibility seams.

Parent spec wins on conflict.

## Scope

Implementation may:

1. add canonical shared Syllabus/SyllabusVersion persistence;
2. add Core services/transports for catalog create/read/draft/publish/archive;
3. add permission-registry entries and server authorization;
4. add BO desktop authoring inside the existing grouped BO shell;
5. expose bounded published catalog reads for future consumers;
6. preserve explicit legacy/provenance mapping without treating legacy rows as new authority;
7. add tests, audit, errors, and migration safety.

## Non-goals

Do not implement in this handoff:

- Toppi slides/worksheets or A/B/C orchestration;
- Art lesson-plan timelines/materials;
- Piano score/practice-page specialization;
- consumer cutover of Session/Open Studio/Journey/Content to new IDs;
- migration/publish of all existing 26C rows;
- Toppi Session/Attendance/Progression/Open Studio;
- new generic CMS or course builder;
- production mutation or deployment.

## Dependencies and prerequisites

Required:

- `PLT-ACCESS` domain contract available for BO/feature authorization;
- existing audit/event and command-receipt infrastructure;
- existing canonical Media identity where thumbnail/cover references are used.

Consumers such as `PLT-DELIVERY`, `PLT-OPEN-STUDIO`, `PLT-JOURNEY`, `PLT-CONTENT`, and Toppi are not F0 implementation dependencies; they consume this contract later.

This PLT-SYLLABUS F0 still performs no consumer cutover itself. The separately approved `TPP-OS` F0 handoff is the later bounded consumer-migration authority for one new `OPEN_STUDIO_DISCOVERY` Session/Listing mode only, after the published-version/owner read contract is available. That handoff may reference the new catalog IDs through Delivery/Open Studio owner seams; it does not migrate or reinterpret existing House Session/Open Studio legacy Syllabus rows.

## Module and ownership boundary

Canonical owner: `pino-core`.

Create a bounded catalog module rather than expanding Delivery/Journey/Open Studio modules.

Recommended module seam:

- `src/modules/catalog/...` may be evolved only if its current responsibilities can be cleanly separated;
- otherwise introduce a dedicated shared-learning-catalog module and adapt legacy reads explicitly.

No direct cross-module table writes from Delivery/Open Studio/Toppi are authorized.

`pino-team-os` BO calls bounded Core BO/founder facade contracts only.

## Canonical model and contracts

### `learning_syllabi`

Required shape:

- `id` opaque UUID;
- `owner_type`: `HOUSE_PATH | TOPPI_PROGRAM`;
- `owner_id` typed owning-domain key: opaque canonical Path ID for `HOUSE_PATH`; stable TPP-ENR `ToppiProgramCode` for `TOPPI_PROGRAM`;
- `code` stable normalized code;
- `lifecycle`: `ACTIVE | ARCHIVED`;
- `revision` positive integer;
- `created_by_user_id`;
- `created_at`;
- nullable `archived_by_user_id`;
- nullable `archived_at`;
- nullable `archive_reason`.

Constraints:

- unique `(owner_type, owner_id, code)`;
- archived rows remain referentially valid;
- hard delete is not a business operation.

### `learning_syllabus_versions`

Required shape:

- `id` opaque UUID;
- `syllabus_id`;
- `version_number` positive integer;
- `state`: `DRAFT | PUBLISHED`;
- `title`;
- nullable `short_description`;
- nullable `public_description`;
- bounded `tags_json`;
- nullable `thumbnail_media_id`;
- nullable `cover_media_id`;
- nullable bounded source/provenance fields;
- `revision` for DRAFT optimistic concurrency;
- `created_by_user_id`;
- `created_at`;
- nullable `published_by_user_id`;
- nullable `published_at`.

Constraints:

- unique `(syllabus_id, version_number)`;
- at most one DRAFT per Syllabus;
- PUBLISHED rows are immutable at the service and database-authoritative command layer;
- next draft version number is strictly greater than prior versions.

Do not add subject-specific fields.

### Legacy mapping

Use existing generic legacy mapping infrastructure when semantically adequate. Otherwise add a narrow mapping keyed by legacy namespace/source and legacy Syllabus ID.

Mapping preserves provenance only. It does not make legacy rows authoritative and does not auto-publish new versions.

## Commands

Required bounded commands:

- `createSyllabus`
- `saveSyllabusDraft`
- `publishSyllabusDraft`
- `createNextSyllabusDraft`
- `archiveSyllabus`

Each mutation returns stable identifiers and current revision/version.

Publish must be retry-safe. Same command/idempotency identity with same payload returns the same published result; changed payload conflicts.

## Reads

Required:

- BO catalog list/filter by owner type/owner;
- BO Syllabus detail with version history and current DRAFT;
- bounded exact published-version read;
- bounded published catalog list for future internal consumers.

Do not expose DRAFT/internal fields through public/member transports in F0.

## Persistence and migration

Additive migration only.

Do not rename/drop/reinterpret current `syllabi` in F0.

The migration must coexist with:

- current production `syllabi`;
- current Session `primary_syllabus_id`;
- existing 26C delivery-window authority;
- existing Open Studio listing references.

This handoff intentionally creates a compatibility window where old consumers continue reading legacy Syllabus while new catalog authoring can be proven.

No automatic production backfill is authorized.

A later cutover handoff must define exact legacy-to-new mapping and consumer migration order.

## Access and trust boundary

Permissions:

- `catalog.learning.view`
- `catalog.learning.manage`
- `catalog.learning.publish`

BO surface entitlement is separate from feature authorization.

F0 minimum scope:

- GLOBAL is valid;
- HOUSE_PATH owner operations may use PATH context when exact Path scope resolution exists;
- TOPPI_PROGRAM scoped mutation must not invent a fake PATH mapping. If the current access scope vocabulary lacks an exact safe Toppi-program scope, F0 may require GLOBAL for Toppi authoring and must record this limitation rather than widening PATH semantics.

Server enforcement validates permission + scope/context on every protected read/mutation.

Explicit deny:

- BO-visible user without catalog permission;
- manage permission attempting publish;
- cross-owner mutation;
- stale draft revision;
- published mutation;
- archived Syllabus selected for new draft/binding;
- client-supplied owner identity that cannot be resolved canonically; for `TOPPI_PROGRAM`, any value outside the TPP-ENR ProgramCode contract is denied.

## Lifecycle and time

Syllabus: `ACTIVE -> ARCHIVED`.

Version: `DRAFT -> PUBLISHED`.

Published is terminal.

All timestamps are UTC instants; owner/date semantics from consuming domains stay with those domains.

Publication time does not become Delivery effective time.

## Mutation safety, idempotency, and concurrency

Use D1-authoritative uniqueness/transaction checks.

Required invariants:

- stable owner/code uniqueness;
- one DRAFT;
- monotonic version number;
- immutable published row;
- stale revision failure;
- atomic publish + audit + command receipt where receipt is used;
- retry-safe create/publish;
- no cross-owner attach;
- archive preserves history.

Concurrent “create next draft” for the same Syllabus must produce at most one current DRAFT.

## Audit and provenance

Required audit events:

- `catalog.syllabus.created`
- `catalog.syllabus.version_published`
- `catalog.syllabus.archived`
- `catalog.syllabus.legacy_mapped` when a governed mapping is created

Audit records actor, target IDs, owner type/id, version, reason where required, before/resulting material state, source/provenance, and correlation ID.

Draft field edits need ordinary operational observability but do not require one business audit event per keystroke.

## Policy and configuration implications

No new Policy Center stream.

Invariant: publication immutability and authority separation.

Operational decision: author, publish, archive.

Deployment config: bindings/secrets/environment only.

## Team Surface Decision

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
  sidebar_group: Learning
  subnavigation: Syllabus
  primary_layout: SPLIT_VIEW

shared:
  permission_context: catalog.learning.*
  cross_domain_links:
    - Open Studio
    - Delivery
    - Toppi

founder_layout_review: APPROVED
```

Use the existing BO grouped-sidebar shell. Do not create a new global app/navigation contract.

Suggested UX:

- left/list: owner filters + Syllabus rows;
- right/detail: metadata/current draft/version history;
- create/edit DRAFT;
- separate Review & Publish action;
- archive with reason;
- clear banner explaining publish does not rewrite Sessions/Listings/progression.

## Errors and observability

Prefer stable codes compatible with existing error taxonomy:

- `SYLLABUS_NOT_FOUND`
- `SYLLABUS_OWNER_INVALID`
- `SYLLABUS_CODE_CONFLICT`
- `SYLLABUS_DRAFT_CONFLICT`
- `SYLLABUS_PUBLISHED_IMMUTABLE`
- `SYLLABUS_PUBLISH_INVALID`
- `SYLLABUS_ARCHIVED`
- existing forbidden/stale/idempotency/media/dependency failures where suitable.

Metrics/logs should cover create, publish, archive, conflict, authorization denial, legacy mapping, and dependency failure without child PII.

## Required tests

Core:

- create House Path Syllabus;
- create Toppi Program Syllabus using each canonical TPP-ENR ProgramCode and reject unsupported values;
- owner/code uniqueness;
- one draft constraint;
- stale draft edit;
- publish success;
- publish replay;
- changed-payload idempotency conflict;
- published mutation denied;
- next draft creation;
- archive history preserved;
- cross-owner denial;
- manage cannot publish without publish permission;
- public/member cannot read draft/internal data;
- legacy mapping is provenance only;
- fresh migration and migration portability.

BO:

- renders inside BO Learning/Syllabus;
- list/filter owner types;
- create/edit draft;
- publish requires explicit action;
- version history renders;
- forbidden responses do not fall back to UI authority;
- Toppi and House rows can coexist without profile-specific fields.

Regression:

- existing Delivery/Open Studio/Attendance/Content tests continue passing unchanged;
- current legacy `syllabi` consumers remain operational during compatibility window.

## Validation commands

At minimum:

- `npm run verify:feature-contracts`
- `npm run typecheck`
- targeted catalog/access/audit tests
- migration portability / fresh D1 verification
- full `npm run verify`
- Team `npm run typecheck`
- Team unit tests
- Team production build
- `git diff --check`

## Rollout and rollback safety

F0 is additive and must not require production consumer cutover.

Safe order:

1. merge schema/service/runtime;
2. stage Core;
3. stage BO;
4. prove House + Toppi authoring and immutable publication on synthetic/test data;
5. only then prepare a separate consumer-migration handoff.

No production schema mutation/deployment is authorized by this handoff itself.

Rollback of runtime must leave additive tables harmless and preserve all published catalog history.

## Implementation stop conditions

Stop rather than invent behavior when:

- the stable TPP-ENR `ToppiProgramCode` contract is unavailable or would require inventing a second Program identity;
- Access scope semantics would require pretending Toppi Program is a House Path;
- existing Media identity cannot safely support the intended reference;
- migration would require destructive alteration of current `syllabi`;
- consumer cutover becomes necessary to make F0 work;
- domain-specific payload starts expanding generic schema;
- new BO shell/navigation architecture would be required;
- current main introduces conflicting Syllabus authority.

## Definition of Done

- registered Core model/services/transport exist;
- both HOUSE_PATH and TOPPI_PROGRAM catalog identities work;
- published versions are immutable;
- BO authoring is usable and authorized;
- public/member DRAFT leakage is impossible;
- legacy runtime remains compatible;
- no consumer authority is silently moved;
- all required tests and repository verification pass;
- independent PRE-MAIN audit finds no unresolved P0/P1 security, correctness, or approved-spec drift.

## Independent audit

Before staging/production readiness, independently review:

- parent spec ↔ schema/services/transports;
- immutable publication;
- owner/context authorization;
- Toppi-vs-House owner separation;
- legacy coexistence;
- BO placement and access;
- absence of domain-profile scope creep;
- regression safety for Delivery/Open Studio/Journey/Content consumers.
