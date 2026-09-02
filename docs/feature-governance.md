---
title: PINO Feature Governance Gate v1
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder-approved delivery governance contract
---

# PINO Feature Governance Gate v1

## Purpose

Turn the existing Platform Foundations discipline from a reading recommendation into a repository-enforced delivery contract.

The governance gate does **not** add a workflow engine, approval engine, or generic rules platform. It standardizes the evidence that must exist before an implementation agent can safely move a material feature from product intent to code and later toward production.

Human-readable feature specs remain semantic authority. `docs/features/feature-registry.json` is the machine-readable **active** registry that lets CI, PINO Local, and coding agents verify that the required evidence exists and that statuses do not drift. Fully retired identities move to `docs/features/retired-feature-registry.json`; that ledger preserves historical traceability but is never delivery authority.

## Canonical lifecycle

```text
IDEA
  -> PROPOSED SPEC
  -> FOUNDATION REVIEW F1-F7
  -> LOCAL PROTOTYPE when useful
  -> FOUNDER REVIEW
  -> APPROVED SPEC
  -> TECHNICAL READINESS
  -> READY_FOR_IMPLEMENTATION HANDOFF
  -> IMPLEMENTATION
  -> DEV VERIFY + EXACT-HEAD CI
  -> DEV_HANDOFF_READY  [builder terminal]
  -> MERGE TOWER: refresh main + reconcile + candidate CI
  -> INDEPENDENT SPEC/CODE/TEST AUDIT
  -> MERGE_READY
  -> MAIN INTEGRATED
  -> STAGING when risk warrants
  -> PROD READY
  -> PRODUCTION + VERIFICATION
```

A prototype is product evidence, not implementation authority. Findings discovered in a local prototype must be reconciled into the canonical spec before the handoff may become `READY_FOR_IMPLEMENTATION`.

## Three layers of authority

### 1. Feature Spec

Answers **what PINO has decided the capability should do**.

A material feature spec must identify product intent, behavior, domain rules, UX implications, acceptance criteria, non-goals, and its Platform Foundations Review.

Only `spec_status: APPROVED` is direct implementation authority.

### 2. Technical Readiness

Answers **whether the approved behavior can be implemented safely against the current architecture**.

Technical review closes implementation details such as module boundaries, persistence constraints, concurrency boundaries, dependencies, migration ordering, stable errors, and integration prerequisites. It must not silently invent new product behavior.

If technical review discovers a Founder/business decision, the feature returns to Founder review rather than letting an implementation agent choose.

### 3. Implementation Handoff

Answers **exactly what an implementation agent may build now**.

A handoff is subordinate to the approved parent spec. If the handoff conflicts with the approved parent, the parent wins and implementation agent stops rather than weakening the contract.

`handoff_status: READY_FOR_IMPLEMENTATION` authorizes implementation only. It never authorizes production deployment.

## Platform Foundations gate

Every new or materially changed feature must address all seven foundations from `docs/platform-foundations.md`:

1. F1 Domain Authority and Canonical Identity
2. F2 Access Control, Actor Context, and Trust Zone
3. F3 Lifecycle and Time
4. F4 Mutation Safety, Idempotency, and Concurrency
5. F5 Audit and Change Provenance
6. F6 Policy, Configuration, and Decision Ownership
7. F7 Errors, Observability, and Operational Failure

`NOT_APPLICABLE` is allowed only with an explanation. Silence is not a completed foundation review.

For older reconstructed/current documents that predate this gate, the registry may explicitly mark `governanceMode: LEGACY_RECONSTRUCTED`. Those documents remain useful evidence of current behavior but cannot become new implementation authority or `PROD_READY` until upgraded to `STANDARD_V1`.

When a later Founder-approved contract supersedes either reconstructed current-state documentation or a formerly approved standard-v1 spec, the registry uses `governanceMode: HISTORICAL_SUPERSEDED`, `specStatus: SUPERSEDED`, and a non-implementation readiness state. Historical `implementationStatus` remains unchanged so the registry does not pretend the old runtime disappeared before its governed rebase.

## Machine-readable registry

`docs/features/feature-registry.json` is the canonical machine index. Each material feature records at least:

```text
featureCode
featureId
domain
specPath
specStatus
implementationStatus
governanceMode
foundationReviewStatus
featureKind
readinessStatus
handoffPath / handoffStatus when applicable
dependencies
surfaces
scopeParentFeatureId / supersededByFeatureIds / overlapsWithFeatureIds / scopeNote when applicable
```

Rules:

