---
title: Delivery Entry Governance
document_type: FEATURE_SPEC
feature_code: PLT-ENTRY
feature_id: delivery-entry-governance
feature_kind: GOVERNANCE
domain: PLATFORM
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved 2026-08-31 persistent delivery-entry standard
surfaces: pino-core, pino-team-os, pino-web
---

# Delivery Entry Governance

## Intent

Make repository state, not chat history, the durable memory for PINO feature delivery.

A new coding session must be able to receive a terse instruction such as `continue`, `triển tiếp`, or `finish it`, resolve the governed feature, reconcile stale assumptions against current Git state, and resume from the first unproven gate.

The Founder is never required to remember or provide branch names, migration numbers, PR numbers, or canonical feature IDs.

## Canonical identifiers

`featureId` remains the stable machine identity. `featureCode` is the short operator vocabulary and `domain` groups ownership. Migration numbers, permissions, routes, PRs, and release phases remain separate identifiers.

## Required entry behavior

For material repository work, including continuation intent, an agent must:

1. inspect the current repo, branch/worktree, dirty state, and remote `main`;
2. resolve `featureCode` + `featureId` from explicit input, branch naming, or a persisted delivery checkpoint;
3. read the canonical registry, spec, handoff, dependencies, and relevant ADRs;
4. treat persisted delivery checkpoints as evidence pointers, never authority;
5. compare checkpoint Git assumptions with current remote state;
6. classify drift as `NONE`, `SAFE`, `CONTRACT`, or `DESTRUCTIVE`, reconciling only when the classification requires it;
7. determine the allowed work mode from canonical readiness;
8. resume at the first gate that is not independently proven.

If resolution is ambiguous, the tool must fail closed and show candidates rather than invent ownership.

## Continuation intent

The phrases `continue`, `continue build`, `finish`, `proceed`, `go ahead`, `tiếp tục`, `triển`, `triển tiếp`, `ok triển`, and equivalent terse continuation instructions trigger entry reconciliation automatically.

Conversation history may help discovery but is non-authoritative. A previously reported PASS is stale when its source SHA, artifact, migration pre-state, or relevant dependency changed.

## Agent Control Plane

PLT-ENTRY also provides a machine-readable planning layer for ephemeral workers. The planner composes the Feature Registry, dependency declarations, delivery checkpoints, Project identities, and PLT-CARE records into an advisory work graph.

`npm run pino:control -- status --json` emits the graph. `npm run pino:next -- --project <Project-Code> --json` ranks bounded candidate work for a Project. Planner ranking is convenience only and never implementation, merge, staging, data-mutation, or production authority.

Every planner row carries `requiresEntryGate: true`. Selecting a row never authorizes acting on it directly. Before acting on a selected worktree, `npm run pino:control -- feature --feature <Feature-Code> --project <Project-Code> --worktree <path> --json` delegates to the canonical exact-worktree PLT-ENTRY gate. The delegated report remains authoritative; the control plane only normalizes it into an operator-facing decision.

Recorded care heartbeat age is not sufficient to grant takeover because open-PR or branch activity may extend freshness. Potentially stale recorded care therefore becomes a live-care recheck requirement rather than autonomous reclaim authority.

Dependency requirement vocabulary used by the registry is interpreted centrally by version-controlled control-plane policy. Unknown requirement vocabulary fails closed. The planner has no independent lifecycle database and must remain disposable/reconstructible from existing canonical state.

Detailed operator semantics live in `docs/agent-control-plane.md`.

## Drift Protocol v1

Remote-main movement is classified before material continuation:

- `NONE` — no incoming canonical-main movement; continue.
- `SAFE` — movement is outside the feature, dependency, shared, and contract boundaries; continue without forcing a branch sync.
- `CONTRACT` — a relevant domain, shared path, contract bundle, dependency snapshot, or contract epoch moved; the coding agent must reconcile in the same work session and rerun the entry gate before material edits.
- `DESTRUCTIVE` — protected histories collide, the merge base cannot be trusted, or the remote canonical state cannot be resolved; require human review before mutation.

`SAFE` drift is controlled divergence, not a failure. Main being ahead by itself is never sufficient to force reconciliation. Explicit non-PLATFORM path ownership overrides broad shared-directory prefixes, and a PLATFORM dependency label must not make unrelated domain contracts globally relevant.

