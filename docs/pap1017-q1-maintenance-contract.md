# PAP-1017 — Q1 maintenance window contract

Founder Q1 receipt 60446 approves engineering/design only. Founder A/B1 retain all legitimate accounts using independently verified existing identity proof; no new pre-cutover verification journey. No actual production maintenance, credential handling, D1 mutation, or release is authorized by this source.

## Operational sequence (future authorized operator)

1. Establish current exact all-runtime candidate manifest and independently reviewed eligible login/authorization graph. Rehearse supported authentication, negative ACL, schema, and recovery on isolated equivalent data before freeze. Do not treat fixtures or a historical phone/contact census as real continuity. Use PIN/Person-principal and other actually supported methods, not inferred OTP eligibility.
2. Enumerate all actual writers from both current source and provider/runtime bindings: RPC, fetch, scheduled, queues, direct D1, DDL/migrations, media, and external consumers (including the Core boundary for TOPPI; TOPPI itself stays unchanged). Explicitly attest absent categories. A source census is not exhaustive provider proof.
3. After separately valid operational authorization: announce bounded maintenance; prevent new business writes, drain in-flight operations, fence direct D1 and DDL privileges and media writes; verify independently that both databases and all relevant buckets are protected and accepted writes are zero. Prepare registry and candidate data before this freeze; no candidate registry write during the write-free interval.
4. Verify exact frozen old version/deployment/DB and candidate version/DB at zero traffic, with fresh proof and unchanged source. The Q1 classifier returns REVIEW_PROMOTION_ONLY at most; existing protected release authorization and operator CAS still required.
5. After separately authorized promotion, keep fence continuously active; independently verify 100% candidate traffic, exact deployment/DB/media/binding/perimeter and read-only smoke. Auth/session mutations cannot be exercised against the all-DML frozen candidate; isolated pre-freeze proof plus read-only post-promotion checks are distinct. Do not silently allow any exception.
6. REVIEW_REOPEN_ONLY is not reopen authority. Separately authorized reopening requires re-read of exact evidence and explicit acknowledgement of the rollback boundary. Then run normal authenticated post-reopen smoke and forward repair if needed. Unknown or positive writes, stale evidence, drift, expired window, or ownership loss => HOLD, not auto-open or blind cross-D1 rollback.

The pure checker compares separately trusted artifact hashes and observations; it does not independently establish their authenticity, prove a runtime guard or control a provider. Evidence readback must be no older than 60 seconds at decision time (engineering proposal, not a maintenance duration). Re-read at actual action. The old and candidate DB, legacy media, staff documents and distinct member media are individually bound.

## Local feasibility and limitations

Disposable SQLite experiment (PAP-1017 receipt 60456): exact existing synthetic graph plus MIG0213, 371 ordinary tables, 1,113 DML-denying triggers, all 371 INSERTs and UPDATE/DELETE on 26 populated tables denied on a second connection. Exact schema restored, unchanged counts, FK0, integrity ok; original unchanged. A DDL-capable writer can remove a trigger. This is not Cloudflare D1 transactional-limit evidence or live all-writer proof, and is not a prescription to apply triggers to production. Provider-supported enforcement and privileged writer isolation remain required. The current canonical release request, workflow and watchdog retain legacy behavior until safe integration is implemented and reviewed.

## Pending integration

PR2299 recovery classifier is independently in CI. Register this suite with the existing release-fence suite only after exact current-main reconciliation. Future implementation must use the canonical protected release boundary; no alternate production workflow, fixture trust, or bypass. No operational authority is produced by this module.

### Receipt ordering hardening

The current Core source has a scheduled entrypoint, so SCHEDULED cannot be declared absent by the Q1 contract. Each writer and verified-absence receipt must match the source, window and fresh aggregate observation; writer fence/drain times precede aggregate drain. Exact old and candidate version-to-DB readback is mandatory even at zero candidate traffic. Evidence must bind the candidate version and fall within the planned preflight evidence horizon. Post-promotion evidence must follow the actual attested promotion instant, not merely drain completion. These are consistency guards, not independently authenticated receipts.

### Cross-runtime scoped side effects

Core D1 and R2 zero-write evidence is insufficient on its own. The actual runtime manifest must cover the separately deployed Access Evaluator, Team, Web and the selected Piner topology. The read-only 12:20 source audit identified evaluator keyset KV initialization and Access policy reconciliation, Team outbound recovery email, and the Piner/TOPPI service boundary. Each applicable scoped effect requires an independently attested, fresh, source-bound drained receipt with zero accepted effects and the exact manifest digest. TOPPI itself is outside deployment scope: prove the PINO-facing boundary, not interruption of unrelated TOPPI operations. This classifier neither accesses those services nor authenticates a caller-supplied proof. Actual topology, all-writer coverage, read-only smoke safety and provider evidence remain blockers.

### Composed recovery review

The offline review function composes the frozen Q1 and Recovery checks. A fresh-mode armed marker must bind exact run, attempt, authorization hash, source, runtime and inventory manifest, old/candidate DB and version identities, window and pre-promotion receipt, with arming between drain and promotion. The observed deployment must have exact run-owned marker and old-deployment ancestry even when an exact candidate ID is present. Post-promotion fence proof must match the observed window, runtime manifest, timestamp and expected digest. Missing or mismatched facts hold, and a successful review never authorizes rollback, release or reopening. This intentionally only considers an observed frozen candidate; pre-promotion and unknown states remain held for separate review. No provider proof authentication or actual workflow integration is supplied.

### Fresh-mode request shape review

The isolated schema-2 review object uses the distinct non-executable confirmation REVIEW_FRESH_D1_Q1_ONLY, explicit mode and Q1 policy, exact current main, separate old/candidate DB identities, bootstrap reference and all manifest/readiness digests. Unknown fields and legacy migration-bundle fields are rejected. The existing legacy release-request verifier rejects this confirmation; no legacy issue body is produced, no protected workflow is enabled, and the shape checker authenticates neither a Founder decision nor evidence. Actual fresh-mode request authorization and integration remain pending.
