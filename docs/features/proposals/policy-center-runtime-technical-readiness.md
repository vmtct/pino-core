---
title: Policy Center Runtime Technical Readiness Review
spec_status: PROPOSED
implementation_status: NOT_STARTED
technical_review_status: READY_WITH_PREREQUISITES
canonical_repo: pino-core
authority: Technical readiness review of Policy Center Runtime Contract v1
related_features:
  - docs/features/approved/policy-center.md
  - docs/features/approved/tos-access-control.md
  - docs/features/proposals/policy-center-runtime-contract-v1.md
  - docs/features/proposals/workforce-foundations-review.md
  - docs/features/proposals/center-identity-foundation.md
related_adrs:
  - docs/adr/0003-d1-transaction-boundary.md
  - docs/adr/0016-policy-center-domain-owned-policy-governance.md
  - docs/adr/0017-policy-center-effective-time-and-d1-write-boundary.md
---

# Policy Center Runtime Technical Readiness Review

## Result

`Policy Center Runtime Contract v1` is technically coherent after the refinements in ADR 0017, but runtime implementation has two explicit prerequisites and one Access permission normalization:

1. **Access Control runtime must exist before protected Policy Center endpoints become implementation authority.** The approved Access specification remains `implementation_status: NOT_STARTED`; Policy Center must not invent an interim auth model.
2. **A canonical Center identity source is required before `PA_EVENING_SHIFT @ CENTER` can be a real Workforce adapter.** The repository currently has no canonical Center entity/source.
3. **Workforce v1 uses the already-approved `workforce.policy.manage @ GLOBAL` permission for both Policy Center reads and mutations.** `workforce.policy.view` is not in the approved Access Control v1 registry and must not be silently invented during implementation. A separate read-only permission may be added later through an explicit Access contract change.

These are implementation sequencing constraints, not changes to the Founder-accepted Policy Center UX.

## Review scope

Reviewed against:

- approved Founder Policy Center contract;
- accepted ADR 0016;
- approved TOS Access Control contract;
- Workforce Platform Foundations Review;
- existing pino-core D1 persistence boundary (`AtomicWriter`, `AtomicBatch`, ADR 0003);
- existing AuditRepository prepared-statement pattern;
- existing structured error foundation;
- current migrations and module boundaries;
- accepted Founder Policy Center prototype flow.

## 1. Product / architecture consistency

### PASS — domain ownership

The runtime contract preserves the approved boundary:

- Policy Center owns stream/version governance mechanics;
- owning domains define keys, payloads, target validity, composition, preview, and downstream provenance;
- no generic rules DSL or universal target hierarchy is introduced.

### PASS — Founder UX

The runtime can support the accepted flow without storing UI-specific state:

```text
Catalog
-> Domain
-> Current | Upcoming | History
-> stream
-> Create next version
-> comparison
-> Impact Preview
-> publish for effective time
```

ADR 0017 strengthens this by deriving Current/Upcoming/History from effective intervals rather than relying on exact-time status flips.

## 2. Access Control consistency

### Finding A — no interim Policy Center auth

Approved Access Control is explicit that Cloudflare Access authenticates and pino-core authorizes canonical Users through permissions/scopes/context. Policy Center therefore cannot ship protected runtime writes before that kernel exists.

This is a hard prerequisite for TOS integration, not a reason to create temporary bearer/admin bypasses.

### Finding B — `workforce.policy.view` mismatch

The Policy Center architecture uses `workforce.policy.view` as an illustrative future domain permission, but the approved Access Control integrated-v1 registry currently defines only:

```text
workforce.policy.manage
```

with `GLOBAL` as the valid management scope.

Technical resolution for Policy Center runtime v1:

```text
Workforce policy read   -> require workforce.policy.manage @ GLOBAL
Workforce policy write  -> require workforce.policy.manage @ GLOBAL
```

This is least-privilege conservative because it does not create an unapproved grant surface. A later read-only Policy Viewer role may justify adding `workforce.policy.view` explicitly.

The generic Policy Definition contract should therefore use:

```text
managePermission: PermissionKey
viewPermission?: PermissionKey
```

with `viewPermission` defaulting to `managePermission` when no separately approved read permission exists.

## 3. Effective-time / lifecycle consistency

### Finding — stored four-state lifecycle would create avoidable scheduler coupling

