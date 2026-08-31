---
title: Founder Policy Center
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder-approved cross-domain policy governance and control-plane contract
surfaces: pino-team-os
related_adrs:
  - docs/adr/0016-policy-center-domain-owned-policy-governance.md
code_modules:
  - src/modules/policy-center
  - src/modules/workforce/domain/policy.ts
  - src/modules/workforce/application/policy-center-adapters.ts
---

# Founder Policy Center

## Bounded runtime implementation status

The canonical Core kernel and first narrow Workforce gate adapters are implemented locally through migration `0015`: Center-scoped streams, typed domain validation, Draft/PUBLISHED storage, append-only publication, effective-time resolution, immutable published history, optimistic revision guards, and atomic policy lifecycle audit. The only approved Workforce seed values are explicit allowed-action capabilities for Availability `EDIT`/`SUBMIT` and Timekeeping `CHECK_IN`/`CHECK_OUT`; absence or insufficiency denies.

This remains `PARTIAL`: there is no BO Policies UI, Team OS wiring, policy data deployment, generic policy catalog/impact preview, or end-to-end TOS integration. The older `/founder/policies` prototype remains evidence only.

## Intent

Provide one Founder-facing control plane for discovering, reviewing, versioning, scheduling, and auditing PINO business policy without turning Policy Center into a generic rules engine or a competing owner of domain semantics.

Policy Center answers:

- what operating policy is currently in force;
- where it applies;
- when it became or will become effective;
- who changed it and why;
- which historical version governed a past decision;
- what future operations may be affected by a proposed change.

Policy Center does not answer domain-specific questions by itself. Workforce, Membership, Open Studio, Piner, and future Core modules continue to own the meaning, validation, resolution, and execution of their policies.

## Decision Classification

Every materially changed feature must classify configurable behavior into exactly one of these conceptual categories where applicable:

### `INVARIANT`

A stable domain rule that is not ordinary Founder configuration.

Examples:

- a Staff Absence does not erase the original planned assignment;
- authentication is not authorization;
- canonical IDs are opaque Core IDs.

Changing an invariant is a domain/architecture change, not a normal Policy Center edit.

### `POLICY`

A business-operating choice that an authorized Founder-level actor may intentionally change over time and whose effective version may need to explain historical outcomes.

Examples:

- Workforce evening Shift Template;
- baseline PA staffing expectations;
- Path-specific staffing expectations;
- future membership Trial duration or Open Studio booking window where those domains approve such configurability.

Only `POLICY` is a candidate for Policy Center.

### `OPERATIONAL_DECISION`

A dated or situational choice made while operating inside policy.

Examples:

- Manager assigns Bao to a Piano cohort;
- Manager resolves a TE absence using a qualified replacement;
- Manager publishes next week's PA schedule.

Operational decisions belong to their domain workflows and are not converted into Policy Center entries merely because a human decided them.

### `DEPLOYMENT_CONFIG`

Technical environment configuration required to deploy/run software.

Examples:

- D1 binding names;
- Cloudflare secrets;
- environment identifiers;
- service endpoints.

Deployment configuration is not business policy and must not be moved into Policy Center merely to make it editable.

## Architectural Boundary

Policy Center is a shared control-plane surface and policy-governance capability, not a universal policy interpreter.

```text
Founder Policy Center
        |
        +-- discover / edit / review / history / schedule / audit
        |
        +--> WorkforcePolicy contract   -- semantics owned by Workforce
        +--> MembershipPolicy contract  -- semantics owned by Membership
        +--> OpenStudioPolicy contract  -- semantics owned by Open Studio
        +--> future domain policy contracts
```

Rules:

- domain modules own policy semantics, validation, composition, and runtime resolution;
- Policy Center may own shared policy metadata/lifecycle infrastructure when implementation is justified;
- TOS may provide one unified Founder UX but must not duplicate canonical policy state;
- a generic JSON/rules DSL is not approved;
- a generic `if this then that` rules engine is not approved;
- policy scope/target metadata does not imply one universal inheritance algorithm.

## Policy Anatomy

A shared policy record/version contract should support enough metadata to govern history while allowing domain-specific payloads.

Conceptually:

```text
Policy
- id
- domain
- policyKey
- targetType
- targetId?

PolicyVersion
- id
- policyId
- version
- status
- effectiveFrom
- effectiveUntil?
- payload
- createdByUserId
- createdAt
- changeReason
- supersedesVersionId?
```

Exact schema is an implementation decision, but the following semantics are approved:

- canonical IDs are Core-generated opaque IDs;
- `domain + policyKey + target` identifies the logical policy stream;
- payload is validated/interpreted by the owning domain;
- policy history is not destructively rewritten;
- change reason/provenance must be retained for material policy changes;
- effective-time history must remain reconstructable.

