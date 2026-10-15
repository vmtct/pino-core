---
title: Founder Delivery Entry Contract v2
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Founder-approved delivery entry and audit contract
---

# Founder Delivery Entry Contract — Legacy Compatibility / Forensic Reference

> Migrated-path status: **inactive as semantic execution authority**. Jira Job + applicable Directives authorize engineering/review work. This document preserves legacy classification, evidence vocabulary, and forensic context; PLT-ENTRY/PLT-CARE outputs must not grant or block migrated DEV/review. Factual Git/CI/review/runtime safety checks remain fail-closed. v2

## Purpose

Define the mandatory entry path when the Founder, ChatGPT, Work, or another coding agent moves from discussion into repository work.

This contract closes the gap between conversational product work and the canonical Feature Governance Gate. It does not add a workflow engine or require the Founder to speak in Git or architecture language. The agent is responsible for resolving governance before material code changes begin.

This document supplements `AGENTS.md`, `docs/feature-governance.md`, `docs/platform-foundations.md`, the feature registry, approved feature specs, and registered implementation handoffs. It never overrides them.

## Trigger

Apply this contract whenever an instruction materially resembles:

- build this;
- build this locally;
- implement this feature;
- continue this branch;
- take this prototype forward;
- finish the feature we started;
- reuse this old implementation;
- prepare this for main;
- prepare this for production;
- fix a bug when the fix may change business behavior, security, identity, authority, lifecycle, policy, or mutation semantics.

Pure discussion, writing, product exploration, or throwaway visual ideation may remain conversational until persistent repository work begins.

## Founder-language rule

The Founder may give product-language instructions. The Founder is not required to provide a `featureId`, branch strategy, foundation checklist, migration plan, or implementation contract.

The executing agent MUST translate the instruction into the governance chain before material runtime work:

```text
Founder / ChatGPT instruction
        -> delivery entry classification
        -> canonical featureCode + featureId / authority resolution
        -> F1-F7 + ADRs + dependencies
        -> allowed work mode
        -> implementation handoff when required
```

A direct Founder instruction can supply or change a business decision, but the decision MUST be reconciled into the canonical approved spec before canonical runtime implementation is treated as complete or merge-ready.

## Continuation and session-expiry rule

Conversation history is non-authoritative delivery memory. Repository governance and current remote state are authoritative.

Any terse continuation instruction such as `continue`, `continue build`, `finish`, `proceed`, `go ahead`, `tiếp tục`, `triển`, `triển tiếp`, `ok triển`, or an equivalent phrase is `CONTINUATION_INTENT`. The Founder does not need to repeat the feature name, branch, previous checkpoint, or release stage.

On the migrated Jira path, `CONTINUATION_INTENT` does not require legacy delivery-entry authorization. The executing agent MUST inspect equivalent factual state directly (legacy `npm run delivery:enter` may be used read-only for compatibility telemetry) and must:

1. inspect current repo/worktree/branch and uncommitted state;
2. fetch or otherwise resolve current canonical remote `main`;
3. resolve canonical `featureCode` + `featureId`;
4. load a persisted delivery checkpoint when present;
5. compare checkpoint assumptions with current Git/dependency state;
6. treat stale or missing evidence as `UNKNOWN`, never PASS;
7. determine the highest independently proven gate;
8. resume from the first unproven gate.

If more than one feature is a plausible continuation and repository evidence cannot disambiguate them, fail closed with candidates. Do not guess from chat memory.

A persisted checkpoint is an evidence pointer, not deployment authority. It never bypasses pre-main, staging, pre-production, production, or post-release gates.

## Entry classification

Before editing material runtime code, classify the request into exactly one primary entry class.

### 1. DISCUSSION_ONLY

No repository implementation is requested.

Allowed:

- product discussion;
- architecture exploration;
- UX reasoning;
- draft language;
- non-persistent sketches.

No governance status is inferred from the conversation.

### 2. NEW_MATERIAL_FEATURE

