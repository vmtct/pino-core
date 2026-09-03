# Independent PRE-MAIN Audit Standard

Status: operational implementation guide subordinate to the canonical Founder delivery-entry contract.

## Purpose

A material implementation must not use the builder's own reasoning context as its PRE-MAIN authority. The builder ends at `DEV_HANDOFF_READY`; the authoritative PRE-MAIN review is orchestrated by GPT under `PLT-MERGE` over an immutable candidate after current-main reconciliation.

The canonical requirement is provider-neutral: a fresh independent reviewer over immutable evidence. The current automated default adapter is Codex CLI. Codex is restricted to the reviewer process itself: it must not implement, fix bugs/findings, reconcile or restack branches, edit evidence, orchestrate merges, or perform release work. Codex is transport, not audit authority; an equivalent fresh ChatGPT, human, or future reviewer adapter is valid when it satisfies the same evidence contract.

Independence means **fresh context + separate reviewer role + immutable candidate proof + no implementation mutation authority**. It does not require a different model vendor. Builder and auditor may both run GPT-5.6 Sol as long as the auditor is a fresh process/context that did not author the slice.

## Canonical flow

```text
IMPLEMENT
  -> local verification
  -> push immutable candidate SHA
  -> exact-head CI
  -> DEV_HANDOFF_READY -> builder stops
  -> GPT Merge Tower refreshes current main + reconciles candidate
  -> exact candidate CI in reconciled context
  -> fresh independent PRE-MAIN audit (`--reviewer AUTO` by default)
  -> AUTO currently tries the Codex adapter first
  -> if the automated adapter is unavailable: exact-context fresh-review handoff
  -> reproduce/disprove any P0/P1 candidate
  -> fix -> new SHA -> fresh independent audit loop when required
  -> final exact PLT-ENTRY + live drift recheck
  -> existing merge gate
```

Green CI is necessary evidence but answers a different question. CI asks whether automated checks pass. Independent audit asks whether correctness, security, authority, or approved-contract holes remain that current tests did not catch.

## Merge Tower ownership

When a GPT implementation session reaches `DEV_HANDOFF_READY`, it MUST stop. It may run non-authoritative development review for defect discovery, but it MUST NOT create or claim authoritative PRE-MAIN evidence.

The GPT Merge Tower session/process:

1. refreshes canonical target `main` and runs the exact PLT-ENTRY/drift gate;
2. reconciles relevant drift before review and binds the resulting immutable candidate SHA;
3. verifies the candidate worktree is clean and pushed and requires exact candidate CI from the canonical workflow identity/path configured by current Core authority, bound to the exact open PR and audited `main` SHA;
4. from a **separate clean canonical `pino-core` checkout at current `origin/main`**, invokes `npm run audit:pre-main -- --feature <Feature-Code> --project <Project-Code> --worktree <target-worktree>`; the runner rejects caller-asserted merge authority, hard-binds online review to live target main, verifies exact-head CI, and treats the target candidate checkout as review data rather than executable governance root;
5. invokes Codex only as the fresh independent reviewer; GPT remains the sole implementation/fix/reconcile/orchestration actor;
6. returns confirmed findings to GPT implementation, which produces a new candidate SHA;
7. launches a fresh audit when candidate/context changes materially;
8. rechecks target PR head, target `main`, Core authority `main`, and CI immediately before `MERGE_READY`/merge.

The builder must never replace an unavailable independent reviewer with self-review. In `AUTO` mode the runner currently tries the Codex adapter first. If that adapter reports quota/usage exhaustion or recognized authentication unavailability, the runner emits `MANUAL_AUDIT_REQUIRED` plus exact-context prompts for every required pass. Those prompts must be given to a fresh ChatGPT conversation or another independent human/agent reviewer; the implementation conversation must not answer them. If no fresh independent reviewer can produce valid evidence, the material merge gate remains blocked.

## Orchestrator trust root

