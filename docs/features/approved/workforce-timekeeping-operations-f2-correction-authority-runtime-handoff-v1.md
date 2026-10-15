---
title: Workforce Timekeeping Operations F2 Correction Authority Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved WFM-TIME-BO F2 correction authority instruction reconciled on 2026-09-06
parent_spec: docs/features/approved/workforce-timekeeping-operations.md
---

# Workforce Timekeeping Operations F2 Correction Authority Runtime Handoff v1

## Purpose

Implement WFM-TIME-BO/F2-CORRECTION-AUTHORITY as the narrow append-only correction layer for canonical CLOSED `TimekeepingSession` attendance only within the current Jira Job and applicable Directives for the assigned WFM scope.

## Scope

Add `TimekeepingCorrection` persistence and a private BO correction command for `CHECK_IN_AT` and `CHECK_OUT_AT`. Require a reason, exact `expectedLatestCorrectionId` lineage fence (`null` for the first correction), and `Idempotency-Key`. Extend the manager read projection to distinguish raw `recorded` attendance from latest-correction `effective` attendance while retaining existing raw top-level fields for F0/F1 compatibility.

## Non-goals

No OPEN-session close, `MISSED_CHECKOUT` execution, F3 UI, assignment-link correction, approval workflow, payroll/overtime policy, Duty exception redesign, arbitrary field editing, raw session update/delete, merge, deployment or shared-state mutation. F4 owns manager resolution of missed checkout.

## Dependencies and prerequisites

Depends on WFM-TIME-BO/F0 and the existing workforce-timekeeping, workforce-weekly-shift-planning, workforce-staff-records, tos-access-control and center-identity contracts. The packet is stacked on Core F0 PR #570 until F0 merges. Re-read global migration ordering before merge because pending PLT-DELIVERY and WFM-EXC worktrees already occupy 0081.

## Module and ownership boundary

WFM-TIME remains the sole raw `TimekeepingSession` attendance authority. F2 owns only append-only correction records and effective managerial projection. WFM-PLAN continues to own StaffShiftAssignment; WFM-DUTY retains checkout exception authority. BO transport resolves identity, replay evidence and typed input, then delegates to Workforce correction application logic. Do not query another module's persistence as an application API.

## Persistence and migration

Add `0082_workforce_timekeeping_corrections.sql`. Each row stores the target session, correction type, reason, immutable raw-facts snapshot, effective corrected endpoints, manager user, optional predecessor correction and creation time. DB guards require a CLOSED target whose recorded snapshot still matches, one root per session, one successor per correction, and append-only update/delete denial. Engineering selected 0082 only after finding pending 0081 collisions; Merge Tower must reconcile the final global migration sequence.

## Access and trust boundary

Register `staff.timekeeping.correct` as a BO mutation permission scoped GLOBAL/CENTER. Every command must authorize BO surface plus this permission against the target session's Center. Role names, UI visibility, caller-supplied principal claims and TOS/self permissions are not authority. Existing `staff.timekeeping.view` remains the manager read permission.

## Lifecycle and time

F2 accepts CLOSED sessions only. Corrected checkout must remain after corrected check-in. Corrected check-in must resolve to the original stored Center-local `workDate`; F2 never recalculates or changes stored workDate. The raw endpoints remain unchanged permanently. `MISSED_CHECKOUT` is reserved for F4 and rejected by the F2 transport.

## Mutation safety, idempotency, and concurrency

Use existing `command_receipts`: same key + same command returns the stored result; same key + changed payload conflicts. Replay is checked before current-lineage freshness so a valid historical replay remains deterministic even after later corrections. New mutations require `expectedLatestCorrectionId`; DB unique root/successor constraints and lineage triggers fence concurrent successors. Commit correction, audit and receipt atomically.

## Audit and provenance

Emit `WORKFORCE_TIMEKEEPING_CORRECTION_CREATED` with target session, type, reason, recorded facts, effective-before/effective-after values and predecessor correction. The audit actor is the authorized manager user. Never mutate raw WFM-TIME check-in/out audit or disguise corrected values as recorded values.

## Policy and configuration implications

No POLICY is introduced. Raw-attendance immutability, correction append-only semantics, chronological validity, Center-local workDate preservation, scoped authorization and lineage fencing are INVARIANTS. The manager correction itself is an OPERATIONAL_DECISION. Migration order is release/integration governance, not editable business policy. No new binding or secret.

## Team Surface Decision

Core authority only in F2. The consuming F3 surface is BO / Workforce / desktop split-view and must visually separate Recorded from Corrected. F2 does not authorize Team UI implementation by itself.

## Errors and operational failure

Invalid timestamp, reason, correction type or workDate semantics return controlled validation errors. OPEN session, stale lineage, concurrent successor and idempotency conflicts return controlled conflict errors. Unauthorized Center remains canonical Access denial. D1/internal failures must not be converted into successful correction results or raw SQL disclosure.

## Required tests

Prove raw CLOSED row byte/fact immutability, first correction, superseding correction, recorded/effective read projection, reason requirement, invalid ordering, Center-local workDate guard, OPEN/MISSED_CHECKOUT fail-closed behavior, matching/foreign Center authorization, exact idempotency replay even after lineage advances, same-key changed payload conflict, stale correction rejection, concurrent successor fencing, append-only update/delete triggers, atomic audit lineage, and unchanged F0 plus WFM-TIME regressions.

## Validation commands

Run `npx vitest run test/workforce-timekeeping-correction.test.ts test/workforce-timekeeping-bo-read.test.ts test/workforce-timekeeping.test.ts`, `git diff --check`, `npm run features:index`, and `npm run verify:feature-contracts`. Run broader repository verification only when its existing Cloudflare/test-global baseline permits useful signal; report baseline failures separately from packet failures. Do not run independent audit.

## Rollout and rollback safety

Local additive Core work only. Migration must precede runtime code because the read projection joins the correction table. No staging/production D1 mutation, deployment or migration operator execution in Engineering. Before merge, Merge Tower owns migration renumber/reconcile if queued 0081/0082 ordering changed. Rollback before shared migration is branch removal; post-migration release rollback is owned by Production Train, not this packet.

## Implementation stop conditions

Stop for destructive/ambiguous drift, duplicate source ownership, unresolved migration-number collision, need to mutate raw CLOSED history, need to close OPEN sessions inside F2, assignment correction semantics, approval workflow invention, or any attempt to merge/deploy. Do not weaken WFM-TIME immutable-session triggers or WFM-DUTY ownership to make correction easier.

## Definition of Done

F2 schema, correction service, BO command, permission, effective read projection and focused tests are implemented; raw history remains unchanged; validation evidence and migration dependency are documented; immutable candidate is pushed and PR opened. Engineering then stops at PRE-INDEPENDENT-AUDIT for this packet.

## Independent audit

A later independent reviewer must inspect exact PR head/base, migration ordering, append-only invariants, authorization, idempotency/concurrency, audit lineage and raw/effective projection before merge. This Engineering session must not perform that audit, mark ready-for-review, merge, stage or deploy.