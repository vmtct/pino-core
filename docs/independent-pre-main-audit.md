# Independent PRE-MAIN Audit Standard

Status: Founder-approved delivery governance standard, 2026-08-31.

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
  -> reproduce/disprove any P0/P1 candidate
  -> fix -> new SHA -> fresh Codex audit loop when required
  -> final live drift + exact-head CI check
  -> merge gate
```

Green CI is necessary evidence but answers a different question. CI asks whether automated checks pass. Independent audit asks whether correctness, security, authority, or approved-contract holes remain that current tests did not catch.

## Mandatory same-session behavior

When a GPT implementation session reaches PRE-MAIN for material work, it MUST attempt the independent audit itself before asking the Founder to create another review chat.

The implementation session:

1. runs the canonical PLT-ENTRY/drift gate;
2. verifies the candidate worktree is clean and pushed at an immutable SHA;
3. confirms exact-head CI evidence;
4. invokes `npm run audit:pre-main -- --feature <Feature-Code> --worktree <target-worktree>` from canonical `pino-core` governance;
5. treats the Codex process as the reviewer and itself only as orchestrator/implementer;
6. reproduces or disproves P0/P1 candidates with deterministic evidence;
7. fixes confirmed findings, pushes a new SHA, and launches a **fresh** Codex audit again;
8. rechecks target PR head, target `main`, Core authority `main`, and CI before merge.

The builder must not silently replace an unavailable Codex audit with self-review. If the runner cannot obtain an independent result and no fresh human/agent reviewer is available, the material merge gate remains blocked.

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

Use for migrations/schema, authentication/authorization/permissions, Founder policy, money/payment, destructive workflows, production/release authority, or similarly high-blast-radius state machines.

The runner infers a minimum tier from changed paths. The GPT session may escalate risk but must not downgrade below the inferred tier merely to save tokens.

## Findings are hypotheses until verified

A Codex P0/P1 finding is a candidate finding, not automatic truth.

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
  --worktree /path/to/pino-team-os \
  --json
```

Useful options:

```text
--risk STANDARD|ELEVATED|CRITICAL   escalate the inferred minimum risk
--evidence <file>                   supply reproduction/disproof evidence to the fresh reviewer
--plan                              resolve candidate/risk/authority without launching Codex
--report <file>                     persist the machine-readable audit envelope
--codex-version <version>           pin the audited Codex CLI version
--model <model>                     pin the reviewer model
```

Authoritative merge evidence requires the candidate to be pushed. `--allow-unpushed` and `--offline` are diagnostic/local modes only and cannot produce a merge-authoritative PASS.

## Verdict semantics

`PASS` requires all of the following:

- every required Codex pass returned no unresolved P0/P1;
- candidate equivalence proof remained valid;
- audit authority mirror remained unchanged;
- source worktree remained clean at the same candidate SHA;
- remote candidate branch still equals that SHA;
- target `main` did not move during the audit;
- Core authority `main` did not move during the audit;
- the audit is not running in diagnostic unpushed/offline mode.

`HOLD` means merge must not proceed from this evidence. Findings, drift, mutation/tamper evidence, unavailable independent reviewer, or stale candidate state all produce HOLD.

A PRE-MAIN PASS does not authorize production. Production remains behind the separate pre-production/release audit and explicit Founder release authority.