The requested capability changes or introduces business behavior, domain rules, authority, data ownership, lifecycle, policy, protected access, or durable mutations and no canonical governed feature exists yet.

Required path:

1. create/register a stable Core `featureId`;
2. create a `PROPOSED` feature spec using the canonical template;
3. complete or explicitly plan F1-F7;
4. prototype locally when useful;
5. reconcile prototype findings into the spec;
6. obtain Founder approval;
7. complete technical readiness and a registered handoff;
8. only then begin canonical runtime implementation.

Persistent repository prototypes for new material features SHOULD be registered from the start as `PROPOSAL_ONLY`. Governance exemptions are for pre-governance/legacy prototypes or truly non-material tooling, not the normal path for new feature work.

### 3. EXISTING_GOVERNED_FEATURE

A canonical Core `featureId` exists.

The agent MUST read the registry and obey its readiness state.

- `READY_FOR_IMPLEMENTATION` -> canonical implementation may begin against the registered handoff.
- `READY_WITH_PREREQUISITES` -> only unblocked prerequisite/spec/prototype work may continue.
- `APPROVED_NOT_IMPLEMENTATION_READY` -> technical readiness/handoff work only.
- `FOUNDER_REVIEW` -> product/prototype review only.
- `PROPOSAL_ONLY` -> proposal/prototype work only.
- `RECONSTRUCTED_ONLY` -> evidence/current-state work only; future material behavior requires approval.
- later implementation/release states remain bounded by their recorded evidence and release gates.

Existing code, a branch name, a passing test, a merged historical PR, or a working local UI MUST NOT upgrade this readiness state by implication.

### 4. PRE_GOVERNANCE_BRANCH

The requested work starts from a branch or implementation created before Feature Governance v1, or from a branch whose authority is ambiguous under the current registry.

The branch is evidence, not authority.

Before reusing material code, complete a Legacy Branch Intake using `docs/features/LEGACY_INTAKE_TEMPLATE.md` or an equivalent recorded intake.

The intake MUST determine:

- original intent;
- relationship to current `main`;
- linked PR/history;
- candidate canonical feature(s);
- current spec authority;
- F1-F7 gaps;
- security/trust implications;
- persistence/migration implications;
- reusable product/UX findings;
- reusable code, if any;
- conflicts with current doctrine;
- final disposition.

Do not rebase, cherry-pick, merge, or continue material implementation merely because the branch already contains substantial code.

### 5. NON_MATERIAL_APP_LOCAL

The change is genuinely presentation-only, developer tooling, diagnostics, documentation, or an implementation correction that does not change Core-owned business semantics, authority, trust, persistence, lifecycle, or policy.

A Core `featureId` may be unnecessary, but the agent MUST state why the change is non-material.

If that claim becomes uncertain during implementation, reclassify through the material feature gate instead of stretching the exemption.

### 6. INCIDENT_OR_BUGFIX

A bugfix does not automatically bypass governance.

Classify the fix by impact:

- implementation correction preserving already-authoritative behavior -> may proceed as a scoped bugfix;
- changes business rules, authentication/authorization, canonical identity, policy, lifecycle, data authority, mutation ordering, idempotency, concurrency, or externally visible contract -> material feature/change and must resolve a governed featureId;
- old pre-governance patch branch -> PRE_GOVERNANCE_BRANCH intake first.

Urgency does not turn unsafe behavior into implementation authority. Emergency production work may be smaller, but follow-up governance reconciliation remains required.

## Prototype boundary

A local prototype may be useful before approval. Its allowed role is product evidence.

A prototype MAY answer:

- whether the workflow is understandable;
- whether information architecture works;
- what Founder/user decisions are still missing;
- what technical constraints the product design exposes.

A prototype MUST NOT silently decide:

- canonical entity ownership;
- durable database schema;
- permission/security semantics;
- transaction/concurrency semantics;
- policy authority;
- cross-domain contracts;
- production migration strategy.

