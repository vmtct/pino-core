---
title: Workforce Staff Private Data View Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-staff-private-data-view
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/workforce-staff-private-data-view.md
---

# Workforce Staff Private Data View Runtime Handoff v1

## Purpose

Implement the Founder-approved `WFM-STAFF-PRIV` contract across Core and Team: one explicit BO permission for Staff CCCD, Bank information, and protected CCCD documents, without expanding edit authority.

## Scope

Add `staff.record.private.view`; redact ordinary `staff.record.view` at the Core service boundary; add exact-Staff sensitive projection and protected CCCD document delivery; add explicit-reveal BO Staff-detail presentation.

## Non-goals

No Bank editing, payroll semantics, document replace/delete lifecycle, Staff home-Center model, role auto-grant, role-name checks, staging/Production mutation, merge, or deployment.

## Dependencies and prerequisites

`workforce-staff-records` remains LOCAL_INTEGRATED. Reuse Access Control, approved Staff registration encrypted PII and `STAFF_REGISTRATION_PII_KEY`, private Staff document R2, audit infrastructure, BO credential facade, and existing Staff Management UI.
## Module and ownership boundary

Core owns authorization, sensitive source resolution, projection, audit, and storage access. Team owns presentation and bounded credential forwarding only. Existing Workforce Staff Records remains canonical for Staff identity/profile; this feature adds no second Staff entity or storage authority.

## Persistence and migration

No new schema is required. Reuse `workforce_staff_members`, approved `workforce_staff_registration_requests`, registration/native Staff document tables, Access users/role assignments, and `audit_events`. Do not persist decrypted PII or duplicate Bank data.

## Access and trust boundary

GLOBAL and CENTER only. CENTER requires actor authorization at exact Center plus target Staff current direct active CENTER RoleAssignment at that Center. Do not infer Center from shift/timekeeping/classes/department/PATH/RUNNING_CLASS/UI state. Missing/wrong Center fails closed. No default Manager grant.

## Lifecycle and time

This is read-only. Sensitive projection is ephemeral per request and UI reveal. Current direct CENTER assignment validity uses canonical effective_from/effective_until at request time. Hide, target change and Center change clear revealed Team state.

## Mutation safety and concurrency

There is no business mutation. Successful reveal writes audit evidence only. Permission-registry synchronization remains additive and must not alter existing roles/assignments. Concurrent reads are independent and never persist decrypted sensitive values.

## Audit and provenance

Audit each successful metadata/document reveal with actor, target StaffMember, effective scope and field/document category only. Never audit CCCD number, Bank values, ciphertext, object key, URL, or bytes. Approved registration PII is preferred source; legacy Staff government-ID fields are fallback only when no approved registration exists.

## Policy and configuration implications

Privacy, explicit permission, no inference, fail-closed scope, and no PII in audit are INVARIANT. Which roles receive the permission is an OPERATIONAL_DECISION through dynamic ACL. `STAFF_REGISTRATION_PII_KEY` and private R2 binding remain DEPLOYMENT_CONFIG.
## Errors and operational failure

Missing permission/scope/target-center relation returns authorization denial. Missing Staff/document returns canonical not-found. Missing/decrypt-failed PII key or private storage fails closed without logging sensitive material. Team preserves Core status/request-id and document facade rejects invalid MIME/bytes.

## Team Surface Decision

BO Staff detail keeps the existing split view. Add one read-only “Thông tin riêng tư” panel with masked idle state, optional Center context from canonical Staff Access assignments, explicit reveal/hide, and protected document links. No new navigation or shell ownership.

## Required tests

Cover SPV-001..SPV-012 from the durable Test Impact Manifest: service-boundary redaction; deny-by-default; GLOBAL/CENTER positive/negative paths; approved-registration decrypt; legacy null Bank; audit redaction; binary no-store; wrong-target document denial; explicit-reveal/no-prefetch UI; dynamic registry exposure.

## Validation commands

Core: focused Vitest, `npm run typecheck`, `npm run lint`, `npm run verify:feature-contracts`, proportional `npm run verify`. Team: focused node tests, `npm run typecheck`, `npm run lint`, `npm run build`, proportional `npm run pino:verify`. Exact candidate Test Impact receipt must PASS.

## Rollout and rollback safety

Engineering does not deploy. Runtime change is additive except stricter redaction of CCCD from ordinary BO Staff read. Permission sync is additive. No schema migration. Rollback before merge is branch deletion; after release RC must follow normal reversible release procedure.

## Implementation stop conditions

Stop if implementation requires Bank write authority, payroll model, inferred Staff Center, role-name checks, direct/public R2 URL, persisted decrypted PII, new schema solely for duplicated sensitive data, or bypass of Core authorization.

## Definition of Done

Core + Team exact candidates pushed with PRs; local/full CI green; DEV self-audit complete; exactly one independent INDIE round complete; all findings remediated; final exact-head self-test and Test Impact candidate receipt PASS; canonical slice ledger updated; DEV_HANDOFF_READY emitted. No merge/deploy.

## Independent audit

Exactly one INDIE audit is executed after initial pushed candidate. Review binds to exact candidate heads and all findings must be remediated before final exact-head self-test and handoff.
