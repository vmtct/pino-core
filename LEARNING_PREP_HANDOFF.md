# Learning group 1 — independent prep handoff (PAP-723 / PAP-724 / PAP-728 / PAP-753)
Date: 2026-10-18. i3 worktree `D:\PINO\worktrees\PAP-723-learning-mission-prep`.
Base: `pino-core origin/main@5d793c7`. This is a **non-merged prep candidate**, NOT a completed implementation.

## Delivered and locally verified
- PAP-723 Mission local domain contract: normalized unique-code shape, name/level/status, Description, Guideline, PLS value, Paper B5/A4/A3; unresolved Path/prerequisite is PENDING diagnostic not a hard write block; optimistic version helper.
- PAP-723 draft isolated D1 migration `0117_learning_mission_catalog_greenfield.sql` (source only, NOT applied remotely): canonical table, unique code, constraints, indexes, delete guard, soft reference fields.
- PAP-724 pure two-phase Diary transition helpers: REGISTERED -> CLOSED same id/version, completed true OR false, one logical key per student/occurrence/mission; closure evidence false at REGISTERED and true at CLOSED regardless of mission outcome.
- Tests: `node node_modules/vitest/vitest.mjs run test/learning-mission-definition.test.ts test/learning-classroom-diary-transition.test.ts` **20/20 PASS**; `node migrations/verify_0117_mission_local.mjs` **6 SQL assertions PASS**.
- No changes to named D1, Team runtime, production, staging, PAP-512, FC worktrees, CI, or merge.

## Required integration work before this group is handoff-ready for FC merge
1. **PAP-723:** Implement Core repository/service with atomic audit + idempotency and authorization, BO list/create/edit Drawer and TOS read/search. Unique-code error must map to 409. Soft Path/prerequisite diagnostics must be reconciled by a trusted resolver, not permanently guessed by the pure validator. Migration sequence 0117 is provisional: re-check current main and migration ledger before PR; do not collide with other source authors.
2. **PAP-724:** Persist new Diary schema with one current row per student/context/mission; build authenticated register/reopen/close and audited correction, TOS authoring, BO read ledger, private R2 media upload confirmation and signed retrieval. Pure transition helpers are NOT DB/API implementation.
3. **PAP-728:** TOS mobile/desktop parity, core readback, loading/error/409, media and protected CDN E2E; no second Diary store.
4. **PAP-753:** Decouple First Attendance and Open Studio physical presence from Diary readiness while retaining atomic commercial entitlement. Not independently runnable until PAP-724 API is available.
5. **PAP-676 Duty:** CLOSED Diary, including missionCompleted=false, may satisfy duty evidence only when target/context reconciliation sufficient; REGISTERED never satisfies.
6. Full Core+Team integration tests, local D1 schema replay, exact-head CI/independent review and merge admission per PAP-512.

## Conflict/safety boundaries
- FC1 owns serial source and PAP-512 is MERGE-ONLY. Do not merge or deploy from this prep branch; FC must reconcile current origin/main and any concurrent work.
- The i3 source `D:\PINO\prototype\pino-core` is dirty and must not be used as a work base. Separate worktree was created from `origin/main`.
- The i3 `node_modules` directory in prep worktree is a local junction to PAP-663-core's dependencies for isolated tests. Do not copy or commit it; before cleaning worktrees, remove junction safely, not its target.
- No R2 bucket or Cloudflare remote mutation. Existing visits and commercial truth remain untouched.

## i5 follow-up — PAP-723 Core service candidate (2026-10-18)
- Added `src/modules/learning-mission/application/mission-catalog-service.ts`: caller-injected mandatory READ/MANAGE authorization, create/list/get/update, canonical record normalization, optimistic version, atomic Audit + idempotency receipt via D1.batch, replays and unique code handling.
- Added `mission-guarded-audit.ts` for fail-closed versioned update: if another writer advanced the record after read, SQLite deliberately aborts the batch rather than emitting false Audit/receipt. Tested with deterministic pre-commit race.
- Isolated `vitest.learning.local.config.ts` uses Node environment for native `node:sqlite`, avoiding Cloudflare Worker test pool's unsupported constructor. Three test files **25/25 PASS**; isolated migration **6 SQL checks PASS**.
- These are **Core service source-level proofs only**. BO/TOS handlers are not yet wired, full repo CI/typecheck and exact-head PR review are NOT green; in this i5 worktree `tsc --noEmit` cannot resolve D1 globals across the repository while reusing external node_modules, so do not claim typecheck success. Complete isolated deps/tooling and source-bound CI before PR-ready.
- Migration `0117_` is **provisional** and must be rebased against live main migration ledger (no remote D1 apply). No R2 or PAP-753 integration implemented.
- The source branch belongs to this authorized external DEV lane. Never merge/deploy from here; FC1 sole MERGER under PAP-512.