Online exact-context audit evidence is executable governance, so the runner cannot trust the candidate copy of itself. The process that executes `scripts/independent-pre-main-audit.mjs` MUST come from a clean canonical Core checkout whose `origin` is an exact supported `github.com` transport for `vmtct/pino-core` (HTTPS or GitHub SSH only), whose `HEAD` equals the captured Core `authoritySha`, and whose `authoritySha` is current canonical `origin/main`. Local/file remotes, lookalike hosts, or URLs that merely contain `github.com/vmtct/pino-core` are rejected. Those conditions are checked before review and the runner trust root is rechecked after review.

Running the command from the candidate branch is therefore untrusted by construction when that branch differs from canonical Core authority. `--offline` and `--allow-unpushed` remain diagnostic modes and may exercise candidate runner code, but they cannot produce merge-eligible exact-context PASS evidence. The runner never authenticates a PLT-MERGE caller; merge authority remains external to the runner. A change that introduces or modifies the audit runner itself must be bootstrapped by a fresh external independent review for that PR; after merge, the new runner becomes eligible to serve as canonical authority for later candidates.

## Candidate locking

The audit target is an immutable Git commit, not a mutable working branch description.

Before an authoritative PRE-MAIN audit:

- target worktree must be clean;
- local `HEAD` must equal the candidate SHA;
- the remote branch must point at the same candidate SHA;
- canonical target `main` and Core authority `main` are captured at audit start;
- the PR merge-base is recorded;
- exact-head CI provenance is bound to the canonical workflow ID/path, target repository, exact PR number/head, and `main` base ref/SHA; a same-name workflow is never sufficient; a candidate that changes the configured canonical CI workflow must use an external bootstrap path rather than self-proving CI;
- PR retargeting or any candidate/main movement during the audit makes the evidence stale and the audit returns HOLD.

The canonical runner uses a disposable synthetic candidate workspace for portability. It checks out the exact candidate contents, moves synthetic `HEAD` to the recorded merge-base, marks added candidate files intent-to-add, and proves the resulting uncommitted diff is equivalent to the immutable candidate before and after automated reviewer runs. Synthetic `HEAD` is therefore an implementation detail of the review engine, not the candidate identity.

The automated reviewer itself does **not** run with that candidate tree as its process working directory. It starts in a separate clean neutral Git workspace whose `AGENTS.md` is copied from the exact canonical Core authority SHA. The synthetic candidate and authority mirror are mounted read-only as review data. Builder-supplied reproduction/disproof files, when present, are mounted in a third `untrusted-evidence` boundary and are never copied into the canonical authority mirror. Candidate-controlled `AGENTS.md`, builder evidence, or other instruction-shaped files are evidence to inspect, never reviewer instructions. The runner separately hashes candidate/authority/evidence inputs and verifies the pinned reviewer instruction file and neutral workspace stay unchanged through the pass.

Governance-specific passes use plain schema-bound `codex exec` from the neutral reviewer workspace rather than the native `review` subcommand. In Codex CLI 0.152.1, the native review transport can still emit review prose even when `--output-schema` is supplied, which is incompatible with the canonical typed-result parser. The reviewer is therefore instructed to inspect the mounted synthetic exact-diff tree with explicit paths, while `codex exec --output-schema` owns only the final response shape. The synthetic workspace equivalence proof, not a Codex scope flag, is the authoritative scope lock.

When a platform supports direct exact-head read-only inspection reliably, an equivalent detached exact-head reviewer is also valid. Exact-diff proof is the required invariant.

## Auditor authority and isolation

Each pass requires a fresh reviewer context/process. For the current Codex automated adapter, each pass launches a fresh Codex CLI process. The reviewer:

- receives no builder chain-of-thought or prior self-review verdict as proof;
- runs with `read-only` sandbox and `approval=never`;
- is instructed not to edit source;
- reviews local Git/spec evidence rather than MCP, web, or remote service state;
- receives canonical feature authority mirrored from Core;
- must emit a machine-readable `PASS` or `HOLD` result;
- cannot merge, push, deploy, mutate D1/R2, or change production traffic.

