---
title: Feature name
document_type: FEATURE_SPEC
feature_id: replace-me
feature_kind: PRODUCT_CAPABILITY
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: NOT_STARTED
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Proposal; not implementation authority
surfaces: pino-web, pino-team-os
related_adrs:
code_modules:
---

# Feature name

## Scope classification

Choose one canonical `featureKind` from `docs/features/feature-taxonomy.md`. If this feature composes, supersedes, or intentionally overlaps another feature, record the relationship in the registry and explain the ownership boundary here.

## Intent

Why this capability exists.

## Behavior

What users and systems can do.

## Domain Rules

Rules that must remain true across surfaces.

## UX Implications

What application surfaces need to communicate or enforce.

## Platform Foundations Review

Required for every new or materially changed capability. Follow `docs/platform-foundations.md` and `docs/feature-governance.md`. A foundation may be `NOT_APPLICABLE`, but explain why.

### F1. Domain Authority and Canonical Identity

- Canonical owner/module:
- Canonical entities/IDs:
- External mappings/presentation identifiers:
- Cross-module dependencies and contracts:

### F2. Access Control, Actor Context, and Trust Zone

Required when a capability exposes data or actions through public, member, staff, or Founder surfaces.

#### Actors

Who performs each protected or ownership-sensitive operation.

#### Trust Zone and Data Exposure

Public, authenticated member/parent, staff/internal, or Founder/control-plane. State which fields are intentionally exposed.

#### Permissions

Stable `domain.resource.action` permission keys required per protected TOS/internal operation.

#### Scope

Which scope types apply and how the target resource resolves to scope.

#### Context / Ownership Rules

Resource-specific constraints beyond permission + scope, including member ownership where relevant.

#### UI Visibility

What is shown, hidden, or disabled from effective access. UI visibility is not authorization.

#### Server Enforcement

Which server reads/mutations must call the canonical authorization/ownership boundary.

#### Explicit Deny Cases

Expected forbidden scenarios, including direct server/API calls that bypass the UI.

### F3. Lifecycle and Time

- Lifecycle states and allowed transitions:
- Transition actors/triggers:
- Timezone/clock semantics:
- Created/occurred/effective/observed timestamps:
- Archive/cancel/end/delete rules:

### F4. Mutation Safety, Idempotency, and Concurrency

- Correctness invariants:
- Transaction boundary:
- Retry/idempotency strategy:
- Deduplication or command receipts:
- Concurrent/stale edit behavior:

### F5. Audit and Change Provenance

- Audited mutations:
- Stable audit event types:
- Actor/target/reason metadata:
- State + audit atomicity requirements:

### F6. Policy, Configuration, and Decision Ownership

Classify relevant decisions explicitly. Follow `docs/features/approved/policy-center.md` when any item is `POLICY`.

#### `INVARIANT`

Stable domain/architecture rules that are not ordinary business configuration:

- 

#### `POLICY`

Founder-configurable business-operating choices that may require version/effective-date history and may surface in Policy Center:

- Policy key/concept:
- Owning domain:
- Target(s):
- Payload/validation owner:
- Resolution/composition semantics:
- Effective-date/version/history behavior:
- Impact on already-created/published records:

#### `OPERATIONAL_DECISION`

Dated/situational decisions made by authorized domain actors inside policy:

- 

#### `DEPLOYMENT_CONFIG`

Technical environment/deployment values that are not business policy:

- 

### F7. Errors, Observability, and Operational Failure

- Stable caller-facing errors:
- Private diagnostic logging:
- Correlation/request ID needs:
- Sensitive-data redaction:
- Dependency timeout/unavailability behavior:
- Health/readiness implications:

## Acceptance Criteria

- Observable outcome 1.
- Observable outcome 2.
- Foundation-specific deny/failure/concurrency cases are covered where applicable.

## Non-goals

What this feature explicitly does not own.

## Technical Readiness

Before `READY_FOR_IMPLEMENTATION`, identify runtime dependencies, unresolved blockers, required ADR changes, and whether a separate handoff is needed. If technical review reveals a new Founder/business decision, return to Founder review rather than letting the implementation agent decide.

## Related

Links to relevant feature specs, `docs/platform-foundations.md`, `docs/feature-governance.md`, `docs/features/approved/policy-center.md` when applicable, and ADRs.

## Registry update requirement

Register the feature in `docs/features/feature-registry.json`. Do not hand-edit `docs/features/INDEX.md`; run `npm run features:index` after registry changes.