The product lifecycle `DRAFT | SCHEDULED | ACTIVE | SUPERSEDED` is valid Founder-facing language, but storing all four as authoritative mutable flags would permit drift from effective timestamps if housekeeping were late.

ADR 0017 resolves this:

- persisted publication state: `DRAFT | PUBLISHED`;
- effective state at time T is derived from `effectiveFrom/effectiveUntil`;
- published payload is immutable;
- publishing a later version closes the previous latest effective interval atomically;
- exact-time scheduler is not required for runtime correctness.

This preserves the accepted UX while making historical reconstruction deterministic.

### V1 chronological rule

To keep version number order aligned with effective-time order, a new publication appends after the latest published `effectiveFrom` in that stream.

The accepted prototype already follows this model: a Draft v5 based on Scheduled v4 is expected to become effective after v4, not inserted before it.

Cancellation/rescheduling/middle-of-timeline insertion remain separate future semantics.

## 4. D1 transaction feasibility

### PASS with refinement — finite atomic batch is feasible

Current pino-core already treats D1 `batch()` as the write transaction boundary. `AtomicWriter`/`AtomicBatch` prepare a finite statement list and commit it once. AuditRepository already exposes prepared audit append statements suitable for inclusion in the same batch.

The runtime contract must not say that application code re-runs arbitrary validation *inside* an interactive transaction. D1 does not provide that abstraction in this architecture.

Technical rule:

```text
pure/read-oriented validation immediately before write
        +
database-sensitive SQL guards/constraints inside one atomic batch
```

Concurrency-sensitive facts that must be protected in the batch include:

- expected stream/version revisions;
- single mutable Draft;
- next version uniqueness;
- idempotency command uniqueness;
- publication chronology/effective conflict;
- canonical mutation + required audit + command receipt.

If a guard cannot be represented safely with conditional SQL/constraints/finite statements, implementation stops for architecture review rather than splitting the write across unsafe calls.

## 5. Database constraints / indexes

Recommended v1 schema refinements:

```text
policy_streams
  UNIQUE(domain, policy_key, target_type, normalized_target_id)

policy_versions
  UNIQUE(policy_id, version_number)
  publication_state CHECK IN ('DRAFT','PUBLISHED')

UNIQUE partial index:
  one DRAFT per policy_id

policy_command_receipts
  UNIQUE(actor_user_id, command_type, command_id)
```

### Null target normalization

SQLite unique indexes treat `NULL` values specially. Do not rely on `(domain, policy_key, target_type, target_id)` alone to prevent duplicate GLOBAL streams when `target_id IS NULL`.

Implementation must normalize logical stream uniqueness, for example using one of:

- a non-null `target_identity_key` column (`GLOBAL` or canonical target ID); or
- separate partial unique indexes for null/non-null target IDs.

Preferred v1: explicit non-null `target_identity_key` used only for uniqueness/indexing while retaining `target_id` nullable in the domain-facing model.

## 6. Command idempotency

The proposed receipt model is feasible if command identity reservation participates in the same atomic batch as the mutation.

Required behavior:

1. compute request fingerprint;
2. if a completed receipt already exists, return it only when fingerprint matches;
3. otherwise attempt one atomic batch that reserves unique command identity, asserts mutation guards, writes canonical state, writes audit, and completes result reference;
4. if concurrent duplicate loses unique-key race, re-read receipt and return original result if equivalent;
5. different fingerprint with same command identity -> `POLICY_IDEMPOTENCY_CONFLICT`.

No generic workflow/idempotency platform is required beyond reusable primitives justified by this command family.

## 7. Error integration

The repository already has centralized structured ErrorCode/DomainError handling. Policy implementation should extend that registry with stable Policy codes rather than invent route-local response strings.

Recommended mapping remains:

```text
POLICY_DEFINITION_NOT_FOUND
POLICY_TARGET_INVALID
POLICY_PAYLOAD_INVALID
POLICY_STREAM_NOT_FOUND
POLICY_VERSION_NOT_FOUND
POLICY_VERSION_NOT_DRAFT
POLICY_DRAFT_ALREADY_EXISTS
POLICY_REVISION_CONFLICT
POLICY_EFFECTIVE_TIME_CONFLICT
POLICY_IDEMPOTENCY_CONFLICT
POLICY_PREVIEW_NOT_AVAILABLE
POLICY_FORBIDDEN
```