Machine-readable ownership and epoch authority live under `.pino/`. Contract epochs must increase when their watched contract paths change; CI enforces this on pull requests. A delivery checkpoint may snapshot epochs so a resumed session can detect semantic movement without scanning unrelated commits first.

The entry tool remains read-only. “Automatic reconcile” means the agent owns the reconcile workflow for `CONTRACT` drift without asking the Founder merely because `main` moved; it does not mean silently reset, stash, merge, rebase, or deploy. Only `DESTRUCTIVE` or genuinely ambiguous state requires Founder/human intervention.

## Delivery checkpoint

A feature may persist a checkpoint under `docs/features/delivery/`. Checkpoints record the last known delivery stage, repository evidence, environment gate statuses, and next expected gate.

Missing checkpoint data is `UNKNOWN`, not PASS. Checkpoints must never authorize production deployment by themselves.

## Independent PRE-MAIN orchestration

After material implementation is verified, pushed to an immutable candidate SHA, and exact-head CI is green, the active GPT implementation session must attempt the independent PRE-MAIN audit itself instead of asking the Founder to create a second review conversation merely for isolation.

The builder may orchestrate but may not serve as the reviewer. `npm run audit:pre-main -- --feature <Feature-Code> --worktree <path>` launches fresh Codex reviewer process(es) over an exact-diff disposable workspace, mirrors canonical Core authority, denies mutation authority, and fails closed when the candidate, target main, Core authority main, or audit evidence moves.

Risk is token-efficient by default: `STANDARD` uses one contract pass, `ELEVATED` adds an adversarial pass, and `CRITICAL` adds a third unguided pass. The runner infers a minimum tier from changed paths; the builder may escalate but cannot downgrade below that minimum.

Codex findings are candidate findings until independently reproduced or disproved with deterministic evidence. Confirmed findings require a new candidate SHA and therefore a fresh audit. Disproved findings must carry evidence into a fresh audit. The final authoritative audit has no unresolved P0/P1.

Codex is reserved exclusively for this independent PRE-MAIN reviewer role; builder/fixer/reproduction/Control-Tower/release use is forbidden and CI verifies the invocation allowlist. If Codex quota is exhausted, the runner emits exact-context manual prompts for a fresh external reviewer and remains HOLD until those results are ingested.

The dev-session terminal state is `MERGE_READY`, not audit PASS. After audit PASS, the session revalidates the live open/mergeable PR, exact candidate head, target main, Core authority main, and exact-head CI, persists a PLT-CARE handoff, then exits material scheduling. Control Tower reads and revalidates those handoffs as a merge queue without acquiring merge or production authority.

Detailed execution semantics live in `docs/independent-pre-main-audit.md`.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core feature governance owns `featureId`, `featureCode`, and `domain`. Application repositories consume this authority and do not create conflicting local feature identities. The control-plane planner and independent-audit runner only derive views from these identities.

### F2. Access Control, Actor Context, and Trust Zone

This feature is developer/governance tooling and grants no runtime permission. It must not treat a feature code, checkpoint, planner score, queue position, Codex verdict, or audit workspace as authorization to access protected environments.

### F3. Lifecycle and Time

Delivery, planning, and audit status are point-in-time evidence. Remote-main movement, dependency movement, care activity, changed candidate HEAD, changed authority evidence, or changed release artifacts invalidate assumptions that depend on the old state. Exact material execution always re-enters through current PLT-ENTRY state.

### F4. Mutation Safety, Idempotency, and Concurrency

Entry and planning commands are read-only by default. Optional checkpoint initialization is explicit and bounded to governance files. The planner never resets, stashes, merges, rebases, deploys, mutates D1, or changes production traffic. The PRE-MAIN runner may create disposable local audit workspaces and npm/Codex cache state, but it must not mutate the source candidate, canonical authority source, remote Git state, D1/R2, Cloudflare, or production. Post-run tamper checks fail closed.

### F5. Audit and Change Provenance

Git commits, PRs, CI runs, release evidence, checkpoint evidence, Project care, exact-entry results, exact candidate SHA, merge-base, Codex pass logs, candidate-equivalence proof, and end-of-audit drift checks remain attributable. Planner and auditor outputs are derivations, not durable authority substitutes.

