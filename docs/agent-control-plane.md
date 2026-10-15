# PINO Agent Control Plane

## Purpose

The Agent Control Plane turns existing PINO delivery governance into a machine-readable work graph so ChatGPT Projects, coding agents, Codex, and operator sessions can be treated as replaceable workers instead of durable sources of delivery state.

It does not create a new product or release authority. On the migrated engineering/review path, semantic execution authority comes from the live Jira Job plus applicable Directives; registry/spec facts, Git state, CI/audit evidence, and runtime facts remain factual constraints. Legacy PLT-ENTRY/PLT-CARE outputs are compatibility telemetry only.

## Two-stage contract

### 1. Global planning

Use:

```text
npm run pino:control -- status --json
npm run pino:next -- --project <Project-Code> --json
```

The planner composes registry readiness, declared dependencies, persisted checkpoints, and recorded care metadata into advisory candidate rows. A score is only an ordering hint. It is never authorization to mutate a repository or environment.

Planner rows are legacy advisory telemetry. Care ownership is reported only as an observation and never grants or blocks material edits. Every row is marked `requiresEntryGate: false`; semantic execution authority comes from the live Jira Job and Directives.

### 2. Exact execution

Before acting on a selected worktree, use:

```text
npm run pino:control -- feature --feature <Feature-Code> --project <Project-Code> --worktree <path> --json
```

This invokes the legacy delivery-entry inspector only to collect exact branch, HEAD, remote `main`, merge base, contract/checkpoint, dependency, and Care observations. The returned feature view is marked `semanticAuthority: JIRA_JOB_DIRECTIVES`; legacy Entry/Care fields are facts-only and cannot grant or block implementation/review.

## Ephemeral-worker workflow

A fresh worker that has no useful conversation history should be able to:

1. read the live Jira Job and applicable Directives;
2. inspect the intended worktree's exact branch/head/main/merge-base, dirty state, dependency and candidate facts;
3. use `pino:next` or legacy feature inspection only as advisory telemetry when helpful;
4. fail closed on material current-main drift, wrong/unbound SHA, dirty candidate, missing exact-head CI, review non-independence, or other factual safety violations;
5. persist exact evidence back to Jira/Git/CI/review truth;
6. stop at the role boundary defined by the Job/Directive.

No session is expected to preserve authoritative context after it expires.

## Dependency model

The planner centrally interprets the dependency requirement vocabulary already present in `docs/features/feature-registry.json`.

- `DOMAIN_CONTRACT_AVAILABLE` accepts implementation-capable or stronger canonical readiness.
- `LOCAL_INTEGRATED` requires local-integrated or stronger readiness.
- `LOCAL_INTEGRATED_FOR_POLICY_SLICES` uses the same local-integration floor.
- Unknown requirement vocabulary fails closed.

The planner does not infer that a dependency is satisfied from chat claims, old branch labels, or green CI on another SHA.

## Care model

Global planning may display persisted Care records as duplicate-work hints. Their owner/heartbeat/staleness state never grants takeover authority and never blocks Jira-authorized material work. When duplicate-writer risk is plausible, reconcile it from live Jira assignment plus exact branch/worktree/PR/process facts; use a narrow physical lock only for a concrete single-writer side effect.

## Human boundary

The control plane intentionally stops short of autonomous irreversible actions. Human review/approval remains required for destructive drift, ambiguous canonical authority, Founder-only policy decisions, destructive data mutation, protected-contract collisions classified destructive, and production release.

The planner never merges, rebases, resets, force-pushes, deploys, mutates D1, changes Cloudflare traffic, or creates production authorization.

## Fail-closed behavior

If the Care backend or legacy delivery-entry inspector is unavailable, the control-plane reports that telemetry as unavailable without changing Jira-authorized execution authority. Factual Git/CI/review safety remains fail-closed in the tools that consume those facts.

## Why this is not another source of truth

The Control Plane has no independent lifecycle database. It derives its view at invocation time from existing canonical repositories and coordination records. This keeps the planner disposable: it can be rewritten or replaced without migrating product state or invalidating delivery evidence.
