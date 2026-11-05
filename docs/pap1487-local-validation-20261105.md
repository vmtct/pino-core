# PAP-1487 / Epic PAP-1188 MISSION — local delivery receipt

Base and branch: bb33fa00875ef7c48a84b616c3818cd22664677f,
feat/pap1487-tos-assignment-core-20261105. Initial worktree clean. Local main
08707ed88482e669d5c7831683b04128f4584952 is an ancestor, not the requested newer
base; no checkout/reset/rebase was performed. No commit, push, merge or deploy.

Authority read: live PAP-184, PAP-1088, PAP-1487 and the explicit Founder instruction
2026-11-05. Registered the narrow transport contract as
PLT-TOS-MISSION-ASSIGN / tos-student-mission-assignment under PAP-1188; no claim
of retrospective whole-Mission approval or release readiness.

## Changed files

- src/modules/learning-mission/application/tos-mission-assignment-authority.ts:
  actor/Staff/Center/occurrence/roster/Path/Mission guards; prerequisite denial.
- src/transport/tos/student-mission-assignment-transport.ts: typed scoped API,
  existing command service, replay evidence and service-error mapping.
- src/transport/tos/tos-transport.ts: dispatcher registration.
- src/modules/access-control/domain/permission-registry.ts: TOS CENTER_ONLY execute,
  no grant changes.
- ops/pap1487-tos-mission-assignment.node-test.ts: focused SQL-backed transport tests.
- package.json: include those tests beside existing PAP-1208 tests in portable validation.
- docs/features/approved/tos-student-mission-assignment.md and corresponding
  tos-student-mission-assignment-handoff.md: contract, F1–F7 and bounded handoff.
- docs/features/feature-registry.json and generated INDEX.md: narrow scope registration.
- This receipt.

## Validation

PASS: 28 tests across ops/pap1487-tos-mission-assignment.node-test.ts (9),
ops/pap1208-student-mission-assignment.node-test.ts (12) and
ops/pap1188-mission-history.node-test.ts (7). Includes actual TOS create -> existing
BO detail transport same-ID readback against one in-memory database, terminal history
after Mission deactivation, duplicate/idempotent retry, changed-fingerprint conflict,
CAS, audit/receipt counts, real authorization-kernel scope tests and negative cases.
This is local integration evidence, not authenticated Staging E2E.

No node_modules present; no packages installed. Tests executed with Node v24.19.0
--experimental-transform-types and a temporary registerHooks resolver adding .ts
to extensionless relative imports; resolver removed after use. The normal repository
command with dependencies is node --import tsx --test followed by the three paths above.

PASS: node scripts/verify-feature-contracts.mjs (62 registered features),
node scripts/verify-module-boundaries.mjs, git diff --check.

Full npm.cmd run verify attempted: stops at lint because eslint is unavailable.
Typecheck, Wrangler checks, Vitest/full suite, exact-head CI and authenticated
Staging E2E were not run. No claim of full verification. No browser session opened.

## Precise blockers and PAP-1488 next action

1. No approved Assignment prerequisite-proof source was established. Every Mission
   declaring a prerequisite is denied with 403
   MISSION_ASSIGNMENT_PREREQUISITE_PROOF_UNAVAILABLE. Diary outcomes/eligible list
   are not substituted.
2. Existing Mission normalization marks supplied Path links PENDING/PATH_UNRESOLVED.
   Catalog owner must reconcile actual ACTIVE/READY canonical path_program_id;
   this change does not manufacture readiness. Live eligible data was not verified.
3. PAP-1278's existing enrolled-Student Center trigger remains unchanged. Its 403
   propagates; no fixture workaround, migration or data repair was made.
4. Permission is code-registered only; existing materialization/provisioning owner
   must make it available and explicitly grant an authorized Teacher at CENTER.
   No Staff/TA role is automatically granted mutation authority.

PAP-1488 can integrate the typed API in the registered spec now, retaining
unavailable/403/404/409 states and request idempotency keys. All routes require
the five explicit scope fields. Create expectedVersion=0; update/cancel >=1.
Use PUT :id/context for contextLabel only and POST :id/cancel with reason.
Reuse returned canonical assignment IDs for BO readback. Complete dependency-backed
authenticated integration separately; BO write cutover remains separately gated.

## Final PAP-1487 post-review correction, 2026-11-05

Create-only checks: Mission ACTIVE + READY + matching canonical Path and no unsupported prerequisite. An already-ASSIGNED record remains editable/cancelable (reason + expectedVersion + immutable audit) even after HO archives its definition; authenticated TOS Staff grant, correct Center/Student/occurrence/roster, matching assignment context and same Core service remain mandatory.

Final focused test receipt, independent of the earlier 28-case interim result: **30/30 PASS** on Node v24.19.0 using --experimental-transform-types and a temporary module-registerHooks relative .ts resolver (file:///C:/Users/ADMIN/AppData/Local/Temp/pap1487-ts-loader-20261105.mjs); cases include 11 PAP-1487, 12 PAP-1208 and 7 Mission history. git diff --check PASS. No Test D1/Production write.

The ordinary tsx/npm.ps1 Windows execution and partial dependency/typecheck attempts did not yield a trusted full lint/typecheck result; repository-wide verification is **NOT_VERIFIED**. Protected exact-HEAD GitHub CI remains required. No role auto-grant, BO writer retirement, Staging or Production deployment.