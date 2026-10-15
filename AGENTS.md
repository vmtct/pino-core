# PINO Core — AI Working Contract

This file is the entry point for coding agents and architecture-aware automation.

## Read order

Before changing architecture or business behavior, read:

1. `docs/system-context.md`
2. `docs/principles.md`
3. `docs/architecture.md`
4. `docs/platform-foundations.md`
5. `docs/feature-governance.md`
6. `docs/features/feature-taxonomy.md`
7. `docs/founder-delivery-entry-contract.md`
8. `docs/features/feature-registry.json` and `docs/features/INDEX.md`
9. the relevant feature spec in `docs/features/`
10. relevant accepted ADRs in `docs/adr/`
11. the referenced implementation handoff when the registry says `READY_FOR_IMPLEMENTATION`
12. relevant module source, migrations, and tests

For the current Team Platform implementation sequence, also read `docs/founder-product-decisions-2026-08-20.md`. It is the Founder-approved reconciliation amendment for Founder participation in TOS, the confirmed Workforce business baseline, Policy Center placement in BO, and the later Learning / Journal / Achievement review gate. Where older wording conflicts with that amendment, stop and reconcile rather than following the stale wording.

Before changing local development tooling, application launch behavior, ports, worktree conventions, or cross-repository local setup, also read `docs/local-development.md`.

Before changing TOS/BO authorization, authentication-to-user access, roles, permissions, scopes, protected internal actions, Team surface entitlement, or legacy staff-auth migration, also read `docs/access-control-doctrine.md`, `docs/team-surface-access-control-v1.md`, and `docs/features/approved/tos-access-control.md`.

Before introducing or changing Founder-configurable business policy, policy effective dates/versioning, policy resolution/composition, policy-management UI, or configuration that might be mistaken for policy, also read `docs/features/approved/policy-center.md` and ADR 0016.

For migrated engineering/review work, the live Jira Job plus applicable Directives define execution authority. Conversation history, pre-governance branches, and legacy delivery slices are evidence only. Before material edits, inspect the exact worktree/branch/head/main/merge-base, dirty state, dependencies, and applicable feature/spec facts with factual tools; fail closed on real safety ambiguity rather than asking the Founder to recover plumbing.

Legacy `npm run pino:resume` / `delivery:enter` may remain available as compatibility fact inspectors. Their historical `allowedMode`, `implementationAuthority`, checkpoint-reconcile, Project-Code, or PLT-CARE fields do not grant or block Jira-authorized DEV/review. Material current-main drift must still be classified from exact Git paths plus the canonical contract/ownership/shared/protected-prefix rules; material drift is a factual safety condition, not a second semantic authority layer.

For a fresh session or broad continuation request, `npm run pino:next -- --project <Project-Code> --json` may be used as advisory planning telemetry only. Select work from the live Jira Job/plan and Directives, then inspect exact candidate facts directly. Do not require a PLT-ENTRY authorization step before material action.

### Legacy care telemetry

Existing PLT-CARE records may be inspected to detect possible duplicate work, but they are coordination telemetry only. Do not acquire, heartbeat, reclaim, transfer, or require a Care lease merely to authorize migrated DEV/review. Resolve duplicate-writer risk from the live Jira assignment plus exact branch/worktree/PR/process facts, and use only narrow physical locks/leases where a concrete side effect needs idempotency or single-writer protection.

Care ownership never changes product/domain authority and never authorizes or blocks implementation, review, merge, staging, production, Cloudflare, or D1 mutation.

## Feature governance gate

For any material business-behavior implementation, resolve a canonical `featureCode` + `featureId` in `docs/features/feature-registry.json` before editing runtime code. `featureCode` is operator vocabulary; `featureId` remains machine identity.

- `READY_FOR_IMPLEMENTATION` — implementation may begin against the registered approved spec + handoff.
- `READY_WITH_PREREQUISITES` — do not start the blocked runtime slice until named prerequisites reach the required state.
- `PROPOSAL_ONLY` — proposal/prototype work only; do not create canonical runtime behavior.
- `RECONSTRUCTED_ONLY` — current-state evidence only; not future implementation authority.

If a material requested feature is missing from the registry, stop at proposal/spec/prototype work and register it before implementation.

Persistent new material prototypes should normally receive a Core `featureId` and `PROPOSAL_ONLY` registration before or alongside PINO Local registration. Governance exemptions are for legacy/pre-governance prototypes or genuinely non-material tooling, not the default path for new feature work.

Run `npm run verify:feature-contracts` before handing implementation back for review. Do not weaken the verifier merely to make a feature PR green; reconcile missing governance evidence instead. For builder work, stop at `DEV_HANDOFF_READY`; after that point GPT/Merge Tower owns final current-main reconcile/restack, authoritative PRE-MAIN audit, freshness, `MERGE_READY`, and merge execution. Codex is reviewer-only and must not perform implementation, remediation, reconcile, conflict resolution, merge orchestration, or release preparation.

