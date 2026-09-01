# Independent PRE-MAIN Audit Standard

Status: operational implementation guide subordinate to the canonical Founder delivery-entry contract.

## Purpose

A material implementation must not use the builder's own reasoning context as its only PRE-MAIN review. The implementation session may orchestrate the review, but the reviewer must be a fresh independent agent/process over an immutable candidate.

The default PINO mechanism is a fresh Codex CLI reviewer launched from the shell by the active GPT implementation session. The Founder does not need to open another ChatGPT conversation merely to obtain independence.

Independence means **fresh context + separate reviewer role + immutable candidate proof + no implementation mutation authority**. It does not require a different model vendor. Builder and auditor may both run GPT-5.6 Sol as long as the auditor is a fresh process/context that did not author the slice.

## Canonical flow

```text
IMPLEMENT
  -> local verification
  -> push immutable candidate SHA
  -> exact-head CI
  -> fresh Codex PRE-MAIN audit
  -> if Codex quota/auth transport is unavailable: manual independent-audit handoff
  -> reproduce/disprove any P0/P1 candidate
  -> fix -> new SHA -> fresh Codex audit loop when required
  -> final exact PLT-ENTRY + live drift recheck
  -> existing merge gate
```

Green CI is necessary evidence but answers a different question. CI asks whether automated checks pass. Independent audit asks whether correctness, security, authority, or approved-contract holes remain that current tests did not catch.

## Mandatory same-session behavior

When a GPT implementation session reaches PRE-MAIN for material work, it MUST attempt the independent audit itself before asking the Founder to create another review chat.

The implementation session:

1. runs the canonical PLT-ENTRY/drift gate;
2. verifies the candidate worktree is clean and pushed at an immutable SHA;
3. confirms exact-head CI evidence;
4. invokes `npm run audit:pre-main -- --feature <Feature-Code> --project <Project-Code> --worktree <target-worktree>` from canonical `pino-core` governance;
5. treats the Codex process as the reviewer and itself only as orchestrator/implementer;
6. reproduces or disproves P0/P1 candidates with deterministic evidence;
7. fixes confirmed findings, pushes a new SHA, and launches a **fresh** independent audit again;
8. rechecks target PR head, target `main`, Core authority `main`, and CI before merge.

The builder must not silently replace an unavailable Codex audit with self-review. If Codex reports quota/usage exhaustion or recognized authentication unavailability, the runner emits `MANUAL_AUDIT_REQUIRED` plus exact-context prompts for every required pass. Those prompts must be given to a fresh ChatGPT conversation or another independent human/agent reviewer; the implementation conversation must not answer them. If neither Codex nor a fresh manual reviewer can produce valid evidence, the material merge gate remains blocked.

## Candidate locking

The audit target is an immutable Git commit, not a mutable working branch description.

Before an authoritative PRE-MAIN audit:

- target worktree must be clean;
- local `HEAD` must equal the candidate SHA;
- the remote branch must point at the same candidate SHA;
- canonical target `main` and Core authority `main` are captured at audit start;
- the PR merge-base is recorded;
- any movement during the audit makes the evidence stale and the audit returns HOLD.

The canonical runner uses a disposable synthetic review workspace for portability. It checks out the exact candidate contents, moves synthetic `HEAD` to the recorded merge-base, marks added candidate files intent-to-add, and proves the resulting uncommitted diff is equivalent to the immutable candidate before and after Codex runs. Synthetic `HEAD` is therefore an implementation detail of the review engine, not the candidate identity.

Because Codex CLI scoped review flags (`--uncommitted`, `--base`, `--commit`) are mutually exclusive with custom review instructions in the pinned CLI family, governance-specific passes use a bare custom `codex review` against this synthetic exact-diff workspace. The workspace equivalence proof, not a Codex scope flag, is the authoritative scope lock.

When a platform supports direct exact-head read-only inspection reliably, an equivalent detached exact-head reviewer is also valid. Exact-diff proof is the required invariant.

## Auditor authority and isolation

Each pass launches a fresh Codex CLI process. The reviewer:

- receives no builder chain-of-thought or prior self-review verdict as proof;
- runs with `read-only` sandbox and `approval=never`;
- is instructed not to edit source;
- reviews local Git/spec evidence rather than MCP, web, or remote service state;
- receives canonical feature authority mirrored from Core;
- must emit a machine-readable `PASS` or `HOLD` result;
- cannot merge, push, deploy, mutate D1/R2, or change production traffic.

User-level Codex configuration may still exist on the machine. Its existence does not grant audit authority. MCP/network data is not accepted as canonical audit evidence by this standard.

The orchestrator verifies after every pass that candidate contents, authority evidence, source worktree HEAD, and source worktree cleanliness were not mutated.

## Codex usage boundary

Codex is reserved for this independent PRE-MAIN reviewer role. Coding agents MUST NOT use Codex to implement, fix, refactor, reproduce findings, prepare releases, or perform production work. Builder-side reproduction uses the active GPT session and ordinary local tooling. Repository verification rejects direct Codex execution outside the canonical PRE-MAIN runner.