## Policy Lifecycle

The approved conceptual lifecycle is:

```text
DRAFT
  -> SCHEDULED
  -> ACTIVE
  -> SUPERSEDED
```

Rules:

- an Active version is not edited in place as if history never existed;
- changing an Active policy creates a new Draft/version;
- a Draft may be validated and reviewed before becoming Scheduled or Active;
- a future-effective version is Scheduled;
- when a newer version becomes Active, the prior Active version becomes Superseded for future resolution while remaining historical truth;
- hard deletion of versions that governed real operations is not allowed;
- cancellation of an unpublished Draft/Scheduled version may be supported later, but must not erase an already-effective historical version;
- policy resolution must distinguish record time from effective time.

Exact transition APIs and whether activation occurs synchronously on command or through time-based resolution are implementation decisions, provided the approved historical semantics remain true.

## Targeting, Resolution, and Composition

Policy Center may reuse canonical target identities such as:

- `GLOBAL`
- `CENTER`
- `PATH`
- `RUNNING_CLASS`
- another domain-approved canonical target type in future

However, these targets do not create a generic precedence hierarchy.

Policy Center must not assume:

```text
RUNNING_CLASS > PATH > CENTER > GLOBAL
```

for every domain.

The owning domain defines whether policies:

- override one another;
- compose additively;
- apply independently;
- require an explicit single effective target;
- reject ambiguous combinations.

Example: Workforce may combine a Center PA baseline policy with a Path-specific TE expectation. Those are complementary policy inputs, not necessarily parent/child overrides.

## Domain Policy Contract

A domain that surfaces policy through Policy Center should expose a stable contract conceptually capable of:

- listing supported policy definitions/keys;
- describing target types supported by each key;
- validating a Draft payload;
- resolving the effective policy/version for a target and effective time;
- rendering Founder-friendly current values or schema/editor hints without exposing internal storage details;
- optionally previewing impact of a proposed version;
- reporting which downstream domain decisions retain policy-version provenance.

Policy Center should not directly query arbitrary domain tables or interpret arbitrary payload fields to infer behavior.

## Impact Preview

Policy activation should support a domain-owned impact-preview hook where the change can materially affect future operations.

Conceptually:

```text
Policy Center
  -> owningDomain.previewPolicyChange(draftVersion, horizon/context)
  -> structured impact summary
```

Examples:

- changing PA baseline may project additional future Coverage Demand;
- changing a Shift Template may identify unpublished Shift Offerings that would change;
- changing a future Membership policy may identify future entitlement decisions affected.

Rules:

- preview is advisory and must be clearly distinguished from committed canonical effects;
- each domain defines what it can safely simulate;
- historical/published records must not be silently mutated because a preview exists;
- Policy Center does not require a generic simulation engine in v1.

Impact Preview may be deferred for a policy key if the owning domain cannot yet provide a meaningful projection, but the UX must state that no preview is available rather than pretending there is no impact.

## Access Control

Policy Center is a Founder/control-plane capability protected by canonical Access Control.

### Actors

- Founder or another explicitly authorized User may view/manage policy according to domain permission grants.
- Manager does not receive policy-management authority merely because they manage operational plans.

### Permission model

Policy permissions remain domain-oriented.

Examples:

- `workforce.policy.view`
- `workforce.policy.manage`
- future `membership.policy.view/manage`
- future `openstudio.policy.view/manage`

A universal `policy.manage_everything` permission is not required by the architecture. Founder may possess all domain policy permissions through the protected Founder role.

### Scope

Each domain defines which Access Control scopes are valid for its policy-management permission. Existing approved constraints such as `workforce.policy.manage` being GLOBAL-only in Workforce v1 remain authoritative unless explicitly superseded.

### Server enforcement

Every protected policy read/write operation must authorize server-side using the canonical User, permission, scope, and context model.

UI visibility is not authorization.

### Explicit deny cases

At minimum deny:

- unauthenticated requests;
- authenticated identity without canonical active User;
- suspended User;
- User lacking the domain policy permission;
- invalid scope/target relationship;
- direct API mutation that bypasses TOS UI validation;
- attempted mutation of a historical Active/Superseded version in place where versioning is required.

## Audit and Provenance

Policy governance is privileged and must be auditable.

Stable cross-domain event concepts should include at least:

- policy draft/version created;
- policy version scheduled;
- policy version activated;
- policy version superseded;
- policy version cancelled before effectiveness, if cancellation is implemented.

Domains may additionally emit domain-specific audit types such as `WORKFORCE_POLICY_CHANGED` or equivalent aliases/contracts.

Audit metadata should include:

- actor User ID or explicit system actor;
- policy ID/version ID;
- domain + policyKey;
- target;
- effective time;
- reason/change note;
- previous/new revision/version references where relevant.