Provider-specific user configuration and machine exec-policy may still exist on the reviewer host. Their existence does not grant audit authority; the reviewer working directory and instructions remain pinned to canonical Core authority, and candidate-controlled configuration is never the process root. The adapter must not disable host exec-policy in a way that prevents ordinary read-only source inspection. MCP/network data is not accepted as canonical audit evidence by this standard.

The orchestrator verifies after every pass that candidate contents, authority evidence, source worktree HEAD, and source worktree cleanliness were not mutated.

## Reviewer adapter boundary

The independent PRE-MAIN protocol is canonical; reviewer providers are adapters. The current automated default adapter is Codex. Codex is reserved for this independent PRE-MAIN reviewer role and coding agents MUST NOT use it to implement, fix, refactor, reproduce findings, prepare releases, or perform production work. Builder-side reproduction uses the active GPT session and ordinary local tooling. `npm run verify:reviewer-adapters` enforces registered adapter boundaries; the current Codex-specific verifier rejects direct Codex execution outside the canonical PRE-MAIN runner.

When the automated adapter is unavailable and the runner triggers fresh-review fallback, the implementation session MUST surface the generated prompt verbatim to the Founder so it can be opened in a fresh ChatGPT conversation or handed to another independent reviewer. When an exact open GitHub PR is available, the prompt instructs the reviewer to post the complete standardized result as a top-level PR Conversation comment. Authoritative PR-comment ingestion additionally requires an explicit `--manual-reviewer <GitHub-login>` binding: the bound reviewer must differ from the PR author and every candidate commit author, every candidate author entry must resolve to a GitHub login, and the comment author must have `OWNER`, `MEMBER`, or `COLLABORATOR` association on the repository. Any unresolved or malformed candidate-author identity fails the PR-comment manual path closed rather than being guessed from names or email addresses. The implementation conversation must not answer the prompt itself and must not ask the Founder to copy/paste a result that can be discovered from the PR.

## Token-efficient risk tiers

The default is the smallest independent review that matches the risk.

### STANDARD

One fresh **contract pass**. Use for ordinary bounded application/UI/refactor work with no detected load-bearing persistence/security boundary.

### ELEVATED

Two fresh passes:

1. contract pass;
2. adversarial pass.

Use for media/storage/API/transport, persistence, lifecycle, transaction, idempotency, concurrency, or similar load-bearing boundaries.

### CRITICAL

Three fresh passes:

1. contract pass;
2. adversarial pass;
3. unguided senior-review pass.

Use for migrations/schema, authentication/authorization/permissions, Founder policy, money/payment, destructive workflows, deployment/production/release authority, or similarly high-blast-radius state machines. Deployment workflow paths are CRITICAL even when the filename is only `deploy.yml`.

The runner infers a minimum tier from changed paths. The GPT session may escalate risk but must not downgrade below the inferred tier merely to save tokens.

## Fresh-review fallback when the automated adapter is unavailable

Automated reviewer unavailability is a transport limitation, not permission to weaken the PRE-MAIN gate. With the current Codex adapter, the runner distinguishes recognized quota exhaustion/authentication unavailability from generic execution errors. A generic adapter execution failure remains an error; only explicitly recognized adapter-unavailable states trigger the fresh-review handoff path.

The runner writes one prompt per required risk-tier pass into the audit evidence directory and returns exit code **3** with verdict `HOLD`. Current Codex adapter reasons include `CODEX_QUOTA_EXHAUSTED` and `CODEX_AUTH_UNAVAILABLE`; explicit fresh-review mode uses `MANUAL_AUDIT_REQUESTED`. Provider-specific reason codes describe transport state only and never define audit authority. All required passes must be independently reviewed for the final authoritative envelope.

For each prompt:

