# PAP-1219 · Classroom Diary v4 source reconciliation (2026-10-30)
Canonical Epic: PAP-727 v4. Implementation Task: PAP-1219. Related original Core PR #1770 / Story PAP-724, TOS adapter PAP-945.

## Safe branch provenance
- Core main was f40a51d6223fd407006a7f0649050b2fe2b45a92 at discovery.
- New isolated i5 worktree branch gpt/pap1219-diary-primitive-v4 sourced from dev/pap724-v18b-core-main-20261020 at 463b38e5 and merged with current main; did not mutate source author worktrees.
- Migration ledger reconciled 2026-10-31 against PAP-1230: canonical main now has 0150_open_studio_parent_center_proofs.sql (schema epoch 93); this unmerged Diary branch preserves that file and renumbers its own parent/evidence migrations to 0151_learning_path_diaries_v18b.sql and 0152_learning_path_diary_private_evidence.sql, targeting additive schema epoch 95. Earlier Diary numbering 0150/0151 and main epoch 92/branch 94 are historical only. Validate the current main D1 ledger again before any protected Staging deployment; no remote D1 mutation.
- TOS transport conflict resolved by retaining both authorized Diary dispatch and the main branch Open Studio support-session and walk-in handling.

## New bounded Core behavior
- Diary REGISTER permits omitted Mission; teacher's source-owned observation/notes persists on the stable Diary ID independently of Mission/Result/Progression.
- Draft with empty Mission outcome payload saves Diary notes; Close no longer requires legacy child Mission result or a required photo. Existing interest/notes/difficulty form and Core status remain, with server CAS/idempotency and actual staff + Center authorization.
- No new BO/HO writer. All existing private media evidence and Core BO source readers retained.
- No production/staging claim or automatic effect on Attendance, Duty, Subscription, PLS, Mission Result or Progression.

## Tests and open gaps
- Targeted TSX tests Core service, ACL, BO reader, TOS transport: 26/26 PASS.
- SQLite migration schema tests: 3/3 PASS.
- The public TOS Diary HTTP transport now fails closed with typed 409 DIARY_MISSION_RESULT_WRITER_MOVED_TO_INDEPENDENT_CORE when asked to register Mission child data, save nonempty legacy outcome maps, or append Mission children. Notes-only registration/draft remains available. Historical Diary child rows and internal legacy service methods are preserved for lossless migration; PAP-1189/PAP-1194 still need to audit and remove/bridge those internal paths and update the actual TOS UI before this can merge as v4 complete. Never silently accept a Mission result in Diary.
- The Core GLOBAL Diary list/get + authorization for HO is not yet implemented (PAP-1218/PAP-1221).
- BO Center and HO Global typed TDD runtime UIs not implemented (PAP-1220/1221); current i5 approved design must be checked and Founder review collected for new screens.
- Real authenticated TOS→BO→HO Staging E2E PAP-1222 not run.
- This branch is WIP. PR must remain DRAFT / no merge until source, tests, CI, migrations, auth and UI ownership are reconciled.
