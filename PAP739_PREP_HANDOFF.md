# PAP-739 — External DEV preparation handoff to FC1
Date: 2026-10-18, i5 DESKTOP-ISRDREN. Founder authorized this conversation to prepare product area 4 in isolated worktrees until FC1 handoff. **This is PARTIAL PREP, NOT a complete PR-ready feature, not In Review.**

## Authority
- Read Jira PAP-184, PAP-512, PAP-739, PAP-742 and live PAP-507 before continuing.
- Founder-approved UI source: i3 OneDrive `D:\OneDrive\PINO\GPT Technical\Prototype\APPROVED_UI_AUTHORITY\PAP-739-20261018-A9A309B9\index.html`, hash A9A309B94F5AC5B75385719B865DA9CF3F37118783F88B0720B9E7D50D1D46A0.
- PAP-512: FC1 sole MERGER, MERGE-ONLY terminal; FC2/FC3 OFF. No deploy/staging, D1 named environment migration/reset, Production action or merge by this conversation.

## Branch/worktree
- Core: `D:\PINO\worktrees\pap739-prep-core`, branch `prep/pap739-parents-guardian-core`, base origin/main at start 5d793c72dd13fb5a9298b4a7e36fb8500753b6be.
- Team: `D:\PINO\worktrees\pap739-prep-team`, branch `prep/pap739-parents-guardian-team`, base origin/main at start f6ccfa6caf2129248cd1b0960630f4f539ab75f5.
- FC1 PAP-738 worktrees untouched. Before cherry-pick/rebase recheck source ownership and new main.

## Implemented, verified
1. Core `ParentGuardianDirectoryService`: scoped GET Parent directory in SQL; both row visibility and linked-student counts bounded by authorized Centers; contact masking performed server-side; no raw-contact search; empty Center grants -> empty result; global can see unlinked Parents; bounded cursor.
2. Core BO transport GET `identity/parents-directory` and `identity/parents-directory/:id`; scoped Parent detail returns current Student links and masked contacts, no raw PII reveal.
3. Team `/bo/parents` uses real BoDataGrid/SidePeek, top nav, Overview/Students/Contacts/Audit, create/edit/link/unlink form contracts, dirty-close, 409 UI, student picker using existing scoped learner endpoint, no effective/history UI.
4. Core: `node node_modules/vitest/vitest.mjs run test/parent-guardian-directory.test.ts` -> **4 PASS** using mocked D1; `node node_modules/typescript/lib/tsc.js --noEmit` -> **PASS** after `wrangler types`.
5. Team source syntax: `node app/bo/parents/bo-parents.source.test.mjs` -> **PASS** 3 TS transpile checks + UI/API static assertions. Full Team typecheck/build **NOT VERIFIED**: npm ci aborted with missing Next dependencies.

## NOT implemented / BLOCKER (do not mislabel as finished)
- Canonical greenfield Guardian current-link schema and migration; no effectiveFrom/Until/ENDED/primary historical fields after safe consumer rewrite.
- Atomic scoped link/unlink + immutable Audit/idempotency/optimistic version + replay, Student intake/void, Parent Portal hard AuthZ, Toppi reader/trigger conversion. These MUST land coherently, not as a shadow history store.
- BO mutation endpoints (create/update contact, link/unlink), server-side PII reveal ACL and masked Audit detail. Team forms currently call CONTRACT FUTURE routes and receive errors; Core returns canManage=false until write-safe. Do not claim functional BO write acceptance.
- Core integration tests with actual ephemeral D1 and auth scope counterexamples; authenticated BO E2E, Team typecheck/build, exact-head CI and independent review.
- Migration of the 122 named Production Guardian records / 117 lacking creation Audit is separate explicit authorization, not part of this prep; NO live data touched.

## FC1 next
1. Re-read PAP-512 ROI/admission, avoid competing source ownership and merge queue until authorized.
2. Fetch the two prep branches, reconcile with new main. Run npm ci and exact tests in clean i5 worktree (Team Next dependency install first).
3. Resolve remaining Core current-link schema/command consumers, wire full BO routes, update permission registry, run full integration + Playwright.
4. Independent review, green exact-head CI, then FC1 merges under live plan. Until then keep Jira PAP-739 **In Progress / prep handoff, NOT In Review/Merged**.
