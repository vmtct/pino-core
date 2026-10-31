# PAP-724 V18b Core — isolated DEV save boundary (2026-10-20)

Status: IN PROGRESS, SOURCE CHECKPOINT ONLY. NOT REVIEW / PR-READY / MERGED.

## Authority, ownership and preserved source
- Founder V18b UI acceptance PAP-727 #13970 / PAP-728 #13969.
- PAP-512 front-of-description FC1 DO-NOT-PICK fence and comment #14101.
- External DEV owner for PAP-724/PAP-728/PAP-753 until explicit Review handoff; FC1 solely merges afterward.
- Worktree: D:\pino-worktrees\pap724-v18b-core-20261020
- Branch: dev/pap724-v18b-core-20261020
- Source base: pino-core main at 8929c9232db7dc45f005f1abc7ab61f64595184a.
- Old PAP-724 worktree at D:\pino-worktrees\pap724-diary-author retained without resets, including its uncommitted test diff and obsolete one-Mission-per-Diary branch @ 992e665a.
- V18b i5 prototype worktree retained without edits.

## Saved additive source
1. src/modules/learning-mission/domain/path-diary.ts — pure Student x teachingContext x Path Diary aggregate; 1:N child Missions; REGISTERED/SaveDraft/Append/Close; server contract distinguishes persisted true/false/null Mission results from final closure, includes version and verified evidence guard; no Session/Attendance/fee/PLS side effects.
2. migrations/0142_learning_path_diaries_v18b.sql — additive isolated parent and child tables with local FK, unique Path Diary identity, append requires saved draft/all existing Missions true, closure requires durable child outcomes, identity and post-close guards; no global Session FK, no legacy table deletion. Contract schema epoch 72 -> 73. SOURCE ONLY, not applied to any remote D1.
3. test/learning-path-diary-v18b.test.ts plus test/learning-path-diary-schema.node-test.mjs for pure domain and native SQLite trigger regression.

## Verified quality and caveat
- Vitest domain: 5/5 PASS.
- Node native SQLite migration/trigger: 3/3 PASS.
- Targeted standalone TypeScript compilation of new domain module: PASS.
- Drift protocol verification: PASS (7 contract epochs).
- Migration portability: PASS (127 migrations).
- Entire repository TypeScript tsc --noEmit is NOT green in this isolated worktree: missing generated Cloudflare worker declarations (Env, D1Database, R2Bucket, etc.) across extensive pre-existing files. Generate local Wrangler types and rerun before PR; do not claim full typecheck.
- Targeted ESLint on new TypeScript module/tests: PASS; Node --check for SQL test runner: PASS. Exact-head PR CI not run; no PR yet.

## Remaining before actual In Review handoff
- Authenticated Core persistence/reader and actual transport, Teacher/TA center-scoped ACL, Mission catalog Path/prerequisite validation, optimistic concurrency CAS, idempotent receipts, audit, same-ID reload across staff/devices.
- Private R2 confirmed attachment writer/readback and authorized access; Core must derive verified evidence count from persisted protected objects, never trust caller count.
- Bind V18b TOS to Core and BO to same read-only Core Diary ledger; no separate BO CRUD store.
- Execute exact-code local pre-merge E2E and integration tests, 403/409, refresh/mobile/BO.
- Map existing Diary/Attendance/Visit/First Presence consumers before retiring old paths; PAP-753 dependent until PAP-724 Core interface exists.
- Global Session retirement and Subscription consumption are separate Founder decisions; never invent REGISTERED/CLOSED billing eligibility, two-Path debit, or overage policy.
- Before PR, reconcile fresh origin/main, migration numbering, schema epoch, Cloudflare generated types and exact-head CI.

Boundary is a source checkpoint only. FC1 MUST NOT pick PAP-724/728/753 before explicit genuine Review/PR-ready handoff.


## Checkpoint 2 — V18b Core persistence — 2026-10-20 ~13:07 +07

