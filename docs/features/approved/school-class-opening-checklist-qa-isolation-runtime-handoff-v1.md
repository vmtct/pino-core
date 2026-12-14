---
title: Class Opening Checklist QA Catalog Isolation Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: school-class-opening-checklist-qa-isolation
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/school-class-opening-checklist-qa-isolation.md
---

# Class Opening Checklist QA Catalog Isolation Runtime Handoff v1

## Purpose

Deliver the Staging isolation approved under PAP-2774 within the existing Opening Evidence epic.

## Scope

Add the smallest explicit QA scope control to the existing Founder HO Create drawer. Preserve normal create behavior and carry scope through strict command, readback and retry decoders. Consume the same Core configuration paths for BO and TOS.

## Non-goals

No global grant, synthetic data in Cần Thơ, Production mutation, new access route, catalog redesign or Staff Pilot downtime.

## Dependencies and prerequisites

Pin current Core and Team Staging builds. Use the admitted active canonical QA Center and existing Checklist permission identities. Coordinate a fresh migration number and isolated source paths through current JIT governance before protected delivery.

## Required module boundary

Core Delivery owns the scope and visibility check. The private HO transport resolves the selected QA scope to the active QA Center on Staging. Team HO provides user intent, while BO/TOS consume existing Core data.

## Persistence and migration

Use forward-only migration and store QA revisions outside the legacy global catalog so old Core readers cannot expose them after a rollback. Use a scoped catalog projection for the current runtime. Reconcile assignment and photo capacity triggers and the current-requirements view transactionally. Leave applied migrations and historical snapshots untouched.

## Access and trust

Use authenticated Founder HO for create and lifecycle, BO with scoped Checklist permissions, and assigned Staff TOS. The server resolves the Center. Reject invalid, foreign or inactive scope and any attempt to change scope after creation.

## Lifecycle and time

Keep existing DRAFT, PUBLISHED and RETIRED transition rules, immutable scope, class versions, occurrence dates and earlier snapshot contents.

## Mutation safety and concurrency

Verify scope within database assignment admission. Preserve duplicate detection, version CAS, photo capacity on both assignment and item edits, exact replay receipts and immutability. No cross-Center fallback.

## Audit and provenance

Retain canonical actor, item, Center, previous revision and command receipt. Capture positive and negative readback without credentials, roster PII or pilot photos.

## Policy and configuration implications

The server-owned scope invariant is Staging-only. Use canonical QA Center admission and preserve all existing role definitions and Production defaults.

## Errors and operational failure

Fail closed for missing scope, out-of-date choice and foreign item IDs without leaking catalog rows. Reconcile outcomes after ambiguous requests and rerun only an admitted exact request.

## Required tests

On migrated empty and existing SQLite data, prove QA creation, same-key replay and scope mismatch, publish and retire, same/foreign Center selection and write behavior, rollback read isolation, global compatibility, photo-limit and snapshot transaction safety. On Team, verify the native create control, strict scope-aware reads and commands, retries, and unchanged BO/TOS rendering. Run hosted QA with synthetic fixtures only after guarded delivery.

## Validation commands

Run `npm run features:index` and the repository feature-contract and migration checks on the exact Core head, then the focused Checklist suites and protected repository CI. Run Team lint, typecheck, focused tests and exact served parity before G4.

## Rollout and rollback safety

Validate the additive schema first, then backwards-compatible Core, then the Team user-facing change. Verify both supplier pins. A previous Core reader sees no scoped rows in the legacy catalog. Affected QA fixtures pause on rollback with evidence retained. Pilot catalog and requests continue normally.

## Implementation stop conditions

Stop the affected write if the approved QA Center is unverified, shared resource admission is missing, or the current migration or runtime can leak a scoped item into Pilot. Founder Gate2 and Production remain separate.

## Independent audit

N/A_BY_SOLO_FOUNDER. Preserve machine verification and obtain separate Founder acceptance for the scoped Staging experience.

## Definition of Done

Registry and spec verified. Exact Core and Team source and runtime parity, QA-only publication and negative Pilot proof, with fixture lifecycle and evidence reported separately.
