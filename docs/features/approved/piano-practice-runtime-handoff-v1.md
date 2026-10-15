---
title: Piano Practice Runtime Handoff v1
feature_id: piano-practice
feature_code: PSP-PIANO
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
handoff_status: READY_FOR_IMPLEMENTATION
scope: F0_BO_AUTHORING_TO_PINER_PLAYER
---

# Piano Practice Runtime Handoff v1

## Founder-approved F0 outcome

Authorized Staff can create a Piano Practice Resource in BO, attach one or more ordered pages, upload the required Sheet and optional Worksheet for each page, publish an immutable version, and let an authorized learner read that published resource in Piner.

`PSP-PIANO` remains the single canonical feature owner. Core, BO, and Piner are delivery packets, not separate feature codes.

## Surface boundary

- **Core (`pino-core`)** owns resource identity, versions, pages, media references, validation, publication, learner read contract, authorization and audit.
- **BO (`pino-team-os` BO surface)** is the Staff authoring UI.
- **TOS operational surfaces** are not Practice content-authoring surfaces.
- **Piner (`pino-web`)** is the learner player/consumer and never owns Practice business truth.

## F0 canonical model

- `PracticeResource`: stable identity, title, family/context and lifecycle.
- `PracticeResourceVersion`: immutable after publish.
- `PracticePage`: ordered child of one resource version.
- every page has exactly one required `sheetMediaRef`.
- every page has zero or one `worksheetMediaRef`.
- a resource has one or more pages.

## Page representation rules

Sheet and Worksheet are two representations of the same page/section; they are not separate Practice Resources.

Valid examples:

- 1 page: Sheet only.
- 1 page: Sheet + Worksheet.
- 4 pages: 4 Sheets + 0..4 Worksheets.

Missing Worksheet is valid content state. Piner must not fabricate, disable, or placeholder a Worksheet when none is published.

Media storage paths and URLs are references only and never resource/page identity.

## Publish transaction

`DRAFT -> validate -> PUBLISH atomically -> immutable PUBLISHED version`

Publish validation must fail closed unless:

- the version has at least one page;
- page order is deterministic and non-duplicated;
- every page has a valid Sheet media reference;
- every supplied Worksheet media reference is valid;
- all referenced media are usable by the protected delivery layer.

Editing a published resource creates a new draft version. Existing published versions remain interpretable and unchanged.

## Packet A — Core runtime

Own schema/persistence, services, BO commands, publish transaction, protected learner read projection, permission enforcement, audit and deterministic tests.

## Packet B — BO authoring

BO may begin against the frozen F0 DTO/command contract while Core implementation is in progress.

Minimum UI:

- Practice library/list;
- create/edit draft Resource;
- add/remove/reorder pages;
- upload/replace required Sheet;
- upload/replace/remove optional Worksheet;
- preview draft;
- save draft;
- publish after server validation.

BO fixtures may support presentation development only. They never become authority or persisted business truth.

Staff actions require canonical Practice permissions. Page visibility or route access never grants manage/publish authority.

## Packet C — Piner player

Piner reads only an authorized published-resource projection for the active Student.

Minimum player:

- resource title/context;
- deterministic page navigation;
- Sheet rendering for every page;
- Worksheet control only when that page has a published Worksheet;
- fail-closed unavailable/locked handling from server truth.

Piner cannot create/edit/publish Practice Resources or infer missing Worksheet/media state.

## Parallelization rule

After this handoff is merged, Packets A/B/C may run in parallel because the F0 contract above is frozen.

- Packet A may change Core implementation internals but not the frozen external semantics without reconcile.
- Packet B owns BO presentation files only plus its bounded Core adapter.
- Packet C owns Piner presentation files only plus its bounded learner-read adapter.
- Any contract change affecting page shape, publish/version semantics, media references or authorization is `CONTRACT` drift and requires exact current-main/dependency reconciliation across all active packets before more material work.

## F0 integration acceptance

Use at least this fixture:

1. Staff creates `Always With Me`.
2. Page 1 = Sheet + Worksheet.
3. Page 2 = Sheet only.
4. Page 3 = Sheet + Worksheet.
5. Publish v1.
6. Authorized Piner learner sees all three pages; Worksheet exists only on pages 1 and 3.
7. Staff edits a new draft, adds/replaces content, and publishes v2.
8. v1 remains immutable; current read resolves v2.

## Explicitly deferred after F0