- Latest Core main: 4f3c08e2499bba85c6db34d0c794fa93dc779ce2 (PAP-801), latest main migration 0126 payroll, schema epoch 72. External PAP-724 branch rebased to main; Diary migration renumbered to 0127 and schema epoch advanced to 73; no remote migration.
- Added src/modules/learning-mission/application/path-diary-service.ts: Core writer using canonical D1 Path Diary identity, Register / Get / SaveDraft / Append / Close. Atomic batch, idempotent receipt, guarded audit, optimistic CAS; losing races cannot commit fake audit/receipt. Center-scope read, authorization injected before writes, private evidence provider required for Close. Single Diary ID, separate same-Path child Mission outcomes.
- Native SQLite integration tests test/learning-path-diary-service.node-test.mjs: 5/5 PASS covering registration replay, draft/append, evidence closure, denied ACL and concurrent CAS. Schema SQLite 3/3 PASS; drift protocol PASS; portability PASS for 128 migrations.
- Generated Cloudflare worker types locally using Wrangler types. Full-project TypeScript PASS after generation; old worktree-wide TypeScript caveat above is superseded.
- NOT authenticated TOS/BO transport integration yet. DiaryAccess must be bound to verified role/center/roster scope, Mission catalog Path/prerequisite selection validated, and evidence provider wired to real authorized private R2 metadata. No routes, UI bindings, security integration acceptance, PR, deployed migration or Production changes.
- Close evidence count is NOT supplied by a client. No Subscription debit, Attendance, Duty or PLS writes.
- Next source slice: scoped authenticated API, Mission selection and private-media authority, real TOS/BO same-ledger, E2E then exact-head PR CI. Not PR-ready or FC1-pickable until an explicit Review handoff.

## Branch rollover / clean checkpoint 2
- New non-destructive branch: dev/pap724-v18b-core-main-20261020. Supersedes development branch dev/pap724-v18b-core-20261020 for NEW source only; do not force push or delete the old remote history.
- New source base after rebase: pino-core main 4f3c08e2499bba85c6db34d0c794fa93dc779ce2. Migration 0127 and schema epoch 73 confirmed distinct from merged PAP-801 migration 0126.
- Source gate results: Core full-project TypeScript PASS; targeted ESLint PASS; Node native combined writer/schema 8/8 PASS; drift protocol PASS; 128 migrations portability PASS. Domain Vitest earlier 5/5 PASS. No PR, authenticated browser E2E, merge, staging, deployment or remote D1 changes.
## Checkpoint 3 — Concrete TOS authority + Mission catalog validation — 2026-10-20

- Current founder PAP-512 verification override: pre-merge browser/E2E is optional diagnostic only; required source CI/security/migration remains. External Learning source fence PAP-724/728/753 preserved.
- Source: added `src/modules/learning-mission/application/tos-path-diary-authority.ts`. Caller supplies an authenticated Core AccessPrincipal and canonical AccessService, not a claimed staff id or permission.
- `authorize` enforces signed-in same actor, staff member, actual active RunningClass in Center, matching Path, exact `runningClassId:YYYY-MM-DD` occurrence key, projectable (not excluded) recurring occurrence, projected/manual roster membership and exact scoped `session.evidence.submit` / `session.roster.view` authorization.
- Core writer now invokes `resolveMission` to obtain ACTIVE Mission snapshots from Core catalog for Register/Append. Rejects client mismatched code/name, wrong Path, missing Mission and prerequisite without prior persisted completed Mission of same Student/Path. No blind client snapshot writes.
- Path UUID normalization corrected to lowercase in domain identity and persisted records; prevents registered Diary from becoming unreadable due to uppercase Path key.
- Protected media count is deliberately fail-closed at zero until authenticated private R2-backed evidence contract is implemented. The concrete authority is SOURCE ONLY, not wired into live TOS routes yet. Therefore this branch does not complete Close UI or authenticated upload.
- Verification: native SQLite + authority/service test suite **15/15 PASS**, full Core `tsc --noEmit` PASS, targeted ESLint PASS, 128 migration portability PASS, staged diff check PASS. No PR, no exact-head CI, no merged code, no remote D1/deploy.
- Next external DEV slice: authenticated TOS/BO diary transport wiring, private R2 attachment proof/ACL, production integration code/tests, exact-head PR CI; handoff to FC1 only at explicit Review.
## Checkpoint 4 — TOS + BO shared Core Path Diary transport (2026-10-20)