- feature IDs are stable machine keys and are not user-facing names;
- feature codes are stable short operator keys; they never replace feature IDs;
- domains and feature-code prefixes are CI-validated (TPP, PSP, PNR, WFM, PLT, and registered additional domain prefixes such as AFW);
- migration numbers, permission keys, routes, PR numbers, and release phases must never be reused as feature identity;
- registry status must match the referenced document frontmatter;
- every material feature document under approved/current/proposals must be represented either by the active registry as a primary spec/supplement/handoff or by the retired ledger as historical evidence;
- `APPROVED` does not imply implemented;
- `IMPLEMENTED` does not imply Founder-approved future behavior;
- `READY_FOR_IMPLEMENTATION` requires an approved parent spec and an implementation handoff;
- `PROD_READY` requires implementation + validation/audit evidence and must never be inferred from a merged PR alone;
- registry entries must not point to branch-only URLs or local filesystem paths; canonical evidence is repository-relative.
- retirement removes a feature from the active registry, delivery entry, slice listing, and care eligibility; the retired ledger permanently reserves its `featureCode` and `featureId` so neither identity can be reused.
- a retired feature must name at least one active successor when retirement reason is superseded canonical authority; historical specs may remain in place for links/audit but cannot be resolved as an active slice.

## Feature scope taxonomy

Feature scope is independent from readiness. Every registry entry declares a `featureKind` from `docs/features/feature-taxonomy.md`. Integration and experience slices may compose domain capabilities but never become duplicate semantic owners merely because they touch the same UI or runtime path.

When scopes intentionally touch, the registry records parent, supersession, or symmetric overlap relationships. Dependencies describe required contracts; scope relationships describe naming/ownership boundaries.

Legacy snapshots are evidence only. Integration slices own cutover/rollout coordination only. Future aggregates remain proposal authority until narrower existing capabilities are explicitly reconciled.

## Terminology migration

Governance v3 is implementation-agent neutral. `READY_FOR_IMPLEMENTATION` and `IMPLEMENTATION_HANDOFF` are the only canonical current terms. Historical branches, issues, or immutable evidence may still contain `READY_FOR_CODEX` / `CODEX_HANDOFF`; treat those only as deprecated terminology aliases, never as newer readiness evidence or a requirement to use Codex.

## Standard readiness states

The registry uses these delivery meanings:

- `PROPOSAL_ONLY` — discussion/design may continue; not implementation authority.
- `RECONSTRUCTED_ONLY` — documents current behavior; future change still needs approval.
- `FOUNDER_REVIEW` — product/UX decision remains open.
- `APPROVED_NOT_IMPLEMENTATION_READY` — product behavior approved; technical package incomplete.
- `READY_WITH_PREREQUISITES` — technical contract is sound but named prerequisite runtime/contract must land first.
- `READY_FOR_IMPLEMENTATION` — implementation may begin against the named handoff.
- `IMPLEMENTING` — code work is active; production remains unauthorized.
- `LOCAL_INTEGRATED` — implementation has passed local integrated validation.
- `STAGING_READY` — required staging evidence is complete when the feature release policy uses staging; this is not a mandatory state for Class A.
- `PROD_READY` — explicit release gate complete; production promotion may be requested.
- `LIVE` — production promotion plus verification recorded.

A feature may skip staging when its approved risk/rollout contract says staging adds no meaningful safety, but it may not skip independent spec/code/test review for material business behavior.

## Release risk and staging policy

Readiness and release risk are separate axes. PLT-RELEASE owns the release-risk policy in `docs/release-risk-policy.json`. Explicit slice metadata may set `releasePolicy.riskClass` and `releasePolicy.riskSignals`; absent metadata resolves to Class C fail-closed and cannot be treated as an implicit low-risk release.

Class A may skip staging. Class B requires an ephemeral staging smoke. Class C requires full staging E2E plus production preflight and controlled promotion. `STAGING_READY` therefore means required staging evidence is complete for a slice whose release contract uses staging; it is not a mandatory state every feature must traverse. `PROD_READY` and `LIVE` require an explicit release classification.

Staging data should be minimal, synthetic/recreateable, and non-authoritative. Long-lived staging state, manual business-data reconciliation, or staging-to-production data promotion is not part of the default release model.

## Handoff standard

A `READY_FOR_IMPLEMENTATION` handoff must contain enough information that a fresh implementation agent does not need to invent architecture. At minimum it must cover:

- approved parent spec and authority precedence;
- exact scope and non-goals;
- dependencies/prerequisites;
- owning repository/module boundaries;
- canonical entities/contracts involved;
- persistence/migration implications;
- Access/trust enforcement when relevant;
- lifecycle/time semantics when relevant;
- mutation safety, idempotency, concurrency, and transaction boundary;
- audit/provenance requirements;
- F6 policy/config classification implications;
- stable errors/observability implications;
- required automated tests;
- repository-standard validation commands;
- rollout/rollback or migration safety implications where relevant;
- explicit implementation agent stop/no-go conditions;
- Definition of Done;
- independent spec/code/test audit requirement.