Activation/scheduling state and the audit event proving that privileged mutation must not diverge where atomicity is required.

Policy history itself remains canonical domain/platform state; privileged audit is complementary provenance, not a replacement for the version records.

## Founder UX

The intended TOS surface is conceptually `/founder/policies`.

The home surface should prioritize comprehension rather than database editing:

```text
Policies
- Workforce       current policies / upcoming changes
- Membership      current policies / upcoming changes
- Open Studio     current policies / upcoming changes
- Piner           policies when the domain introduces them
```

Within a domain:

```text
Current | Upcoming | History
```

A policy detail should show:

- human-readable policy name/value;
- target;
- active/effective dates;
- version;
- where the policy is used;
- change history;
- `Create new version` rather than editing historical Active state in place.

A new-version review should make impact semantics visible, for example:

- what future unpublished operations may change;
- what historical/published state will remain unchanged;
- whether impact preview is available;
- effective date;
- change reason.

Founder UX must not expose raw JSON as the primary editing experience. Domain-specific editors/forms should adapt the canonical domain contract.

## Workforce Seed Domain

Workforce is the first approved domain expected to materialize Policy Center behavior.

Candidate Workforce policies already identified by the approved/proposed Workforce architecture include:

- PA baseline responsibilities/quantity;
- Shift Template time window;
- split-shift allowance;
- Path/capability TE coverage expectations;
- service-level expectations;
- demand merge/share rules;
- capacity/concurrency thresholds;
- fallback/degraded-service rules;
- escalation thresholds.

Current evening PA policy:

```text
17:30-21:00
splitAllowed = false
```

is classified as `POLICY`, not `INVARIANT`.

Manager assignment of a named PA/TE to a week/month is `OPERATIONAL_DECISION`, not Policy Center state.

The existing Workforce foundation review remains responsible for approving exact Workforce policy keys, payloads, service-level vocabulary, resolution/composition rules, and override semantics before runtime implementation.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

Policy Center owns only shared policy-governance concepts that are explicitly implemented as platform state. Owning domains retain semantic authority over their policy payloads and decisions.

Canonical policy/version IDs are Core IDs. Domain policy keys are stable contract identifiers, not canonical entity IDs by themselves.

### F2. Access Control, Actor Context, and Trust Zone

Founder/control-plane only for management. Server authorization is mandatory. Domain permissions remain authoritative.

### F3. Lifecycle and Time

Policy versions are effective-dated and historical. The approved conceptual lifecycle is Draft -> Scheduled -> Active -> Superseded. Record time and effective time are distinct.

### F4. Mutation Safety, Idempotency, and Concurrency

Implementation must prevent concurrent activation/scheduling from producing multiple contradictory Active versions for the same logical policy stream/time where the owning domain requires uniqueness.

Version creation/schedule/activation commands must define stale-write and idempotency behavior before runtime implementation.

### F5. Audit and Change Provenance

All material policy lifecycle mutations are privileged and auditable. Historical version state remains reconstructable independently of audit presentation.

### F6. Policy, Configuration, and Decision Ownership

This feature establishes the classification contract `INVARIANT | POLICY | OPERATIONAL_DECISION | DEPLOYMENT_CONFIG` and the shared Founder policy-governance surface.

### F7. Errors, Observability, and Operational Failure

Policy operations must use stable errors for invalid lifecycle transition, validation failure, stale version, scheduling conflict, forbidden target/scope, and unavailable domain validation/preview dependency.

No raw domain/database errors are returned to clients.

## Acceptance Criteria

- Future feature specs classify relevant decisions as Invariant, Policy, Operational Decision, or Deployment Config.
- A domain policy is never interpreted by a generic Policy Center rules DSL.
- Domain modules own payload validation, resolution, and composition.
- Policy versions retain effective-dated history; Active historical state is not overwritten in place.
- Protected policy operations use canonical Access Control and audit.
- Workforce can act as the first domain integration without requiring Membership/Open Studio/Piner policy runtime at the same time.
- Implementation can begin domain-by-domain rather than requiring one universal policy migration.
- Existing production behavior is unchanged until a specific runtime Policy Center/domain-policy implementation is separately approved and deployed.

## Non-goals

- generic rules engine;
- workflow engine;
- arbitrary no-code `if/then` automation;
- generic approval engine;
- feature-flag system;
- deployment/secrets editor;
- Manager scheduling/assignment UI;
- storing every application setting as a policy;
- universal target inheritance/override precedence;
- retroactively rewriting historical decisions when a policy changes.

## Related

- `../../platform-foundations.md`
- `tos-access-control.md`
- `../proposals/workforce-foundations-review.md`
- `../proposals/workforce-scheduling.md`
- `../../adr/0016-policy-center-domain-owned-policy-governance.md`
