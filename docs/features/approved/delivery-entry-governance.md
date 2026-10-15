---
title: Delivery Entry Governance
document_type: FEATURE_SPEC
feature_code: PLT-ENTRY
feature_id: delivery-entry-governance
feature_kind: LEGACY_SNAPSHOT
domain: PLATFORM
spec_status: RECONSTRUCTED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: RECONSTRUCTED_ONLY
canonical_repo: pino-core
authority: Historical compatibility/forensic reference; superseded by PAP-184 + Jira Job/Directives on 2026-10-15
surfaces: pino-core, pino-team-os, pino-web
---

# Delivery Entry Governance — Historical Compatibility / Forensic Reference

## Intent

Make repository state, not chat history, the durable memory for PINO feature delivery.

A new coding session must be able to receive a terse instruction such as `continue`, `triển tiếp`, or `finish it`, resolve the governed feature, reconcile stale assumptions against current Git state, and resume from the first unproven gate.

The Founder is never required to remember or provide branch names, migration numbers, PR numbers, or canonical feature IDs.

## Canonical identifiers

`featureId` remains the stable machine identity. `featureCode` is the short operator vocabulary and `domain` groups ownership. Migration numbers, permissions, routes, PRs, and release phases remain separate identifiers.

## Historical factual-inspection behavior

For material repository work, including continuation intent, an agent must:

1. inspect the current repo, branch/worktree, dirty state, and remote `main`;
2. resolve `featureCode` + `featureId` from explicit input, branch naming, or a persisted delivery checkpoint;
3. read the canonical registry, spec, handoff, dependencies, and relevant ADRs;
4. treat persisted delivery checkpoints as evidence pointers, never authority;
5. compare checkpoint Git assumptions with current remote state;
6. classify drift as `NONE`, `SAFE`, `CONTRACT`, or `DESTRUCTIVE`, reconciling only when the classification requires it;
7. report canonical readiness as factual context; Jira Job + live Directives decide work authority;
8. report the first unproven factual gate without granting or blocking Jira-authorized execution.

If resolution is ambiguous, the tool must fail closed and show candidates rather than invent ownership.

## Continuation intent

The phrases `continue`, `continue build`, `finish`, `proceed`, `go ahead`, `tiếp tục`, `triển`, `triển tiếp`, `ok triển`, and equivalent terse continuation instructions trigger entry reconciliation automatically.

Conversation history may help discovery but is non-authoritative. A previously reported PASS is stale when its source SHA, artifact, migration pre-state, or relevant dependency changed.

## Agent Control Plane

PLT-ENTRY also provides a machine-readable planning layer for ephemeral workers. The planner composes the Feature Registry, dependency declarations, delivery checkpoints, Project identities, and PLT-CARE records into an advisory work graph.

`npm run pino:control -- status --json` emits the graph. `npm run pino:next -- --project <Project-Code> --json` ranks bounded candidate work for a Project. Planner ranking is convenience only and never implementation, merge, staging, data-mutation, or production authority.

Legacy planner rows may still expose `requiresEntryGate` for compatibility, but that flag is historical telemetry only. `pino:control feature` / `delivery:enter` may inspect exact-worktree Git, checkpoint, dependency and care facts; their output cannot grant, deny, or replace Jira Job + Directive authority.

Recorded care heartbeat age is not sufficient to grant takeover because open-PR or branch activity may extend freshness. Potentially stale recorded care therefore becomes a live-care recheck requirement rather than autonomous reclaim authority.

Dependency requirement vocabulary used by the registry is interpreted centrally by version-controlled control-plane policy. Unknown requirement vocabulary fails closed. The planner has no independent lifecycle database and must remain disposable/reconstructible from existing canonical state.

Detailed operator semantics live in `docs/agent-control-plane.md`.

## Drift Protocol v1

Remote-main movement is classified before material continuation:

- `NONE` — no incoming canonical-main movement; continue.
- `SAFE` — movement is outside the feature, dependency, shared, and contract boundaries; continue without forcing a branch sync.
- `CONTRACT` — a relevant domain, shared path, contract bundle, dependency snapshot, or contract epoch moved. During implementation, the builder/coding agent reconciles in the same work session and reruns the entry gate before further material edits. After an immutable candidate reaches `DEV_HANDOFF_READY`, final current-main reconcile/restack and the Merge Gate belong to RC/Production orchestration, not the builder.
- `DESTRUCTIVE` — protected histories collide, the merge base cannot be trusted, or the remote canonical state cannot be resolved; require human review before mutation.

`SAFE` drift is controlled divergence, not a failure. Main being ahead by itself is never sufficient to force reconciliation. Explicit non-PLATFORM path ownership overrides broad shared-directory prefixes, and a PLATFORM dependency label must not make unrelated domain contracts globally relevant.