1. open a **fresh ChatGPT conversation** or give the prompt to another independent human/agent reviewer;
2. do not paste builder reasoning, prior self-review conclusions, or an expected verdict;
3. let the reviewer inspect the immutable candidate Git commit and exact Core authority Git commit read-only using the repository paths and SHAs embedded in the prompt;
4. require the response to end with the exact `MANUAL_AUDIT_CONTEXT_JSON` and `AUDIT_RESULT_JSON` lines requested by the prompt;
5. when the prompt contains GitHub transport metadata, have the fresh reviewer post the **complete review** as a top-level PR Conversation comment beginning with `PINO_PRE_MAIN_AUDIT_V1`; do not commit an audit-result file to the candidate branch;
6. before PR-comment ingestion, bind the intended external reviewer with `--manual-reviewer <GitHub-login>`; the login must differ from the PR author and every candidate commit author, every candidate-author entry must resolve to a GitHub login, and only comments from that exact bound account with trusted repository association are eligible; unresolved author identity blocks authoritative PR-comment ingestion;
7. when the implementation session resumes, it MUST discover that evidence itself with `--from-pr-comments` (one-shot) or bounded `--poll-pr-comments <seconds>` before asking the Founder to copy/paste anything;
8. the runner accepts only comments whose embedded repo/feature/candidate/main/merge-base/authority/risk/pass/patch-id/PLT-ENTRY fingerprint exactly match the current audit context; stale or malformed comments are ignored. When an exact-context `HOLD` is accepted, the runner immediately persists a failure commit status whose context is derived from the full immutable audit context. Every later authoritative audit and PR-comment ingestion scans the candidate commit status history, so editing, deleting, or replacing mutable evidence, rerunning Codex, or changing target-main/context fields cannot erase that accepted HOLD on the same candidate SHA;
9. if GitHub comment transport is unavailable, `--manual-result PASS_KIND=/path/to/result.txt` may preserve external review evidence for diagnosis, but file-only transport is unauthenticated and therefore cannot produce a merge-authoritative PASS.

Example for a CRITICAL audit:

```bash
npm run audit:pre-main -- \
  --feature PLT-ENTRY \
  --project PRJ-PLT \
  --worktree /path/to/candidate \
  --manual-result CONTRACT=/path/to/contract.txt \
  --manual-result ADVERSARIAL=/path/to/adversarial.txt \
  --manual-result UNGUIDED=/path/to/unguided.txt
```

GitHub PR comments are transport/evidence containers, not merge authority and not a substitute for PLT-ENTRY, CI, or live Git proof. Fresh-review results are accepted only when their embedded repository, feature code/id, candidate SHA, target-main SHA, merge-base, Core-authority SHA, risk tier, pass kind, and candidate patch-id and exact PLT-ENTRY fingerprint exactly match the current audit context, **and** when the GitHub author matches the explicitly bound reviewer identity with trusted repository association and that reviewer is neither the PR author nor any candidate commit author. A result from an older SHA, different pass, unbound author, PR/candidate author, or untrusted association fails closed. `HOLD` is candidate-monotonic: the first accepted authoritative HOLD, whether from the automated reviewer or trusted PR-comment reviewer, is anchored as an append-only failure commit status on the candidate commit. The status context still hashes the full audit context for provenance, but every later audit of that same candidate SHA treats any historical HOLD anchor for the pass as blocking even if mutable evidence is edited/deleted or target-main, authority, merge-base, or PLT-ENTRY fingerprint changes. A new candidate SHA is the required remediation boundary. After ingesting external results, the runner still performs the same candidate-equivalence, tamper, remote-head, target-main, and Core-authority drift checks as the automated-adapter path.

Use `--reviewer manual` to generate the fresh-review handoff prompts proactively without attempting an automated adapter. `--manual` remains a compatibility alias. Prompt-generation mode itself can never produce PASS; it returns `MANUAL_AUDIT_REQUIRED` until independent results are supplied back through PR comments or `--manual-result`.

## Findings are hypotheses until verified

An independent P0/P1 audit finding is a candidate finding, not automatic truth.