- TOS dispatcher now wires the concrete PathDiaryService and TosPathDiaryAuthority. POST learning/path-diaries REGISTER; GET learning/path-diaries/:id?centerId; POST :id/draft; POST :id/missions; POST :id/close. Every command hashes idempotency via shared commandReplayEvidence, validates typed IDs/versions/outcomes, maps 400/403/404/405/409 failures.
- Client confirmedEvidenceCount is never forwarded to Close. Close stays fail-closed until private R2 evidence has been ingested and verified by Core; do not present it as working upload.
- BO dispatcher now wires read-only GET learning/path-diaries?centerId&localDate (paginated) and detail GET learning/path-diaries/:id?centerId. BO uses identical Core D1 Path Diary parent/child records; per-row permission check with session.roster.view on Center/Path/RunningClass. No BO write route or separate BO dataset.
- Source-only combined SQLite/auth/service/TOS/BO Node test 23/23 PASS. Full project TypeScript PASS; targeted transport ESLint PASS. No browser/runtime E2E (Founder PAP-512 waived premerge), source PR, merge, staging, production or remote D1 mutation.
- Inspected private R2 patterns: public MEDIA objects cannot prove private Diary evidence. Next slice MUST define protected MEMBER_MEDIA attachment identity/ownership, upload/confirmed object existence and restricted readback; never infer evidence from a caller key/count or public media.
- FC1 cannot pick PAP-724, PAP-728 or PAP-753 before explicit PR-ready Review handoff. This is an independent, unmerged DEV checkpoint.
## Checkpoint 5 — Protected Diary photo writer, R2 proof and Close gate — 2026-10-20

- **Migration 0129 / schema epoch 74:** additive `learning_path_diary_private_evidence` immutable receipts (Center, Diary, private object key, bucket identity, MIME, size, ETag, R2 version, SHA-256, actor/time). Insert trigger requires parent REGISTERED in same Center; immutable updates/deletes denied; CHECK binds R2 object prefix to Diary ID. No remote D1 migration.
- **Private writer:** `PathDiaryEvidenceService.upload` accepts JSON Base64 image up to 2 MiB, recognizes JPEG/PNG/WEBP magic, never accepts an object URL/path/count from client, uses server-minted evidence ID and `learning/path-diaries/{diaryId}/{uuid}.{ext}` in `MEMBER_MEDIA` only, R2 put-if-absent, HEAD identity/MIME/size/ETag/version/customMetadata/source/Center/Diary/checksum confirmation before atomic D1 evidence+Audit+CommandReceipt commit. Idempotent replay without duplicate R2 write. Orphan object deleted on unsuccessful D1 insert, but **replay checked before cleanup** to protect committed receipts on transient response loss.
- **TOS API:** POST `learning/path-diaries/:id/evidence` with `centerId`, `mimeType`, `base64` and `Idempotency-Key`. Uses authenticated TosPathDiaryAuthority scoped to actual RunningClass/Center/Path, projected/manual roster, principal; returns receipt metadata, never object key/public link. Missing `MEMBER_MEDIA` binding => 503, not a fake success.
- **Close:** `TosPathDiaryAuthority.countConfirmedEvidence` now verifies immutable D1 receipts against present protected R2 HEAD metadata. Client-provided `confirmedEvidenceCount` is still ignored. No verified proof => Close remains 409; verified owned photo can satisfy the photo portion of Close along with complete Mission outcomes and diary fields. Unauthorized, swapped/missing R2 object cannot count.
- **Source-only tests:** combined native SQLite/authority/TOS/BO/private-photo writer **33/33 PASS** including race where parent closes between R2 write and D1 commit, R2 HEAD mismatch, client metadata spoofing, missing binding, role denial, replay and D1 immutability. Full Core TypeScript, targeted ESLint, drift protocol, migration portability PASS. Pure domain Vitest run separately. No deployed authenticated/browser E2E, PR, CI, staging or Production changes.
- **Outstanding before PR-ready:** protected photo metadata listing + permissioned binary read/download on TOS and BO, UI multi-photo upload/diary presentation, full source coverage and review/CI; verify actual R2 binding semantics on a separate release authorization. TOS supports upload command in source but no frontend integration/production availability yet. PAP-728/753 retain external owner fence; FC1 NOT PICKABLE without explicit handoff.
## Checkpoint 6 — Private photo read-only TOS/BO Core transport — 2026-10-20

