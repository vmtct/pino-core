---
title: TOS Student Mission Assignment
document_type: FEATURE_SPEC
feature_id: tos-student-mission-assignment
feature_kind: INTEGRATION_SLICE
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder instruction 2026-11-05; PAP-1487 under Epic PAP-1188 MISSION
---

# TOS Student Mission Assignment

## Intent and ownership

Reconcile the explicit 2026-11-05 Founder instruction and live PAP-1487 into the
registry for this bounded transport slice. This does not approve the entire Mission
domain retrospectively. Core learning-mission owns Assignment identity and commands
through StudentMissionAssignmentService. HO owns global Definition authoring.
TOS authorized Staff Teachers own future Assignment execution. BO/HO become
read-only only after separately verified cutover; existing BO transport/grants stay intact.

## Behavior and API contract

All routes are relative to the existing TOS learning dispatcher. All requests require
studentId, centerId, runningClassId, localDate (YYYY-MM-DD), teachingContextKey
(runningClassId:localDate). GET accepts query parameters or the existing facade body;
ambiguous query/body values are invalid. No client Path, roster or eligible list is authority.

- GET learning/mission-assignments: student-bounded history, optional status, limit
  (1..100, default 50), offset (0..10000, default 0). Includes terminal history across
  contexts for this Student and Center; never another Student's assignments.
- GET learning/mission-assignments/:id: same Student/Center boundary; 404 otherwise.
- POST learning/mission-assignments: additionally missionId, expectedVersion: 0,
  optional contextLabel, request idempotencyKey. Creates version 1 in this occurrence.
- PUT learning/mission-assignments/:id/context: additionally expectedVersion >= 1,
  contextLabel, request idempotencyKey. Edits only the label, preserving contextKey.
- POST learning/mission-assignments/:id/cancel: additionally expectedVersion >= 1,
  reason, request idempotencyKey. Cancels without deleting history.

Responses use {data: StudentMissionAssignmentRecord} (201 create, 200 others),
or {data: StudentMissionAssignmentRecord[]} for list. IDs are the same canonical IDs
returned by existing BO reads. Mutations bind the occurrence and existing assignment
Student/Center/context before entering the canonical writer, including replay.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Reuse learning-mission application services, canonical IDs and existing table. Use
SessionFreeClassroomTodayService.projectDay for occurrence, real Path and CANDIDATE
roster. No BO proxy, second writer, direct D1 writes or schema changes.

### F2. Access Control, Actor Context, and Trust Zone

Server requires active canonical principal equal to context.actor, linked ACTIVE
StaffMemberAccessProof, and scoped TOS surface access. Reads require
session.roster.view at the selected Center. Mutations additionally require the
registered student.mission_assignment.execute permission (TOS, CENTER_ONLY).
No automatic Staff/TA grant; titles and roster read alone authorize no mutation.
Wrong Student/Center/class/occurrence, conflict roster, actor or grant denies.
Support-originated mutation remains denied by the outer support boundary.

### F3. Lifecycle and Time

Occurrence/date resolved at server request time. ASSIGNED -> CANCELLED is terminal;
existing service controls version/lifecycle. Reads retain cancelled and legacy history
for an authorized Student, including archived Mission definitions.

### F4. Mutation Safety, Idempotency, and Concurrency

commandReplayEvidence fingerprints normalized command plus authenticated actor;
reuse existing atomic receipt, duplicate-active constraint, CAS and service replay.
No preemptive stale-version comparison that would break retries. Create explicitly
expects absence (version 0). No weakening of PAP-1278's existing trigger: authentic
enrollment rejection remains a separate owner blocker and must surface as 403.

### F5. Audit and Change Provenance

Existing service atomically emits assigned/updated/cancelled audit with canonical
user actor. No new event stream or synthetic audit. No hard deletes.

### F6. Policy, Configuration, and Decision Ownership

These checks are INVARIANT. Assignment commands are OPERATIONAL_DECISION.
No configurable POLICY or DEPLOYMENT_CONFIG introduced; Policy Center not applicable.

### F7. Errors, Observability, and Operational Failure

Invalid contract 400; ACL/occurrence/roster/Path/eligibility 403; missing/out-of-student
detail 404; duplicate/stale/terminal 409. Prerequisite Missions fail closed with
MISSION_ASSIGNMENT_PREREQUISITE_PROOF_UNAVAILABLE: no approved Assignment
prerequisite proof source is established. Diary outcomes and eligible lists alone
are not substituted. ACTIVE+READY Mission with exact canonical path_program_id is
required for mutation; snapshot-only Path mapping is insufficient.
The existing normalizeMissionDefinition marks any supplied Path link PENDING
(PATH_UNRESOLVED); no Assignment change upgrades that state. Catalog-owner
reconciliation must supply real ACTIVE/READY Path evidence before live create can
pass. Local tests model that required state explicitly and do not prove it exists
in Staging. No reconciliation or data repair is part of this slice.

## UX implications and delivery limits

PAP-1488 consumes this contract with PINO DS and approved TOS prototype; retain
403/404/409 states and idempotency keys on retry. Prerequisite execution, permission
materialization and explicit role grant, PAP-1278, authenticated staging readback/E2E
and BO retirement need separate owner completion. This local change does not grant
any role, alter BO/HO/Diary/Result/D1/Production or authorize release.

## Final PAP-1487 post-review correction, 2026-11-05

Create-only checks: Mission ACTIVE + READY + matching canonical Path and no unsupported prerequisite. An already-ASSIGNED record remains editable/cancelable (reason + expectedVersion + immutable audit) even after HO archives its definition; authenticated TOS Staff grant, correct Center/Student/occurrence/roster, matching assignment context and same Core service remain mandatory.

Final focused test receipt, independent of the earlier 28-case interim result: **30/30 PASS** on Node v24.19.0 using --experimental-transform-types and a temporary module-registerHooks relative .ts resolver (file:///C:/Users/ADMIN/AppData/Local/Temp/pap1487-ts-loader-20261105.mjs); cases include 11 PAP-1487, 12 PAP-1208 and 7 Mission history. git diff --check PASS. No Test D1/Production write.

The ordinary tsx/npm.ps1 Windows execution and partial dependency/typecheck attempts did not yield a trusted full lint/typecheck result; repository-wide verification is **NOT_VERIFIED**. Protected exact-HEAD GitHub CI remains required. No role auto-grant, BO writer retirement, Staging or Production deployment.