---
title: Piano Syllabus Content Runtime Handoff v1
feature_id: piano-syllabus-content
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Bounded Core implementation handoff subordinate to the approved Piano Syllabus Content spec
---

# Piano Syllabus Content Runtime Handoff v1

## Purpose

Implement the Core-owned PianoHouse exact published Practice Page relation for one exact SyllabusVersion.

## Scope

Persist `practiceResourceId`, exact `practiceResourceVersionId`, and `practicePageId`; expose protected BO read/save; compose fail-closed validation with parent publication.

## Non-goals

This bounded Core packet does not implement browser authentication/CORS, generic Media ingestion or library UX, Delivery F2 binding, TOS projection, independent audit, merge, or deployment.

## Required module boundary

Catalog owns only the relation. `PianoPracticeService` remains authority for resource/version/page and is called through a narrow read contract. Sheet, Worksheet, media, format, and page payload are never copied.

## Persistence and migration

`piano_syllabus_profiles` is keyed by SyllabusVersion and foreign-keys all three Practice identities. D1 guards require a matching DRAFT `PIANOHOUSE` attachment and prohibit delete/post-publication mutation.

## Exact-reference validation contract

Save and publish require the resource to exist, the exact version to be `PUBLISHED`, the version to belong to that resource, and the page to occur in that exact version. Newer publication never rewrites an older relation.

## Access and trust boundary

The protected BO route requires `catalog.learning.view` or `catalog.learning.manage` in exact owner context. Browser credential/origin/CORS/CSRF work is outside this handoff.

## Lifecycle and time

Save only while parent/attachment are DRAFT. Exact-revision updates increment revision. Parent publication freezes profile meaning atomically and historical relations remain immutable.

## Mutation safety and concurrency

Insert requires no existing row; update requires exact revision. The existing parent idempotency receipt and atomic writer cover publication replay and losing writers.

## Audit and provenance

Publish audit records all exact Practice IDs and profile revision, not media or page payloads.

## Policy and configuration implications

Exact-reference semantics are invariant; selecting the page is authored curriculum content. Publication certificate keys and bindings remain deployment configuration.

## Errors and operational failure

Unpublished/cross-resource/wrong-page relations return `SYLLABUS_PUBLISH_INVALID`; stale revision and dependency failure use the shared profile codes.

## Dependencies and prerequisites

`PLT-SYLLABUS/F1-PROFILES` is locally integrated and the existing `PSP-PIANO` exact published-version read contract is available.

## Required tests

Cover valid freeze, unpublished version, cross-resource version, wrong page, stale revision, immutable history, newer-version non-rewrite, authorization, and atomic publication.

## Validation commands

Run child/F1 tests, typecheck, migration checks, feature-contract verification, and `npm run verify` before PRE-AUDIT handoff.

## Rollout and rollback safety

Apply the additive migration before code. Do not delete published history for rollback. No deployment is authorized.

## Implementation stop conditions

Stop before Practice redesign, browser auth/CORS, Delivery F2, TOS projection, independent audit, merge, or deployment.

## Independent audit

Required later against the exact candidate; explicitly excluded now.

## Definition of Done

Bounded Core persistence/service/adapter/BO behavior and tests validate locally; no higher gate is inferred.
