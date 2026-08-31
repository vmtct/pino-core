---
title: Agent Control Plane
document_type: FEATURE_SPEC
feature_code: PLT-CTRL
feature_id: agent-control-plane
feature_kind: GOVERNANCE
domain: PLATFORM
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved 2026-08-31 machine-readable multi-agent orchestration
surfaces: pino-core, pino-team-os, pino-web
---

# Agent Control Plane

## Intent

Turn PINO's existing entry, care, drift, checkpoint, dependency, and release governance into one machine-readable work graph for ephemeral AI workers.

The control plane answers two different questions without creating a new authority source:

- global planning: which slices are plausible next work for a Project;
- exact execution: whether one concrete worktree is legally allowed to perform material work now.

Global planning is advisory. Exact execution authority remains the existing `PLT-ENTRY` result for the selected worktree.

## Authority hierarchy

The control plane composes existing authorities rather than replacing them:

1. Feature Registry owns feature identity, domain, readiness, and dependency declarations.
2. Delivery Checkpoints own persisted progress evidence pointers.
3. PLT-CARE owns current cross-Project coordination leases.
4. PLT-ENTRY owns exact worktree drift classification and material-edit authorization.
5. PLT-RELEASE owns production release authorization.

Conversation history, a planner score, or a generated queue entry is never authority to mutate a repository or environment.

## Machine-readable planner

`npm run pino:control -- status --json` emits the current feature work graph.

`npm run pino:next -- --project <Project-Code> --json` ranks bounded candidate slices for that Project. Ranking may prefer already-owned work, home-domain work, and implementation-ready work with satisfied dependencies.

The planner must surface blockers rather than silently skipping them. Typical blockers include foreign care, missing dependencies, non-implementation readiness, or a required exact entry reconciliation.

A planner result includes `requiresEntryGate: true` for any material repository action. The planner itself cannot grant implementation authority.

## Exact feature execution

`npm run pino:control -- feature --feature <Feature-Code> --project <Project-Code> --worktree <path> --json` delegates to the canonical delivery-entry gate and returns its exact result plus a normalized control-plane decision.

Material work is allowed only when the delegated entry report grants implementation authority and its care guard passes. `CONTRACT` drift stays agent-owned reconcile work; `DESTRUCTIVE` drift stays human-reviewed.

The control plane does not reset, stash, merge, rebase, push, deploy, mutate D1, change Cloudflare traffic, or approve production.

## Dependency semantics

The planner recognizes the registry dependency requirements already in use:

- `DOMAIN_CONTRACT_AVAILABLE` is satisfied by a canonical implementation-capable or stronger readiness state.
- `LOCAL_INTEGRATED` is satisfied only by local-integrated or stronger runtime evidence.
- `LOCAL_INTEGRATED_FOR_POLICY_SLICES` follows the same local-integration floor.

Unknown dependency requirements fail closed and are reported as blockers.

## Human gates

Human approval remains mandatory for destructive drift, ambiguous canonical authority, protected-contract collisions classified destructive, Founder-only policy decisions, destructive data mutation, and production release.

The scheduler may recommend those items for attention but must never convert them into executable material work.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

The control plane owns no product identity. It consumes canonical feature and Project identities from existing registries.

### F2. Access Control, Actor Context, and Trust Zone

Planner output grants no runtime permission. Exact worktree authority is delegated to PLT-ENTRY and production remains delegated to PLT-RELEASE.

### F3. Lifecycle and Time

Planning state is point-in-time. Every material execution re-runs the entry gate against current remote main and current care state.

### F4. Mutation Safety, Idempotency, and Concurrency

Planner/status commands are read-only. The control plane never performs repository or environment mutations on behalf of a queue result.

### F5. Audit and Change Provenance

Outputs carry feature codes, dependency blockers, Project ownership, checkpoint hints, and exact entry evidence when a worktree is evaluated.

### F6. Policy, Configuration, and Decision Ownership

Scheduling rules are engineering-governance configuration, not Founder Policy Center business policy.

### F7. Errors, Observability, and Operational Failure

Unknown Project codes, unknown dependency requirement states, unavailable care, ambiguous feature resolution, and failed delegated entry checks fail closed.

## Acceptance criteria

- A single CLI emits a machine-readable work graph for all registered features.
- A Project-scoped next-work command ranks plausible work without overriding care or dependency blockers.
- Every material candidate is explicitly marked as requiring the exact entry gate.
- A feature command delegates to PLT-ENTRY for one exact worktree and preserves its fail-closed result.
- Dependency requirements are interpreted centrally and unknown values fail closed.
- Planner output never implies merge, staging, production, or D1 authorization.
- Governance verification tests the state derivation and policy configuration.
- Agent instructions direct ephemeral workers through the control plane before choosing material work.

## Non-goals

- No autonomous merge queue.
- No autonomous production scheduler.
- No background daemon required for correctness.
- No replacement for specs, handoffs, CI, independent audit, or release evidence.
- No requirement that all active ChatGPT sessions remain alive or share conversation memory.