- Added PathDiaryPrivateEvidenceReader: authenticated scoped Core parent/roster/BO permission, server-side immutable D1 evidence rows, private MEMBER_MEDIA R2 HEAD and GET metadata/etag/version/size verification, SHA-256 of fetched bytes, bounded <=2 MiB photo, base64 per-image response. No object key or public URL is returned.
- TOS routes GET learning/path-diaries/:id/evidence?centerId and GET learning/path-diaries/:id/evidence/:evidenceId?centerId; BO has the same read-only routes. Wrong Center/Diary/evidenceId is 404, permission 403, modified R2 409, private-binding absence 503; BO cannot POST/modify evidence.
- Added negative tests for wrong Center, wrong evidence, modified image bytes and denied users; separate TOS+BO dispatch tests; full native Node tests 37/37 PASS, TypeScript PASS, lint and drift under final readback. Source-only; no deployed runtime or external D1 mutation.
- Core service can now Register, Save Draft, Append Mission, upload/verify private photos and Close, plus TOS/BO protected photo metadata and read. PAP-728 real TOS/BO presentation remains distinct, source owner reserved outside this Core PR; do not claim PAP-728 Done from Core APIs.
- Next: non-destructive merge latest origin/main into source branch (currently PAP-802 HEAD, schema epoch 73 and payroll migration 0128), rerun gates, exact-head GitHub PR + CI and Founder waiver receipt. FC1 still excluded from unreviewed external-owned tickets until explicit Review handoff.
## Checkpoint 7 — Pre-merge cross-PR migration reservation — 2026-10-20

- Known concurrent Payroll PR #1767 (PAP-807) owns `0127_payroll_staff_settlements.sql` and raises schema 73 → 74. Another concurrent Payroll PR #1769 (PAP-803) owns `0129_payroll_extra_time_decisions.sql`. Main already owns `0128_payroll_extra_time_requests.sql` (PAP-802). No production D1 writes.
- To avoid FC1 inheriting known collisions, **final PAP-724 source migration names are `0142_learning_path_diaries_v18b.sql` and `0143_learning_path_diary_private_evidence.sql`**. The branch schema epoch is `76`, reserving monotonic space for both concurrent Payroll PRs; this must be reconciled against actual main at merge time if more migration PRs land.
- All Node fixture paths and handoff references reconciled. Revalidate exact-head CI after this source change before marking Review; never claim CI for previous head applies to the renamed migration candidate.
- PAP-724 remains external DEV until explicit GitHub PR #1770 exact-head CI success and Jira handoff; PAP-728/753 remain separately external-owned.

## Post-handoff mergeability repair after PAP-807 entered main — 2026-10-20

- FC1 PAP-807 Core PR #1767 merged to `main` at `6a6eb9816ce5c14b59b249f9782da2c7c069c9a2`, changing schema epoch to 74 and adding `0127_payroll_staff_settlements.sql`; the prior PAP-724 #1770 CI PASS (52b3b94c) was valid for the earlier main base only and cannot be reused for this new exact head.
- External PAP-724 DEV owner non-destructively merged that main commit into isolated DEV source, retaining PAYROLL staff settlement BO routes and tests, preserving Diary migrations `0130`, `0131`, schema epoch `76` after both increments. Only textual conflict was `.pino/contract-epochs.json` on `schema.epoch`; resolved to 76 and verified no unmerged paths. No FC1 worktree or remote D1 touched.
- Reconciliation checks on merged source: native Node Diary/BO/private R2 tests **37/37 PASS**; Vitest Diary and Payroll regression **36/36 PASS** across six files; full `tsc --noEmit` PASS; `eslint .` PASS; drift PASS; migration portability **131 migrations PASS**; module boundaries PASS; staged diff check PASS. These are local source gates, not substituted for exact-head GitHub PR CI.
- FC1 can resume merge-only admission **only after** new exact-head #1770 required CI PASS and fresh main, PR conflict/epoch and automatic-staging-disabled checks. User explicitly requested DEV to terminal handoff, **not** authorization to merge or deploy directly in this external DEV conversation. PAP-728 and PAP-753 remain distinct external DEV scopes.
