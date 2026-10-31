---
title: Global Mission Definition Catalog Runtime Handoff
feature_id: learning-mission-catalog
document_type: IMPLEMENTATION_HANDOFF
spec_status: APPROVED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: PAP-1206 under PAP-1191 / PAP-1188, Founder directive 2026-10-31
---

# Global Mission Definition Catalog Runtime Handoff

## Purpose

Implement only the existing MissionDefinition HO writer cutover in PAP-1206; see the registered spec for the API contract and foundations.

## Scope

Native list/get/create/update/Archive on the existing Founder control plane; BO write denial once this path is wired. Use existing service and database.

## Required module boundary

Learning Mission owns canonical definitions. Founder dispatcher composes the HO adapter; BO/TOS remain readers. No cross-module persistence shortcut or vendor dependency in domain code.

## Persistence and migrations

Retain 0117 and 0149 byte-for-byte. No schema changes, physical DELETE, seeds or remote data operations.

## Access and trust

Authenticated canonical active GLOBAL Founder plus registered action permission; user actor and request provenance. No arbitrary role grant bypass; no BO mutation exposure.

## Lifecycle and time

ACTIVE/INACTIVE, versioned UTC updates. Archive uses PUT INACTIVE, never DELETE.

## Mutation safety and concurrency

Reuse service D1 atomic batch, receipt and CAS. Actor-bound HO idempotency keys, no replay before authorization, stale 409.

## Audit

Reuse atomic created/updated events with canonical user actor. Archive records INACTIVE after-state.

## Policy and configuration implications

No business policy or new deployment configuration. Invariants and operational decisions are classified in the spec.

## Errors and operational failure

Use existing typed 400/403/404/405/409 and Founder error envelope. Preserve real database failures.

## Required tests

Real SQLite persistence/replay/version/audit, Archive/no-delete, duplicate/invalid fields, live Founder/revoked/suspended/Center negatives, BO writes denied, BO/TOS reads preserved, existing concurrent CAS rollback.

## Validation commands

`node node_modules/vitest/vitest.mjs run --config vitest.learning.local.config.ts`; `node node_modules/typescript/bin/tsc --noEmit`; scoped ESLint; feature/foundation/module checks; `git diff --check`. Full repository verify and exact-head CI belong subsequent guarded PR validation.

## Dependencies and prerequisites

Existing MissionCatalogService, AccessService registry conventions, FounderControlPlane and migrations 0117/0149 are present at requested current-main SHA. No new runtime dependency or permission provisioning mutation.

## Rollout and rollback safety

Local source only. Sensitive ACL/transport PR needs Founder exact-PR scope admission and actual required CI before any merge/Staging action. Roll back source as a coordinated HO+BO cutover; no data rollback or old authoring restore implied. Staging authenticated E2E is PAP-1195; Production separately manual authorized.

## Implementation stop conditions

Hold unsafe cutover if HO cannot reach the canonical writer or actor/ACL/atomicity is unverified. Do not weaken guards or delete data.

## Independent audit

No review/INDIE/PAP-507 gate; frozen by current PAP-184. Actual security tests and protected repository checks remain required.

## Non-goals

HO/BO TDD UI, Result, Diary, assignment changes, permission grants, physical deletion, Cloudflare and Staging/Production mutation.

## Definition of Done

Bounded local code and focused checks pass; report exact files/results and remaining CI/CD/E2E separately. No staging or production completion claim.