When quota exhaustion or recognized Codex authentication unavailability triggers manual fallback, the implementation session MUST surface the generated prompt verbatim to the Founder so it can be opened in a fresh ChatGPT conversation or handed to another independent reviewer. When an exact open GitHub PR is available, the prompt instructs the reviewer to post the complete standardized result as a top-level PR Conversation comment. The implementation conversation must not answer the prompt itself and must not ask the Founder to copy/paste a result that can be discovered from the PR.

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

## Manual fallback when Codex quota/auth transport is unavailable

Codex quota exhaustion or recognized authentication unavailability is a transport limitation, not permission to weaken the PRE-MAIN gate. The canonical runner distinguishes those conditions from generic execution errors. A generic Codex execution failure remains an error; only recognized quota/auth unavailability triggers the manual handoff path.

The runner writes one prompt per required risk-tier pass into the audit evidence directory and returns exit code **3** with verdict `HOLD` and reason `CODEX_QUOTA_EXHAUSTED` or `CODEX_AUTH_UNAVAILABLE` (or `MANUAL_AUDIT_REQUESTED` when `--manual` is used explicitly). All required passes must be independently reviewed for the final authoritative envelope.

For each prompt:

1. open a **fresh ChatGPT conversation** or give the prompt to another independent human/agent reviewer;
2. do not paste builder reasoning, prior self-review conclusions, or an expected verdict;
3. let the reviewer inspect the immutable candidate Git commit and exact Core authority Git commit read-only using the repository paths and SHAs embedded in the prompt;
4. require the response to end with the exact `MANUAL_AUDIT_CONTEXT_JSON` and `AUDIT_RESULT_JSON` lines requested by the prompt;
5. when the prompt contains GitHub transport metadata, have the fresh reviewer post the **complete review** as a top-level PR Conversation comment beginning with `PINO_PRE_MAIN_AUDIT_V1`; do not commit an audit-result file to the candidate branch;
6. when the implementation session resumes, it MUST discover that evidence itself with `--from-pr-comments` (one-shot) or bounded `--poll-pr-comments <seconds>` before asking the Founder to copy/paste anything;
7. the runner accepts only comments whose embedded repo/feature/candidate/main/merge-base/authority/risk/pass/patch-id/PLT-ENTRY fingerprint exactly match the current audit context; stale or malformed comments are ignored;
8. if GitHub comment transport is unavailable, the existing `--manual-result PASS_KIND=/path/to/result.txt` path remains the fail-closed fallback.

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

GitHub PR comments are transport/evidence containers, not merge authority and not a substitute for PLT-ENTRY, CI, or live Git proof. Manual results are accepted only when their embedded repository, feature code/id, candidate SHA, target-main SHA, merge-base, Core-authority SHA, risk tier, pass kind, and candidate patch-id and exact PLT-ENTRY fingerprint exactly match the current audit context. A result from an older SHA or different pass fails closed. After ingesting manual results, the runner still performs the same candidate-equivalence, tamper, remote-head, target-main, and Core-authority drift checks as the Codex path.

Use `--manual` to generate the manual handoff prompts proactively without attempting Codex. This mode itself can never produce PASS; it returns `MANUAL_AUDIT_REQUIRED` until independent results are supplied back through `--manual-result`.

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
--evidence <file>                   supply reproduction/disproof evidence to the fresh reviewer
--plan                              resolve candidate/risk/authority without launching Codex
--report <file>                     persist the machine-readable audit envelope
--codex-version <version>           pin the audited Codex CLI version
--model <model>                     pin the reviewer model
--manual                            generate manual independent-audit prompts without launching Codex
--manual-result PASS_KIND=<file>    ingest one exact-context result from a fresh manual reviewer
--from-pr-comments                   ingest exact-context manual audit comments from the current PR once
--poll-pr-comments <seconds>        bounded polling for exact-context manual audit comments on the current PR
```

Authoritative PRE-MAIN evidence requires the candidate to be pushed and the exact PLT-ENTRY gate to be clear. `--allow-unpushed` and `--offline` are diagnostic/local modes only and cannot produce a merge-authoritative PASS.

## Verdict semantics

`PASS` requires all of the following:

- the final Codex reviewer output is parseable as either the explicit machine result or native review output with an unambiguous clean/finding signal; source-code examples inside the transcript are never accepted as verdict markers;

- every configured canonical authority path exists at the exact authority SHA;
- a fresh exact-worktree PLT-ENTRY result is bound to the candidate and has no unresolved CONTRACT/DESTRUCTIVE/care blocker;
- every required Codex pass returned no unresolved P0/P1;
- candidate equivalence proof remained valid;
- audit authority mirror remained unchanged;
- source worktree remained clean at the same candidate SHA;
- remote candidate branch still equals that SHA;
- target `main` did not move during the audit;
- Core authority `main` did not move during the audit;
- the audit is not running in diagnostic unpushed/offline mode.

`HOLD` means merge must not proceed from this evidence. Findings, drift, mutation/tamper evidence, unavailable independent reviewer, quota-triggered manual handoff awaiting results, or stale candidate state all produce HOLD.

A PRE-MAIN PASS is audit evidence only. It does not create a queue position or merge authority. Before merge, the normal delivery boundary must still recheck the live PR/head/main state and required exact-head CI; any new material movement requires current PLT-ENTRY reconciliation.

A PRE-MAIN PASS does not authorize production. Production remains behind the separate pre-production/release audit and explicit Founder release authority.