- learner recording / Practice Submission lifecycle;
- Evidence acknowledgement/review;
- Collection promotion;
- advanced STARTER/JOURNEY/SPECIALTY entitlement behavior beyond the minimum authorized read seam;
- richer player interactions or notation editing;
- pricing/billing and offline practice.

Production release remains a separate explicit gate after composed Core + BO + Piner staging evidence.

## Purpose

Make the first canonical Piano Practice increment executable without widening scope beyond BO authoring, versioned publish and Piner consumption.

## Scope

F0 includes Practice Resource/Version/Page persistence, required Sheet + optional Worksheet media references, BO draft authoring, atomic publish and protected Piner read/player rendering.

## Required module boundary

Core owns all Practice semantics. BO and Piner are thin consumers. BO may call only bounded Practice management commands; Piner may call only bounded protected learner reads.

## Persistence and migration

Implementation may add canonical Practice Resource, Version and Page persistence plus media-reference fields as required. Schema must preserve stable resource identity and immutable published versions. Media bytes stay in the existing protected media layer/R2 foundation; Practice persists opaque media references only.

Migration work must be portable, greenfield-safe and must not import legacy prototype persistence as authority.

## Errors

Stable failures must cover unauthorized Staff/Student, invalid resource/page, missing required Sheet, invalid media reference, stale draft/version, publish validation failure, dependency unavailable and protected-media delivery failure. Missing Worksheet is not an error.

## Required tests

- multi-page create/reorder/publish;
- required Sheet enforcement and optional Worksheet behavior;
- immutable published-version semantics;
- BO permission fail-closed behavior;
- authorized Piner read and cross-Student rejection;
- composed 3-page F0 fixture from this handoff.

## Validation commands

At minimum run repository typecheck/lint, feature governance, delivery checkpoint verification, migration portability when schema changes, targeted Practice tests, and the relevant production build for BO/Piner consumers. Each packet must re-attest exact current main, candidate cleanliness, dependency drift, CI binding, and live ownership facts before material work and before merge.

## Definition of Done — F0

F0 is done only when Staff can author and publish the canonical 3-page acceptance fixture from BO, Piner renders the current published version correctly, version history remains immutable, permissions fail closed, and composed staging evidence passes. Production remains separately authorized.

## Non-goals

No learner recording/submission, Evidence review, Collection curation, notation editor, full specialty/commercial gating, pricing, billing or offline practice in F0.

## Dependencies and prerequisites

Consume existing TOS Access Control for Staff authorization, Member Authentication for Parent/Student authorization, Recurring Learning Commercial Spine and Journey only where the bounded learner read needs existing context, and the protected media foundation for asset delivery. F0 must not block on Collection runtime because Collection promotion is deferred.

## Access and trust

BO route visibility is not authority. Core re-authorizes every management/publish command against canonical Practice permissions. Piner reads require valid member session, authorized Student and server-resolved resource access. Caller-provided IDs never prove permission.

## Lifecycle and time

Draft versions are mutable under concurrency controls; published versions are immutable. Current published version changes only through a successful publish transition. Historical published meaning must remain interpretable.

## Mutation safety and concurrency

Create/edit/reorder/publish operations require optimistic concurrency or equivalent stale-write protection. Publish is atomic across resource version, ordered pages and media references. Retries must not create duplicate logical versions/pages.

## Audit and provenance

Audit material authoring and publish events with actor, target resource/version, material before/after state, timestamp and request/correlation context. Do not copy media bytes into audit payloads.

## Policy and configuration implications

Sheet/Worksheet page semantics and publish lifecycle belong to the Practice domain. Storage bindings, R2 locations and delivery endpoints are deployment configuration. Learner-facing copy remains presentation content. Do not move these semantics into Policy Center.

## Rollout and rollback safety

Merge does not authorize production. Roll out Core schema/runtime first where required, then BO/Piner consumers against the exact compatible contract. Rollback must preserve published resource history and never delete learner-visible versions merely to revert UI/runtime code.

## Implementation stop conditions

Stop material work and reconcile if exact Git/dependency facts show destructive or ambiguous drift, the F0 page/publish contract changes, protected media delivery is not usable, required authorization authority is unavailable, or another stream changes the same canonical Practice persistence/API surface incompatibly.

## Independent audit

Before main merge, independently audit approved spec + this handoff against Core persistence/services, BO authoring, Piner read/player, tests and migration diff. No unresolved P0/P1 security, correctness or approved-spec drift may remain.
