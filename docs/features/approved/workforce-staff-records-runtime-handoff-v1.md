---
title: Workforce Staff Records Runtime Handoff v1
document_type: CODEX_HANDOFF
feature_id: workforce-staff-records
spec_status: APPROVED
handoff_status: READY_FOR_CODEX
parent_spec: docs/features/approved/workforce-staff-records.md
---

# Workforce Staff Records Runtime Handoff v1

## Purpose

Authorize the bounded current-record cutover from Notion to Core.

## Scope

Implement additive migration `0011`, normalized operational profile persistence, source-value provenance, private document metadata and a provider-neutral private object port backed by a dedicated R2 binding. Reuse `StaffMember` and `legacy_id_mappings`; never duplicate identity or reuse public media delivery.

## Non-goals

Payroll, leave, future scheduling, public files, production infrastructure, production import and deployment.

## Dependencies and prerequisites

`workforce-identity-foundation` remains LOCAL_INTEGRATED. Access may remain PARTIAL but its canonical User/link and authorization kernel are reused.

## Module and ownership boundary

Workforce owns records and document metadata. Access owns User/link/authorization. Object storage is behind a Workforce application port; Team OS may use only private Core contracts.

## Canonical model and contracts

The existing StaffMember UUIDv7 is the aggregate identity. Operational scalar fields are normalized columns; repeated source Functions/Programs are provenance records until their canonical owners can be mapped. StaffDocument metadata references canonical StaffMember and a private opaque object key.

## Persistence and migration

Migration `0011` extends `workforce_staff_members` and adds source-value/document tables. All IDs are UUIDv7. Notion IDs remain mapping/provenance only.

## Access and trust boundary

Sensitive fields are server-only and self-only. Broad reads omit them. Document reads are protected, streamed, and never public URLs.

## Lifecycle and time

Existing active/inactive lifecycle is unchanged. UTC source/import/update timestamps are distinct; no hard delete is introduced.

## Mutation safety and concurrency

The importer must expose inventory/plan/dry-run/apply/verify artifacts, use exact adapter-shaped fixtures when live read credentials are unavailable, checksum inputs, and fail closed on duplicates, conflicts, or unsupported values. Production import/upload and resource creation are forbidden.

Private self-service contracts authorize the authenticated canonical User/linked ACTIVE StaffMember with the registered self permissions; callers cannot select another target. Download is streamed or short-lived through the protected contract and never returns a public bucket URL.

## Audit and provenance

Preserve source scope/page/property, checksum and source timestamps. Audit protected mutations without sensitive values.

## Team Surface Decision

The Core slice itself creates no navigation. Later Team OS integration inherits TOS `Ca làm`, mobile-first, with canonical self-only permission context and no BO shell change.

## Policy and configuration implications

Privacy/storage/identity are invariants; import selection is operational; bindings and credentials are deployment config; no policy is introduced.

## Errors and operational failure

Fail closed with stable validation/conflict/forbidden/integrity outcomes. Logs omit PII, tokens, signed URLs and bytes.

## Required tests

Cover full field inventory, no silent loss, idempotency, duplicate/conflict/bad-date failure, least-privilege responses, object authorization/hash/mime/size validation, and fresh migrations.

## Validation commands

Run `npm run verify`, `npm run verify:feature-contracts`, `npm run verify:migrations:portable`, fresh local D1 apply, and exact-head CI.

The one-time importer application entry point is `NotionStaffImporter` in
`src/modules/workforce/application/notion-staff-import.ts`. Invoke its phases in order:
`inventory(sourceScope, records)`, `plan(sourceScope, inventory.records)`, `dryRun(plan)`,
`apply(plan)`, and `verify(plan)`. `npm run test:workforce-staff-records` exercises all phases
with adapter-shaped fixtures and makes no network or production-resource calls. A live operator
must supply records from a separately reviewed read-only Notion extractor; no Notion client or
credential is embedded in Core.

## Rollout and rollback safety

Prepare inventory/backup/dry-run/apply/verify/cutover steps only. Before the irreversible authority switch, rollback is code/config rollback plus untouched Notion runtime. After switch, Core is authoritative and Notion remains read-only evidence. No production action is authorized.

## Codex stop conditions

Stop for ambiguous identity/profile conflict, orphan relation, unsupported value/date, missing private binding, authorization ambiguity, or any required production mutation.

## Definition of Done

Definition of Done requires full field mapping/no silent loss, sensitive-response/log tests, R2 authorization/integrity tests, fresh `0001..0011`, repository verify gates and independent PRE-MAIN review with no P0/P1 drift.

## Independent audit

A fresh reviewer compares spec, migration, contracts, adapters and tests at the exact head before merge; production requires a separate release audit.