When prototype findings matter, reconcile them into the canonical spec before implementation handoff.

## Pre-governance branch dispositions

Use one of these dispositions after intake:

- `KEEP_PROTOTYPE` — preserve for Founder/UX reference only; no canonical runtime authority.
- `RECONCILE` — valuable product or technical work exists, but spec/F1-F7/handoff must be completed before reuse.
- `REIMPLEMENT` — behavior may still be wanted, but current code conflicts with present doctrine or is too stale/risky to promote.
- `SUPERSEDE` — newer canonical work or another branch has replaced the branch; retain only as history until cleanup.
- `MERGED_HISTORY` — its useful changes are already in `main`; never use the old branch as a new starting point.
- `TOOLING_ONLY` — non-business local/docs/diagnostic tooling; it does not confer feature authority.

A disposition describes what to do with the branch; it does not upgrade feature readiness.

## Local implementation gate

When the Founder says “build locally,” the agent MUST first answer internally:

```text
Which repo?
Which entry class?
Which featureId, if material?
What is the registry readiness?
Which approved spec / handoff governs?
Is this a pre-governance branch?
What work mode is currently allowed?
```

Then choose the allowed mode:

- `DISCUSS`
- `SPEC_WORK`
- `PROTOTYPE`
- `IMPLEMENT`
- `AUDIT`
- `RELEASE_PREP`

Local execution is not a governance exemption. `localhost` changes the environment, not the authority model.

## Builder-to-Merge-Tower boundary

For implementation/builder work, the terminal state is `DEV_HANDOFF_READY`: implementation and local verification are complete, an immutable candidate is pushed, and exact-head CI is requested/proven. The builder stops there.

From `DEV_HANDOFF_READY` onward, GPT/Merge Tower owns final current-main reconcile/restack, review-disposition verification, final freshness, `MERGE_READY`, and merge execution. A candidate becomes `MERGE_READY` only when exact-head CI is green, the current review disposition is satisfied, and the candidate/main context is still fresh. Review disposition is exactly one of:

- `INDIE_REQUIRED` — exactly one fresh independent INDIE audit has completed on the immutable exact-head candidate with P0=0/P1=0;
- `INDIE_WAIVED` — current governance explicitly classifies the change as review-exempt and the durable exemption reason is recorded.

Codex is permitted only as the current automated fresh independent INDIE reviewer; it does not implement, fix findings, reconcile, resolve conflicts, orchestrate merge, or prepare release.

## Pre-main INDIE gate

Material implementation defaults to `INDIE_REQUIRED`. When review is required, exactly **one** fresh independent INDIE audit is performed before merge to canonical `main`. PRE-MAIN pass kinds and multi-round risk tiers are retired.

The reviewer should be a fresh agent/person who did not author the implementation slice and MUST compare:

```text
APPROVED SPEC + HANDOFF
        <->
CODE + MIGRATIONS + CONFIG CONTRACTS
        <->
TESTS + VALIDATION EVIDENCE
```

The pre-main audit checks at least:

- scope matches the handoff and non-goals;
- F1-F7 decisions are preserved in executable behavior;
- no prototype/mock rule accidentally became architecture;
- identity/authority/trust boundaries are correct;
- protected server actions authorize correctly;
- lifecycle/time semantics match the spec;
- idempotency/concurrency/transaction guarantees are actually enforced;
- audit/provenance requirements exist where required;
- policy vs invariant vs operational vs deployment config is not blurred;
- stable errors and observability are adequate;
- migrations are safe and ordered;
- tests prove load-bearing rules and failure paths;
- no unresolved P0 or P1 security, correctness, privacy, data-loss, or spec-drift finding remains. Both severities block merge and require fresh remediation/disproof audit evidence; unresolved P1 is not `SHIP_WITH_DEBT` eligible. P2/LOWER deferral remains subject to separate applicable governance.

Green CI does not replace INDIE when `INDIE_REQUIRED`, and INDIE does not replace CI.

