---
title: Little Piner Syllabus Content Runtime Handoff v1
feature_id: little-piner-syllabus-content
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Bounded Core implementation handoff subordinate to the approved Little Piner Syllabus Content spec
---

# Little Piner Syllabus Content Runtime Handoff v1

## Purpose

Implement one Core-owned Little Piner A+B+C profile attached to the neutral `HOUSE_CURRICULUM/little-piner` SyllabusVersion.

## Scope

Persist A as structured rich content plus Há»a cá»¥ tags, B as one ordered worksheet ID collection, and C as one exact published Practice resource/version/page relation. Save/read use protected BO; publication validates all parts as one unit.

## Non-goals

This bounded Core packet does not implement browser authentication/CORS, generic Media ingestion or library UX, Delivery F2 binding, TOS projection, independent audit, merge, or deployment.

## Required module boundary

Catalog owns the composed profile. Media validates B identity; Piano Practice validates C. Delivery Path projection and Workforce/Access TOS consumption remain separate later adapters.

## Persistence and migration

`little_piner_syllabus_profiles` is one row per SyllabusVersion with distinct A/B/C columns, revision/time, matching DRAFT `LITTLE_PINER` attachment guards, and immutable delete/publication behavior.

## Payload and validation contract

A uses the Art handoff's 64 KiB non-empty `{type:"doc",content:[...]}` and 0-32 unique 80-character tag limits. B is 1-20 unique ordered canonical Media IDs, each ready `PROTECTED_MEMBER` image/PDF. C uses the Piano handoff's exact published resource/version/page checks. All validate together on save and publish.

## Access and trust boundary

Protected BO operations authorize the neutral curriculum owner with existing GLOBAL catalog permissions. No Path scope is inferred for that global owner. Browser auth/CORS and TOS Workforce authorization are outside this handoff.

## Lifecycle and time

The entire A+B+C row is revisioned in DRAFT and frozen with parent publication. No partial publication or historical rewrite is allowed.

## Mutation safety and concurrency

Create/update use null/exact revision preconditions. D1 guards protect owner/profile/state and the parent atomic coordinator commits freeze/publication/audit/replay together.

## Audit and provenance

Publish audit records profile revision, tags, ordered B IDs, and exact C IDs; it omits rich document and media bytes.

## Policy and configuration implications

A+B+C composition and one shared B are invariants. Authored values are curriculum decisions. Storage/picker settings are not Policy Center policy.

## Errors and operational failure

Invalid A/B/C fails as `SYLLABUS_PUBLISH_INVALID`; stale and dependency failures use shared stable profile codes. One unavailable owner dependency fails the whole operation.

## Dependencies and prerequisites

F1 neutral ownership/applicability is locally integrated. Existing Media reads and Piano exact published-version reads are available. Delivery F2 and TOS are later consumers, not persistence prerequisites.

## Required tests

Cover valid A+B+C freeze, absent/invalid each part, duplicate B, exact C mismatch, stale revision, neutral-owner applicability, wrong Path/profile denial, immutable history, and atomic rollback.

## Validation commands

Run child/F1 tests, typecheck, migration checks, feature-contract verification, and `npm run verify` before PRE-AUDIT handoff.

## Rollout and rollback safety

Use the additive migration first and never delete published history as rollback. No deployment is authorized.

## Implementation stop conditions

Stop before browser auth/CORS, generic ingestion/library, Delivery F2, A+B/B+C TOS projection, independent audit, merge, or deployment.

## Independent audit

Required later against the exact candidate and excluded from this execution.

## Definition of Done

Bounded Core A+B+C persistence/service/adapter/BO behavior and tests validate locally; no consumer-integration gate is claimed.
