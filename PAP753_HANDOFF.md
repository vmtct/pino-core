# PAP-753 source-backed independent DEV handoff — 2026-10-18

**Authority:** PAP-512 explicitly authorizes this conversation as external DEV only for PAP-751/752/753, not PAP-723/724/728. PAP-753 is BLOCKED on PAP-724 greenfield Core Diary contract, so **this is PREPARATION-ONLY**, not PR-ready implementation. FC1 remains sole MERGER; MERGE-ONLY, no Staging or Production.

## Source / state
- Machine: i3 DESKTOP-V53L956.
- Repo: `D:\PINO\worktrees\PAP-753-learning-integration-prep`.
- Branch: `prep/pap-753-learning-integration`; base origin/main `5d793c72dd13fb5a9298b4a7e36fb8500753b6be`.
- `node --test test/pap753-current-contract-audit.node-test.mjs`: 5/5 PASS.
- Tests intentionally ASSERT the **old coupling exists**; they are pre-change inventory, not tests of a completed decoupling. Rewrite/retire these baselines as acceptance transitions after PAP-724 is merged.

## Exact source call graph / blockers
1. `src/modules/participation/application/first-attendance-promotion-service.ts`:
   `FirstAttendancePromotionInput.diary:DiaryInput` mandatory, `requireForDiary(...)` before atomic commit, `planCreate(...)` appended to same `D1AtomicWriter`, stored replay/read joins `classroom_diaries` and returns required `diary`. Removing only `requireForDiary` or the route parser would break stored-result/readback and atomicity. Promotion also creates/resolves Guardian, Student, House Membership, Visit, Participation and Attendance; protect all identity/Center/registration and uniqueness constraints.
2. `src/modules/open-studio/application/open-studio-claim-settlement-service.ts`:
   `settleOwnerOutcome(PRESENT)` hard-requires `input.diary`, Owner `requireForDiary`, appends Diary `planCreate`; `consume(...)`, Participation `planSettlement`, audit and idempotency receipt are in one `commit(statements)`. Never create a "presence recorded" success if claim consumption/Attendance did not durably commit; preserve pass double-spend protection, registration/booking authorization and replay.
3. `src/transport/tos/day-of-learning-transport.ts`:
   `canonicalDiaryInput(body.diary,...)` enforces resolved Owner and Syllabus, used on First-Present, Open Studio OWNER PRESENT, registration-present, attendance correction and `settleWithDiary`. This is a cross-domain hard synchronous coupling; replacing one route alone is unsafe. Permission gates `session.attendance.submit`, `session.participation.manage`, `student.arrival.manage`, `open_studio.manage` must remain per operation; drop `session.evidence.submit` only where the new operation no longer writes Learning evidence, not globally.
4. `src/modules/participation/application/participation-settlement-service.ts`: follow `settleWithDiary` and attendance correction consumer call graph before swapping transport; distinct Attendance/Diary corrections must not cause double writes.
5. PAP-724 owns **new canonical Diary** register/close API, state and migration. PAP-753 must depend on that approved exported contract rather than reintroducing legacy Diary or another source of truth. PAP-728 shares TOS flow tests, not the integration writer.

## Safe integration order (after PAP-724 Core ready)
A. Add neutral **readback** to expose independently committed `presenceRecorded`, `identityResolved`, `commercialOutcome`, `learningEvidenceState`. These must be derived from canonical committed records: never speculative flags.
B. Adapt First Attendance result/replay so Diary can be absent or PENDING without breaking promotion idempotency/last-known truth. Preserve the atomic identity, guardian, Visit, Membership and Attendance transaction that is genuinely necessary; do not split a commercial charge without durable compensating evidence.
C. Adapt Open Studio OWNER PRESENT to settle Attendance/pass once without forcing Diary/Owner/Syllabus; audit and claim receipts remain in same atomic commercial settlement. Do not consume pass on failed transaction.
D. Update bounded TOS transports and permission guards: Attendance operation no longer demands Learning `canonicalDiaryInput`, separate teacher-authorized Mission Diary command still requires its own Learning permission.
E. Explicit consumer/test updates: First Attendance new/existing Student; Owner/Syllabus absent; Open Studio booking/registration pass, no-show and cancellation; idempotent retry, stale version, claim double-spend, denied Guardian/Center, orphan relations, no unwanted Duty/PLS, replay across partial errors. Legacy correction/lookup and `existingResult` must be addressed.
F. Exact-head Core+Team CI, review and PR; only FC1 may merge after PAP-512 admission. No production/staging activity.

## Do not misrepresent
- This branch does NOT modify service source/transport/runtime behavior. No consumer change, API, schema, remote DB, R2, or deployment has been made.
- A proposed interface or dry-run on this branch must NOT be treated as proof of a commercial/attendance invariant. The new Diary contract and its test fixtures are missing.
- The separate unauthorized prototype-prep branch for PAP-723/724 (`bb191cf`) should remain untouched by this scoped PAP-753 lane; do not merge it here.
