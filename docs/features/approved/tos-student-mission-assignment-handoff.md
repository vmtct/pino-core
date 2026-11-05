---
title: TOS Student Mission Assignment bounded transport handoff
document_type: IMPLEMENTATION_HANDOFF
feature_id: tos-student-mission-assignment
spec_status: APPROVED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder instruction 2026-11-05; PAP-1487 / PAP-1188
---

## Purpose

Implement only the bounded transport in the parent spec, including fail-closed prerequisite denial.

## Scope

Typed GET list/detail, POST create, PUT context, POST cancel; TOS dispatcher and permission registry.

## Non-goals

No grants, migration, BO/HO retirement, Diary/Result changes, fixture or environment writes.

## Required module boundary

Transport composes Access, Workforce proof, Participation projection and existing learning-mission writer.

## Dependencies and prerequisites

Existing Access/Workforce identity and Participation projectDay contracts. Missing Assignment
prerequisite evidence denies that Mission. PAP-1278 trigger repair is separately owned.

## Access and trust boundary

Parent F2 governs; actor equality, active real Staff, scoped roster read and explicit CENTER execute grant.

## Lifecycle and time

Parent F3 governs; server projected occurrence; terminal history preserved.

## Mutation safety and concurrency

Parent F4 governs; reuse replay/CAS/atomic duplicate-active guarantees. Never add a writer.

## Persistence and migrations

Existing table/service only; no migrations or data writes outside commands.

## Audit and provenance

Existing transactional service audit with canonical authenticated actor.

## Policy and configuration implications

No new policy/configuration; invariant and operational decision only.

## Errors and operational failure

Parent F7 governs; preserve 403 from PAP-1278 and truthful unavailable prerequisite proof.

## Required tests

Explicit Center Teacher grant; no grant/TA/inactive; wrong scope/occurrence/Student;
inactive/PENDING/wrong Path/prerequisite Missions; duplicate/replay/stale; same IDs and bounded history.

## Validation commands

git diff --check; focused transport and existing Assignment tests; lint, typecheck,
feature contracts and npm run verify where local dependencies support them. Record unavailable tools truthfully.

## Rollout and rollback safety

Uncommitted local delivery only. No cutover/grants/deploy implied. Existing BO remains intact.

## Implementation stop conditions

Deny missing canonical evidence. Do not work around PAP-1278, fabricate grants or weaken ACL.

## Independent audit

Optional read-only evidence under current PAP-184. No new reviewer gate.

## Definition of Done

Reviewable local diff, tests and precise limitations; PAP-1488 contract handoff. No commit/push/merge.

## Final PAP-1487 post-review correction, 2026-11-05

Create-only checks: Mission ACTIVE + READY + matching canonical Path and no unsupported prerequisite. An already-ASSIGNED record remains editable/cancelable (reason + expectedVersion + immutable audit) even after HO archives its definition; authenticated TOS Staff grant, correct Center/Student/occurrence/roster, matching assignment context and same Core service remain mandatory.

Final focused test receipt, independent of the earlier 28-case interim result: **30/30 PASS** on Node v24.19.0 using --experimental-transform-types and a temporary module-registerHooks relative .ts resolver (file:///C:/Users/ADMIN/AppData/Local/Temp/pap1487-ts-loader-20261105.mjs); cases include 11 PAP-1487, 12 PAP-1208 and 7 Mission history. git diff --check PASS. No Test D1/Production write.

The ordinary tsx/npm.ps1 Windows execution and partial dependency/typecheck attempts did not yield a trusted full lint/typecheck result; repository-wide verification is **NOT_VERIFIED**. Protected exact-HEAD GitHub CI remains required. No role auto-grant, BO writer retirement, Staging or Production deployment.