Use `docs/features/HANDOFF_TEMPLATE.md` for new handoffs.

## Implementation agent command rule

Founder prompts may remain product-language instructions such as “implement Access Control slice 1”. The coding agent must resolve that request through repository governance before editing code:

```text
Founder instruction
  -> AGENTS.md
  -> feature-registry.json
  -> approved feature spec
  -> platform-foundations.md
  -> relevant ADRs
  -> READY_FOR_IMPLEMENTATION handoff
  -> current source/migrations/tests
```

If no registry entry or approved/handoff evidence exists for a material behavior change, implementation agent stops at proposal/prototype work instead of inventing runtime behavior.

## CI enforcement

`npm run verify:feature-contracts` is the repository gate.

The verifier checks at least:

- registry JSON shape and unique feature IDs;
- referenced spec/supplement/handoff files exist;
- registry spec/implementation statuses match document frontmatter;
- approved standard-v1 features have completed foundation review evidence;
- a `READY_FOR_IMPLEMENTATION` feature has an approved parent spec and a ready handoff;
- required handoff sections exist;
- dependency feature IDs resolve;
- no unregistered material feature Markdown appears under approved/current/proposals;
- generated `docs/features/INDEX.md` is current;
- PINO Local governed drafts reference known feature IDs;
- PINO Local governed readiness/menu badges match the canonical registry readiness.

The verifier does not judge whether a business decision is wise. It verifies that the decision/evidence chain exists and is internally consistent.

## PINO Local contract

Founder-review drafts may declare a `featureId` in `tools/pino-local/pino-local.config.json`.

Governance v1 keeps the launcher simple: the config carries a visible `governanceReadiness`/badge mirror for each governed draft, while CI verifies that mirror against the canonical Core registry. The dynamic launcher reads the config and therefore surfaces the CI-locked readiness in the Founder Review menu. The registry remains the source of truth; the launcher badge is only a validated projection.

This means a registry readiness change cannot be merged while PINO Local still advertises an old governed status: `npm run verify:feature-contracts` fails until the projection is reconciled.

Important boundaries:

- PINO Local does not auto-approve a spec;
- PINO Local does not turn prototype code into canonical architecture;
- PINO Local does not generate business decisions;
- a legacy prototype without a registered feature may still open for review only with an explicit governance exemption explaining that it cannot become implementation authority until registered;
- local launcher behavior never merges or deploys.

A later launcher may resolve the registry directly at runtime, but governance v1 does not require that extra coupling because CI already locks the displayed projection to the canonical registry.

## Cross-repository contract

Application repositories must contain an `AGENTS.md` entry point on their default branch that directs coding agents back to Core governance whenever behavior is Core-owned or shared across surfaces.

Application repositories may own presentation-only behavior, but they must not duplicate a Core-owned invariant merely because the local prototype already contains mock logic.

For a material cross-repository feature, the Core registry remains the canonical feature/readiness source. Application PRs should name the matching `featureId` in their description or implementation notes.

## Independent audit gate

`DEV_HANDOFF_READY` is the terminal state for implementation sessions. It means the implementation is complete enough to hand to integration governance; it is not `MERGE_READY` and carries no merge authority.

`PLT-MERGE` owns the authoritative PRE-MAIN sequence: GPT refreshes canonical `main`, classifies/reconciles drift, binds the exact candidate SHA and merge-base, and re-proves candidate CI when needed. Only then may the independent reviewer adapter run. Main drift does not automatically force a full re-audit; GPT first classifies whether accepted audit evidence is still valid.

Before a material feature is marked `MERGE_READY`, `STAGING_READY`, or `PROD_READY`, a fresh reviewer/agent should compare:

```text
APPROVED SPEC
      <->
IMPLEMENTED CODE + MIGRATIONS
      <->
AUTOMATED TESTS + VALIDATION EVIDENCE
```

The reviewer reports unresolved P0/P1 security, correctness, or spec drift instead of silently fixing product semantics during review.

## Production authority

None of the following alone authorizes production:

- `APPROVED` spec;
- `READY_FOR_IMPLEMENTATION` handoff;
- green CI;
- merged implementation PR;
- successful local prototype;
- successful local integrated run.

Production promotion remains an explicit release action after the feature reaches the appropriate readiness gate and the Founder requests or approves deployment.

## Deliberate non-goals

Governance v1 is not:

- Jira/project management;
- a generic workflow engine;
- a generic approval engine;
- a policy/rules engine;
- automatic architecture generation;
- an AI self-approval mechanism;
- a production deployment orchestrator.

It is a small repository contract that makes the already-approved PINO design discipline difficult to bypass accidentally.