Database constraint failures are internal evidence; transport should map them to the stable domain outcome where deterministically classifiable and otherwise return a redacted platform/internal error.

## 8. Audit integration

Current AuditRepository produces prepared SQL statements, so required Policy audit can participate in the same D1 batch as the protected mutation.

For v1, canonical mutation events should be:

```text
POLICY_VERSION_DRAFT_CREATED
POLICY_VERSION_DRAFT_UPDATED
POLICY_VERSION_PUBLISHED
```

`BECAME_ACTIVE` / `SUPERSEDED` should not be required correctness events in v1 because effective state is derived and may become true without an exact-time job. If later housekeeping emits them, they are derived lifecycle observation events and must not become the source of effective truth.

Workforce may additionally emit its approved domain event/category such as `WORKFORCE_POLICY_CHANGED` when useful, without replacing canonical policy lifecycle audit.

## 9. Center identity prerequisite

### BLOCKER for Workforce adapter, not generic policy kernel

The first concrete policy is intended as:

```text
WORKFORCE / PA_EVENING_SHIFT / CENTER:<centerId>
```

but pino-core currently has no canonical Center entity/source. Therefore the Workforce adapter cannot safely validate `CENTER` target identity or obtain the Center timezone yet.

A narrow `Canonical Center Identity Foundation` proposal has been added. It introduces only:

- opaque `CenterId`;
- stable admin key/display name;
- IANA timezone;
- ACTIVE/INACTIVE lifecycle;
- protected read contract.

It explicitly does not introduce Room/facility modeling or multi-center policy inheritance.

Generic Policy Stream/Version persistence can be designed independently of this prerequisite, but `PA_EVENING_SHIFT @ CENTER` must not ship using a display string as identity.

## 10. Workforce seed safety

### PASS as a first policy after prerequisites

The Workforce foundation records Founder-confirmed business inputs:

```text
17:30-21:00
splitAllowed = false
```

as configurable Founder policy rather than invariant.

Therefore `PA_EVENING_SHIFT` is narrow enough to be the first domain adapter once:

- Access Control runtime exists;
- canonical Center identity exists;
- the adapter defines local-time validation and Center-timezone interpretation.

This does not authorize the broader Workforce policy set or CoverageDemand compiler.

## 11. Revised implementation sequence

```text
Prerequisite A  Access Control runtime foundation
Prerequisite B  Canonical Center identity foundation

Policy Slice 1  Policy registry + typed domain definition contract
Policy Slice 2  Policy Stream/Version persistence + migration
Policy Slice 3  Query/history/effective resolver
Policy Slice 4  Draft create/update + idempotency/concurrency/audit
Policy Slice 5  Publish/effective interval logic
Policy Slice 6  Workforce PA_EVENING_SHIFT @ CENTER adapter
Policy Slice 7  Impact Preview adapter
Policy Slice 8  TOS accepted prototype -> real Core integration
Policy Slice 9  independent spec/code/test audit
Policy Slice 10 local integrated -> staging where needed -> production
```

The generic Policy slices do not justify bypassing Access Control for exposed endpoints. Internal domain/unit work may be built behind interfaces, but protected TOS behavior remains blocked until Access is integrated.

## 12. Technical readiness verdict

### READY

- Policy/domain ownership boundary.
- Stream/version aggregate semantics.
- effective-time resolution without scheduler dependence.
- immutable published payload/history.
- D1 finite-batch transaction strategy.
- optimistic revision strategy.
- command idempotency model.
- canonical audit integration pattern.
- stable error family.
- Impact Preview read-only contract.
- `PA_EVENING_SHIFT` business meaning as a first narrow Workforce policy.

### PREREQUISITES / BLOCKERS

- Access Control runtime is not implemented yet.
- canonical Center identity is not implemented yet.
- `workforce.policy.view` must not be introduced unless Access Control is explicitly extended; use approved manage permission for v1 read/write.

### No Founder decision required at this checkpoint

These findings do not alter the accepted Founder UI/UX or approved business semantics. They are architecture/implementation sequencing decisions.

The next safe step is to make Access Control runtime the first implementation dependency, then Center identity, then Policy Center runtime slices. Policy Center production behavior remains unchanged until those implementations are separately verified and deployed.