## Feature-spec authority

Feature specs separate product intent from implementation state.

- `APPROVED` — founder-approved behavior and direct implementation authority unless superseded.
- `RECONSTRUCTED` — current-state documentation derived from code/ADRs; useful for understanding reality, but not automatic authority for future changes.
- `PROPOSED` — future proposal only; do not implement it merely because it exists in Git.
- `SUPERSEDED` — historical only.

Implementation state (`IMPLEMENTED`, `PARTIAL`, `NOT_STARTED`) is separate from spec authority. Never interpret `IMPLEMENTED` as proof that every reconstructed behavior has founder approval for future evolution.

Branch-local labels do not override canonical authority. An old branch containing text marked `APPROVED` must be reconciled into the current Core governance chain before it can govern new implementation.

## Non-negotiable invariants

- `pino-core` owns canonical domain identity and rules for capabilities implemented in Core.
- External IDs are mappings; they must not become canonical IDs.
- Keep the modular monolith. Do not introduce a microservice or domain-specific database without an accepted ADR.
- Do not couple domain/application code directly to vendor APIs or Cloudflare-specific adapters.
- Do not bypass module boundaries by importing another module's persistence adapter or querying its tables for convenience.
- Use the established transactional model for state + audit correctness; do not replace protected D1 invariants with read/check/write logic in JavaScript.
- Public, founder, member, and internal contracts are separate security/trust boundaries. Do not expose private Founder control-plane capabilities through the public fetch surface.
- `pino-web` and `pino-team-os` are application surfaces, not alternate owners of Core domain rules.
- Notion remains valid only for explicitly unmigrated operational/CMS domains. Never assume that “Notion” or “D1” is globally authoritative without checking domain ownership.
- A material architecture change requires documentation. If it changes an accepted decision, add a new ADR that supersedes the prior record rather than editing history silently.
- Local development tooling must not silently reset, stash, force-checkout, merge, delete repositories, or deploy production state.

## Platform-foundation discipline

Every new or materially changed feature must complete the `Platform Foundations Review` in `docs/features/TEMPLATE.md` before implementation authority is granted.

Read `docs/platform-foundations.md` and explicitly address:

1. Domain Authority and Canonical Identity
2. Access Control, Actor Context, and Trust Zone
3. Lifecycle and Time
4. Mutation Safety, Idempotency, and Concurrency
5. Audit and Change Provenance
6. Policy, Configuration, and Decision Ownership
7. Errors, Observability, and Operational Failure

A foundation may be `NOT_APPLICABLE`, but the feature spec must explain why. Do not silently skip a foundation because the happy-path UX does not expose it.

Do not create a generic platform service merely because a foundation question exists. Reuse existing platform support where present and introduce shared runtime only when concrete cross-domain need justifies it.

## Policy-center discipline

For F6, classify materially relevant choices as:

- `INVARIANT`
- `POLICY`
- `OPERATIONAL_DECISION`
- `DEPLOYMENT_CONFIG`

Only `POLICY` is a candidate for the Founder Policy Center.

- Do not convert a domain invariant into editable policy merely to make the system flexible.
- Do not store changing business policy in route constants, UI constants, environment variables, or application-local settings when canonical historical policy is required.
- Do not move Manager assignments, publishes, exception resolution, or other dated operational decisions into Policy Center.
- Do not move D1 bindings, secrets, service endpoints, environment names, or other deployment configuration into Policy Center.
- Policy Center is a unified Founder governance surface, not a generic rules engine.
- Domain modules own policy payload meaning, validation, resolution, composition, and runtime effects.
- Do not invent a universal GLOBAL/CENTER/PATH/RUNNING_CLASS override hierarchy for policy targets.
- Active/effective historical policy must not be rewritten in place when versioned history is required; create a new version with effective-time semantics.
- Protected policy operations must use canonical Access Control and required audit events.
- Impact Preview, if implemented, must be supplied by the owning domain and clearly remain advisory until activation/commit.
- Workforce is the first intended Policy Center integration, but do not require unrelated domains to adopt policy runtime merely to implement Workforce.

## Access-control discipline

When work touches a protected PINO Team capability, read `docs/access-control-doctrine.md`, `docs/team-surface-access-control-v1.md`, and `docs/features/approved/tos-access-control.md` before implementation.