Before using a finding as a confirmed blocker or dismissing it, the implementation session must obtain deterministic evidence where feasible. Valid confirmation/disproof includes:

- a minimal regression test;
- a scratch SQLite/D1 reproduction;
- a request/response simulation;
- a concurrency/state transition reproduction;
- an exact static source + canonical-contract proof when runtime reproduction is unnecessary.

Builder intuition or PR-description claims are not disproof.

If a finding is confirmed, fix it and produce a new candidate SHA. The old audit is stale. If a finding is disproved, record the evidence and run a fresh audit with that evidence available; the final authoritative pass must have no unresolved P0/P1.

## Runner

From canonical `pino-core` governance:

```bash
npm run audit:pre-main -- \
  --feature PSP-PIANO \
  --project PRJ-PSP \
  --worktree /path/to/pino-team-os \
  --json
```

Useful options:

```text
--project <Project-Code>             bind audit to a fresh exact-worktree PLT-ENTRY decision
--risk STANDARD|ELEVATED|CRITICAL   escalate the inferred minimum risk
--evidence <file>                   supply reproduction/disproof data through the separate untrusted-evidence boundary; never canonical authority
--plan                              resolve candidate/risk/authority without launching a reviewer
--report <file>                     persist the machine-readable audit envelope
--reviewer auto|codex|manual        select reviewer transport; AUTO is provider-neutral policy and currently tries Codex first
--codex-version <version>           pin the current Codex adapter CLI version
--model <model>                     pin the current automated reviewer model
--manual                            compatibility alias for `--reviewer manual`
--manual-reviewer <GitHub-login>     bind the exact trusted non-PR-author account allowed to supply PR-comment audit evidence
--manual-result PASS_KIND=<file>    ingest exact-context manual evidence for diagnosis; file-only transport remains non-authoritative
--from-pr-comments                   ingest exact-context manual audit comments from the current PR once; requires --manual-reviewer
--poll-pr-comments <seconds>        bounded polling for exact-context manual audit comments on the current PR
```

Authoritative PRE-MAIN evidence requires the candidate to be pushed and the exact PLT-ENTRY gate to be clear. `--allow-unpushed` and `--offline` are diagnostic/local modes only and cannot produce a merge-authoritative PASS.

## Verdict semantics

`PASS` requires all of the following:

- every selected reviewer result is parseable as an exact-context independent result; for the current Codex adapter, native review output may also be accepted when it has an unambiguous clean/finding signal, while source-code examples inside the transcript are never accepted as verdict markers; PR-comment manual evidence must additionally come from the explicitly bound trusted GitHub reviewer who is neither the PR author nor any candidate commit author; file-only manual evidence is non-authoritative;

- every configured canonical authority path exists at the exact authority SHA;
- a fresh exact-worktree PLT-ENTRY result is bound to the candidate and has no unresolved CONTRACT/DESTRUCTIVE/care blocker;
- every required independent reviewer pass returned no unresolved P0/P1;
- candidate equivalence proof remained valid;
- audit authority mirror remained unchanged;
- source worktree remained clean at the same candidate SHA;
- remote candidate branch still equals that SHA;
- the exact PR still targets `main` at the audited main SHA and canonical exact-head CI provenance remains green;
- target `main` did not move during the audit;
- Core authority `main` did not move during the audit;
- the audit is not running in diagnostic unpushed/offline mode.

`HOLD` means merge must not proceed from this evidence. Findings, drift, mutation/tamper evidence, unavailable independent reviewer, quota-triggered manual handoff awaiting results, or stale candidate state all produce HOLD.

A PRE-MAIN PASS is audit evidence only. It does not create a queue position or merge authority. Before merge, the normal delivery boundary must still recheck the live PR/head/main state and required exact-head CI; any new material movement requires current PLT-ENTRY reconciliation.

A PRE-MAIN PASS does not authorize production. Production remains behind the separate pre-production/release audit and explicit Founder release authority.
