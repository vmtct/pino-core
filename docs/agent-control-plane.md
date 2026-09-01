# PINO Agent Control Plane

## Purpose

The Agent Control Plane turns existing PINO delivery governance into a machine-readable work graph so ChatGPT Projects, coding agents, Codex, and operator sessions can be treated as replaceable workers instead of durable sources of delivery state.

It does not create a new product or release authority. Canonical authority remains distributed across the Feature Registry, delivery checkpoints, PLT-CARE, PLT-ENTRY, CI/audit evidence, and PLT-RELEASE.

## Two-stage contract

### 1. Global planning

Use:

```text
npm run pino:control -- status --json
npm run pino:next -- --project <Project-Code> --json
```

The planner composes registry readiness, declared dependencies, persisted checkpoints, and recorded care metadata into advisory candidate rows. A score is only an ordering hint. It is never authorization to mutate a repository or environment.

Planner rows identify blockers such as foreign care, unresolved dependencies, or care records that require a live recheck. Every planner row is explicitly marked `requiresEntryGate: true`; selecting a row never authorizes acting on it directly.

### 2. Exact execution

Before acting on a selected worktree, use:

```text
npm run pino:control -- feature --feature <Feature-Code> --project <Project-Code> --worktree <path> --json
```

This delegates to the canonical PLT-ENTRY implementation and therefore re-evaluates the exact branch, HEAD, remote `main`, merge base, contract epochs, checkpoint evidence, dependency snapshot, and live PLT-CARE guard.

The normalized decision is one of:

- `IMPLEMENTATION_ALLOWED`
- `RECONCILE_REQUIRED`
- `HUMAN_REVIEW`
- `BLOCKED`
- `AUDIT_OR_RECONCILE_ONLY`

The exact PLT-ENTRY report remains the authority behind the normalized decision.

## Ephemeral-worker workflow

A fresh worker that has no useful conversation history should be able to:

1. identify its Project Code;
2. ask `pino:next` for bounded candidate work;
3. select a candidate consistent with the Founder's instruction;
4. run the exact feature entry command on the intended worktree;
5. resolve or claim PLT-CARE when the exact entry result requires it;
6. rerun exact entry after the care state changes;
7. reconcile `CONTRACT` drift itself;
8. stop on `DESTRUCTIVE` or genuinely ambiguous state;
9. resume from the first unproven gate;
10. persist evidence back to the existing delivery/checkpoint mechanisms.

No session is expected to preserve authoritative context after it expires. For material development, a worker should continue through the first unproven gates until it either blocks legitimately or reaches `MERGE_READY`; only then is the slice handed to the Control Tower merge queue.

## Merge-ready queue

A dev session that has authoritative PRE-MAIN PASS and fresh live merge evidence persists a `MERGE_READY` handoff in its PLT-CARE record with `npm run delivery:merge-ready`. `npm run pino:merge-queue -- --json` reads these handoffs and revalidates PR openness/mergeability, exact candidate head, target `main`, Core authority `main`, and exact-head CI. Stale rows become `RECHECK_REQUIRED`; only fresh rows are `READY`.

The queue is Control Tower scheduling state, not merge execution authority. It never invokes Codex, never edits a slice, never merges a PR, and never authorizes staging or production.

## Dependency model

The planner centrally interprets the dependency requirement vocabulary already present in `docs/features/feature-registry.json`.

- `DOMAIN_CONTRACT_AVAILABLE` accepts implementation-capable or stronger canonical readiness.
- `LOCAL_INTEGRATED` requires local-integrated or stronger readiness.
- `LOCAL_INTEGRATED_FOR_POLICY_SLICES` uses the same local-integration floor.
- Unknown requirement vocabulary fails closed.

The planner does not infer that a dependency is satisfied from chat claims, old branch labels, or green CI on another SHA.

## Care model

Global planning may use persisted care records to order work, but recorded heartbeat age alone never grants takeover authority. A potentially stale record becomes `CARE_RECHECK_REQUIRED`; exact PLT-CARE inspection must decide whether the lease is actually stale after PR/branch activity evidence is considered.

Foreign active care blocks duplicate material scheduling. Same-Project care can be preferred, but exact execution still rechecks the live care guard.

## Human boundary

The control plane intentionally stops short of autonomous irreversible actions. Human review/approval remains required for destructive drift, ambiguous canonical authority, Founder-only policy decisions, destructive data mutation, protected-contract collisions classified destructive, and production release.

The planner and merge queue never merge, rebases, resets, force-pushes, deploys, mutate D1, change Cloudflare traffic, invoke Codex, or create production authorization.

## Fail-closed behavior

If the care backend is unavailable, planner rows that could otherwise become material implementation work are demoted with `CARE_LOOKUP_REQUIRED`; every selected row still requires the exact entry gate. If exact PLT-ENTRY cannot run or resolve canonical remote state, the feature command fails closed instead of falling back to planner assumptions.

## Why this is not another source of truth

The Control Plane has no independent lifecycle database. It derives its view at invocation time from existing canonical repositories and coordination records. This keeps the planner disposable: it can be rewritten or replaced without migrating product state or invalidating delivery evidence.