Machine-readable ownership and epoch authority live under `.pino/`. Contract epochs must increase when their watched contract paths change; CI enforces this on pull requests. A delivery checkpoint may snapshot epochs so a resumed session can detect semantic movement without scanning unrelated commits first.

The entry tool remains read-only. “Automatic reconcile” means the agent owns the reconcile workflow for `CONTRACT` drift without asking the Founder merely because `main` moved; it does not mean silently reset, stash, merge, rebase, or deploy. Only `DESTRUCTIVE` or genuinely ambiguous state requires Founder/human intervention.

## Merge handoff boundary

For implementation/builder work, the terminal state is `DEV_HANDOFF_READY`: implementation complete, local verification complete, immutable candidate pushed, and exact-head CI requested/proven. Builders stop there.

After `DEV_HANDOFF_READY`, RC/Production applies the canonical Merge Gate directly. It re-attests the candidate/head, target-main, relevant drift/merge base, candidate-bound CI, the one selected independent-review result, PR mergeability, unresolved blocking defects/holds, and exact-head/CAS mutation safety immediately before merge. No standalone PLT-MERGE readiness projection or separate merge-authority slice is required. PLT-ENTRY remains delivery-entry governance and does not itself grant merge authority.

The selected independent reviewer is reviewer-only within this flow. GPT/RC owns implementation, remediation of findings, reconcile/restack/rebase, conflict resolution, evidence repair, Merge Gate orchestration, and release preparation.

These role boundaries do not grant staging, production, D1 mutation, deployment, or release authority. Production remains an explicit release action.

## Delivery checkpoint

A feature may persist a checkpoint under `docs/features/delivery/`. Checkpoints record the last known delivery stage, repository evidence, environment gate statuses, and next expected gate.

Missing checkpoint data is `UNKNOWN`, not PASS. Checkpoints must never authorize production deployment by themselves.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Core feature governance owns `featureId`, `featureCode`, and `domain`. Application repositories consume this authority and do not create conflicting local feature identities. The control-plane planner only derives views from these identities.

### F2. Access Control, Actor Context, and Trust Zone

This feature is developer/governance tooling and grants no runtime permission. It must not treat a feature code, checkpoint, planner score, or queue position as authorization to access protected environments.

### F3. Lifecycle and Time

Delivery and planning status are point-in-time evidence. Remote-main movement, dependency movement, care activity, or changed release artifacts invalidate assumptions that depend on the old state. Migrated execution re-inspects current facts directly; PLT-ENTRY state cannot grant or block Jira-authorized execution.

### F4. Mutation Safety, Idempotency, and Concurrency

Entry and planning commands are read-only by default. Optional checkpoint initialization is explicit and bounded to governance files. The planner never resets, stashes, merges, rebases, deploys, mutates D1, or changes production traffic.

### F5. Audit and Change Provenance

Git commits, PRs, CI runs, release evidence, checkpoint evidence, Project care, and exact-entry results remain attributable. Planner outputs are derivations, not durable evidence substitutes.

### F6. Policy, Configuration, and Decision Ownership

Feature naming, dependency requirement interpretation, entry behavior, and scheduling heuristics are engineering-governance invariants/configuration, not Founder Policy Center business policy.

### F7. Errors, Observability, and Operational Failure

Ambiguous feature resolution, missing registry authority, stale checkpoints, unavailable care, missing remote state, invalid Project identities, unknown dependency requirement vocabulary, and invalid domain/code mappings fail closed with explicit diagnostics.

## Non-goals

- No autonomous merge queue or autonomous production scheduler.
- No planner-owned source of truth or independent workflow database.
- No replacement for feature specs, handoffs, ADRs, CI, independent audits, or release audits.
- No inference that `IMPLEMENTED`, merged, planner-ranked, or green CI means production.
- No use of migration numbers or PR numbers as feature identity.
- No requirement that the Founder provide technical identifiers in ordinary instructions.
- No requirement that an AI session remain alive to preserve authoritative delivery context.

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
- Planner selections remain advisory; migrated execution inspects exact Git/Jira facts directly and does not require PLT-ENTRY semantic clearance.
- `pino:control feature` may expose exact-worktree Entry/Care facts as compatibility telemetry; Jira Job + Directives own semantic work authority and PAP-507 owns review obligation.
- Unknown dependency or unavailable factual evidence is surfaced explicitly; only the specific physical/safety fact it prevents fails closed, not a legacy feature-level semantic authority.
- Core `AGENTS.md` treats legacy Entry as facts-only compatibility inspection on migrated paths.
- Migrated application work follows Jira Job + Directives and live factual readback rather than a Core Entry authority layer.

## Rollout

Land this as governance/tooling only. It does not mutate D1, Cloudflare, staging, or production. Existing feature work remains valid; workers may adopt global planning without changing the exact entry, audit, merge, or release boundaries.