A PR validly classified `NON_MATERIAL_APP_LOCAL` may be classified `INDIE_WAIVED` instead of running an INDIE round, but its concrete `Exemption-Reason` must be explicitly and durably recorded. The existing `NON_MATERIAL_APP_LOCAL` boundary applies: presentation-only, developer tooling, diagnostics, documentation, or an implementation correction that does not change Core-owned business semantics, authority, trust, persistence, lifecycle, or policy. This waiver is not inferred from convenience and does not waive any other applicable merge/release/Production gate. Mixed or ambiguous changes default to `INDIE_REQUIRED`.

## Main is not production authority

Merge to `main` means the canonical repository accepted the implementation/history. It does not mean the feature is production-ready.

None of these alone authorizes production:

- local success;
- Founder-approved UX;
- approved spec;
- `READY_FOR_IMPLEMENTATION`;
- implementation completion;
- green CI;
- one INDIE audit pass when required, or an applicable recorded INDIE waiver;
- merge to `main`.

## Pre-production release audit

Before a material production promotion, perform a second audit against the exact release candidate, not merely the earlier feature branch.

The release audit MUST verify as applicable:

- exact repository commit(s)/artifact(s) being released;
- feature readiness and unresolved known issues;
- production environment/bindings/config/secrets assumptions;
- migration set and ordering;
- data/backfill implications;
- compatibility with already-live clients/surfaces;
- staging/preview evidence when required by risk;
- rollback/recovery path;
- required production smoke tests and post-deploy verification;
- no unrelated branch/prototype code is being promoted;
- explicit Founder release/deploy instruction or approval.

The pre-production audit is distinct from the pre-main INDIE review disposition. INDIE asks “did we build the approved thing safely?” when review is required; the release audit asks “is this exact release safe to promote now?”

## Branch rules

- Branch existence is not authority.
- Branch age is not authority.
- Large commit count is not authority.
- `APPROVED` text living only on an old branch is not canonical authority until reconciled into current Core governance.
- A historical merged branch should not be resurrected as the base for new work; branch from current canonical `main` unless a reviewed exception exists.
- Do not delete pre-governance branches during intake. Classify first; cleanup is a separate explicit operation.
- Do not merge a legacy branch merely to “save the work.” Extract approved findings or reimplement against the current handoff when required.

## Relationship to PINO Local

PINO Local is an execution/review surface, not an approval system.

For new persistent material prototypes, prefer a registered `featureId` + `PROPOSAL_ONLY` status before adding the prototype to the Founder Review menu.

Legacy prototypes may remain explicitly governance-exempt until intake, but the exemption MUST state that the branch cannot become canonical implementation authority without registration/reconciliation.

## Definition of Done for entry governance

A repository execution request is correctly entered when:

1. the request is classified;
2. material work resolves a canonical featureId or is explicitly routed to proposal creation;
3. pre-governance branches have an intake before material reuse;
4. the current readiness state determines the allowed work mode;
5. persistent prototype findings flow back into the spec;
6. canonical implementation requires an approved parent spec and ready handoff;
7. material main merges require a satisfied review disposition: exactly one INDIE audit when `INDIE_REQUIRED`, or durable `INDIE_WAIVED` evidence when the narrow exemption applies;
8. production requires a separate release audit and explicit release action.

The purpose is not to slow the Founder down. It is to make the agent carry the governance burden automatically.
## Cross-Project Slice Care Gate

On the migrated Jira path, PLT-CARE is legacy coordination telemetry only. A Care claim is not required before material edits, does not permit work, and does not block Jira-authorized DEV/review. Existing records may be inspected as duplicate-work hints; resolve real conflicts from live Jira assignment plus exact branch/worktree/PR/process facts. Do not claim, heartbeat, reclaim, or transfer Care merely to establish execution authority.

Historical GitHub Care issues remain forensic coordination records, not feature authority or delivery evidence. Narrow physical locks/leases may still be used where a concrete side effect requires single-writer or idempotency protection.
