---
title: Art Syllabus Content Runtime Handoff v1
feature_id: art-syllabus-content
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Bounded Core implementation handoff subordinate to the approved Art Syllabus Content spec
---

# Art Syllabus Content Runtime Handoff v1

## Purpose

Implement the Core-owned ArtChitect profile attached to one exact `PLT-SYLLABUS` version without opening local-browser or TOS integration.

## Scope

Add a distinct Art profile table and application service. The payload is one structured rich-content document, ordered worksheet `MediaAssetId` references, bounded Há»a cá»¥ tags, revision, and update time. Save and read are exposed only through the existing protected BO transport and parent publication uses the existing atomic profile coordinator.

## Non-goals

This bounded Core packet does not implement browser authentication/CORS, generic Media ingestion or library UX, Delivery F2 binding, TOS projection, independent audit, merge, or deployment.

## Required module boundary

Catalog owns the profile and calls Media through `MediaAssetService`. Media remains identity/storage authority. The adapter returns publication statements and audit metadata to `LearningSyllabusService`; it never publishes the parent independently.

## Persistence and migration

`art_syllabus_profiles` is keyed by `learning_syllabus_versions.id`, stores JSON payload fields plus revision/time, and has D1 guards requiring a matching DRAFT `ARTCHITECT` attachment. Update is allowed only while the attachment and parent are DRAFT. Delete and post-publication mutation fail closed.

## Payload and validation contract

`richContent` is JSON with root `{type:"doc",content:[...]}` and non-empty content; its serialized size is at most 64 KiB. `worksheetMediaIds` contains 1-20 unique canonical IDs in author order. `artToolTags` contains 0-32 unique trimmed values, each at most 80 characters. Each worksheet must resolve to a ready `PROTECTED_MEMBER` Media asset with `image/*` or `application/pdf` MIME. This validates already-canonical references only and does not authorize ingestion or a generic library.

## Access and trust boundary

The BO route reuses server-side `catalog.learning.view` and `catalog.learning.manage` in the exact owner context. Origin, localhost, route visibility, and caller-selected profile kind grant no authority. Browser credential transport and CORS/CSRF are outside this handoff.

## Lifecycle and time

Only a parent DRAFT can receive saves. Revision begins at 1 and increments on exact-precondition updates. Parent publish freezes the attachment and profile meaning atomically; published history is immutable.

## Mutation safety and concurrency

Insert uses `expectedRevision=null`; an existing row conflicts. Update requires the exact current revision. D1 attachment/parent guards protect state, and publication uses the established atomic writer and idempotent parent command receipt.

## Audit and provenance

The parent publish audit records profile revision, ordered worksheet IDs, and tags; rich content is not copied into audit metadata. Draft saves are revisioned domain state but add no new audit event in this packet.

## Policy and configuration implications

Payload grammar and limits are invariants. Authored content and reference selection are operational curriculum decisions. Storage bindings and future picker configuration are deployment/editorial configuration, not Policy Center policy.

## Errors and operational failure

Invalid payload/reference returns `SYLLABUS_PUBLISH_INVALID`; stale writes return `SYLLABUS_PROFILE_STALE_REVISION`; unavailable Media validation returns `SYLLABUS_PROFILE_DEPENDENCY_UNAVAILABLE`; immutable or mismatched attachment errors retain the shared stable codes.

## Dependencies and prerequisites

`PLT-SYLLABUS/F1-PROFILES` is locally integrated. Existing Media identity/read contracts are available. No ingestion, library, Delivery, or TOS dependency is required to persist and publish this profile.

## Required tests

Cover valid save/publish/freeze, empty or duplicate worksheets, invalid Media state/class/MIME, stale revisions, wrong profile/owner, immutable published rows, ordered reference preservation, and atomic parent/profile publication failure.

## Validation commands

Run the child profile test, shared F1 tests, typecheck, migration portability/rebase checks, feature-contract verification, and repository `npm run verify` before PRE-AUDIT handoff.

## Rollout and rollback safety

The additive migration precedes code. Before production use, rollback is code-only while tables remain unused; published rows must never be deleted to simulate rollback. No deployment is authorized here.

## Implementation stop conditions

Stop before browser auth/CORS/CSRF, generic trusted worksheet ingestion/library, Delivery F2 binding, TOS projection, independent audit, merge, or deployment. A need to widen Media classes/MIME or rich-content semantics returns to governance.

## Independent audit

Required later against the exact candidate; explicitly not part of this execution.

## Definition of Done

The bounded Core table/service/adapter/BO contract and tests validate locally. This does not establish `LOCAL_INTEGRATED` or `PRE_AUDIT_READY` by documentation alone.