- Deny by default when no explicit permission grants access.
- Authorize by stable permission contract, scope, and contextual policy; never by job title, UI route, client-side state, Access group, email allowlist, or hard-coded role name.
- Treat roles as configurable permission bundles rather than application behavior switches.
- Client-side visibility is not authorization. Every privileged server action requires server-side authorization.
- Cloudflare Access is the approved PINO Team authentication boundary for integrated v1; pino-core remains authorization authority.
- Authentication resolves an external identity to a canonical User. Do not treat long-lived client/session permission claims as canonical effective access.
- User and StaffMember are distinct concepts even when linked.
- Protect the built-in Founder role and the last active Founder recovery path.
- `access.user.manage` and `workforce.policy.manage` are GLOBAL-only in v1.
- All four v1 scopes (`GLOBAL`, `CENTER`, `PATH`, `RUNNING_CLASS`) are implemented as single-scope RoleAssignments; do not invent role/scope inheritance or compound scope expressions.
- Workforce is the first end-to-end integration slice; self-service permissions require their approved target-self contextual policy.
- Access-management mutations and privileged domain mutations must emit the required audit events.
- Do not introduce ad-hoc permission strings in route code; register permissions through the canonical permission contract/spec.
- Legacy username bearer links are not an approved privileged TOS auth path and must be removed after the replacement Access + canonical User path is verified. Do not preserve a hidden bypass.
- Any new Team feature that reads non-public data or performs privileged actions must complete the access/trust portion of the canonical foundation review before implementation authority is granted.

## Pre-governance branch discipline

When requested work starts from a branch created before Governance v1 or from a branch whose authority is ambiguous:

- classify it as `PRE_GOVERNANCE_BRANCH`;
- use `docs/features/LEGACY_INTAKE_TEMPLATE.md` before material code reuse;
- compare it to current `main` rather than assuming the branch is newer/better;
- preserve reusable product/UX findings separately from code reuse decisions;
- do not merge, rebase, or cherry-pick material runtime merely to save historical work;
- do not run branch-only migrations against shared/staging/production data;
- use a fresh current-main implementation branch once current spec/handoff authority is ready.

See `docs/pre-governance-branch-inventory-2026-08-18.md` for the one-time inventory created when Governance v1 was introduced. That inventory is historical evidence, not a live branch database.

## Change discipline

For architecture-affecting or business-behavior work:

1. classify the requested work from the live Jira Job/Directives plus factual feature/registry state (legacy Entry classes remain descriptive vocabulary only, not execution authorization);
2. resolve the canonical `featureId` and registry readiness state, or route new material work to proposal creation;
3. identify the owning module/domain;
4. identify the relevant feature spec and its authority status;
5. complete or verify the Platform Foundations Review;
6. classify F6 decisions and read Policy Center authority when business policy is involved;
7. identify the current ADR/invariant;
8. when runtime implementation is requested, require a registered `READY_FOR_IMPLEMENTATION` handoff;
9. implement only approved behavior (or explicit current Founder instruction that is reconciled into the spec before canonical implementation);
10. update tests and migrations as required;
11. update feature/architecture docs and registry state in the same change when system behavior/readiness changes;
12. record a new ADR when decision rationale changes;
13. run `npm run verify` including the feature-contract gate;
14. resolve PRE-MAIN review disposition before merge: material implementation defaults to `INDIE_REQUIRED` and receives exactly one fresh independent INDIE audit; work validly classified `NON_MATERIAL_APP_LOCAL` may be `INDIE_WAIVED` only when its concrete `Exemption-Reason` is explicitly recorded; this includes genuinely presentation-only, developer-tooling, diagnostics, documentation, or implementation-correction work that does not change Core-owned business semantics, authority, trust, persistence, lifecycle, or policy. PRE-MAIN pass kinds and risk-tier multi-round review are retired;
15. before release planning, use `npm run release:plan -- --feature <FEATURE_CODE>` only as a fail-closed safety-profile inspector; current Jira release Job + PAP-185/applicable Directives own release strategy and authority, and all applicable evidence floors still must be satisfied;
16. perform a separate pre-production release audit against the exact release candidate before production promotion.

Green CI is necessary validation evidence but does not replace INDIE when `INDIE_REQUIRED`. An `INDIE_WAIVED` classification waives only the review round, not CI or any other merge/release/Production gate. Merge to `main` does not imply `PROD_READY`.

PLT-MERGE / merge-governance owns the post-builder transition. Builders stop at `DEV_HANDOFF_READY`; only exact-head CI + satisfied review disposition (one INDIE PASS with P0=0/P1=0 when required, or durable `INDIE_WAIVED` evidence) + clean freshness + mergeable exact PR context may become `MERGE_READY`. Merge execution must bind the exact expected head SHA. Codex is reviewer-only when INDIE is required; Production authority comes only from the current Jira release Job + PAP-185/applicable Directives; no release tool or safety profile grants it.

If documentation and executable behavior disagree materially, report the drift and investigate before broad refactoring.