### F6. Policy, Configuration, and Decision Ownership

Feature naming, dependency requirement interpretation, entry behavior, audit risk tiers, Codex version/model pins, and scheduling heuristics are engineering-governance invariants/configuration, not Founder Policy Center business policy.

### F7. Errors, Observability, and Operational Failure

Ambiguous feature resolution, missing registry authority, stale checkpoints, unavailable care, missing remote state, invalid Project identities, unknown dependency requirement vocabulary, invalid domain/code mappings, unavailable independent Codex execution, malformed audit verdicts, audit tamper, unpushed candidate state, or main/head movement fail closed with explicit diagnostics.

## Non-goals

- No autonomous merge execution or autonomous production scheduler. Control Tower may maintain a revalidated `MERGE_READY` queue, but the queue itself cannot merge.
- No planner-owned source of truth or independent workflow database.
- No replacement for feature specs, handoffs, ADRs, CI, independent audits, or release audits.
- No inference that `IMPLEMENTED`, merged, planner-ranked, Codex-PASS, or green CI means production.
- No use of migration numbers or PR numbers as feature identity.
- No requirement that the Founder provide technical identifiers in ordinary instructions.
- No requirement that an AI session remain alive to preserve authoritative delivery context.
- No requirement that the Founder manually open a second ChatGPT conversation when the implementation session can spawn a valid fresh independent reviewer process itself.

## Acceptance criteria

- Every registered feature has a unique `featureCode` and valid `domain`.
- CI validates code/domain prefix consistency.
- `npm run pino:resume` resolves explicit feature code or feature ID; `delivery:enter` remains a compatibility alias.
- Branch names containing a canonical feature code resolve automatically.
- Persisted checkpoints are schema-validated and cross-checked against the registry.
- A stale recorded main SHA is surfaced as baseline movement and classified by semantic impact rather than automatically forcing reconciliation.
- Ambiguous continuation fails closed with candidate features.
- `pino:control status` emits a machine-readable global work graph without granting mutation authority.
- `pino:next` ranks Project-scoped candidate work while surfacing dependency and care blockers.
- Every planner selection requires the exact PLT-ENTRY gate before action.
- `pino:control feature` delegates to exact-worktree PLT-ENTRY and preserves human-review, reconcile, care, and implementation-authority boundaries.
- Unknown dependency requirement vocabulary and unavailable care fail closed.
- `npm run audit:pre-main` resolves canonical feature authority, locks a clean immutable candidate, derives a risk tier, and launches fresh Codex review process(es) without granting implementation mutation authority.
- The PRE-MAIN runner proves synthetic exact-diff equivalence, rejects unpushed/offline evidence as merge-authoritative PASS, and fails closed on malformed verdicts, tamper, or live head/main/Core-authority drift. Native Codex review findings are parsed only from the final reviewer output, never from source snippets in the transcript.
- `STANDARD`, `ELEVATED`, and `CRITICAL` risk tiers map to one, two, and three fresh review passes respectively, and explicit risk input cannot downgrade below the inferred minimum.
- P0/P1 candidates require deterministic confirmation/disproof and a fresh final audit before merge.
- `MERGE_READY` requires repository-specific exact-head CI checks from canonical policy; unrelated green checks do not qualify. Deployment/production/release-control changes are CRITICAL audit risk.
- Direct Codex execution is restricted to the canonical PRE-MAIN runner; quota exhaustion fails over to exact-context manual independent prompts rather than builder self-review.
- `delivery:merge-ready` accepts only authoritative completed audit evidence plus fresh live PR/main/Core/CI proof and persists a Control Tower handoff in active same-project care.
- `pino:merge-queue` revalidates each handoff and reports `READY` or `RECHECK_REQUIRED` without performing merge execution.
- Core `AGENTS.md` requires entry reconciliation before material continuation and same-session orchestration of the independent PRE-MAIN gate before material merge.
- Team `AGENTS.md` points application work back to the same Core entry authority.

## Rollout

Land this as governance/tooling only. It does not mutate D1, Cloudflare, staging, or production. Existing feature work remains valid; workers may adopt global planning and same-session independent Codex audit without changing the exact entry, merge, staging, or release authority boundaries.
