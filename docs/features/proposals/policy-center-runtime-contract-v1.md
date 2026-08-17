---
title: Policy Center Runtime Contract v1
spec_status: PROPOSED
implementation_status: NOT_STARTED
ux_review_status: FOUNDER_ACCEPTED
canonical_repo: pino-core
authority: Technical realization proposal under the approved Founder Policy Center contract
surfaces:
  - pino-team-os
related_features:
  - docs/features/approved/policy-center.md
  - docs/features/approved/tos-access-control.md
related_adrs:
  - docs/adr/0016-policy-center-domain-owned-policy-governance.md
---

# Policy Center Runtime Contract v1

## Purpose

Translate the approved Policy Center architecture and accepted Founder UX into a concrete canonical runtime contract that Codex can implement without inventing policy semantics.

This document is technical design only. It does not start runtime implementation, create D1 migrations, or change production behavior.

The accepted Founder UX is treated as an input constraint:

```text
Policy Catalog
  -> Domain
  -> Current | Upcoming | History
  -> Policy stream
  -> Create next version
  -> Draft comparison
  -> Impact Preview
  -> Publish for an effective time
```

The canonical runtime must support that flow while preserving domain ownership, effective-time history, Access Control, audit, idempotency, and concurrency safety.

## 1. Runtime ownership

Policy Center owns shared governance mechanics only:

- canonical Policy Stream identity;
- canonical Policy Version identity;
- version numbering;
- draft/publish lifecycle metadata;
- effective-time history;
- shared optimistic concurrency metadata;
- shared mutation idempotency boundary for privileged policy commands;
- shared audit integration;
- domain registry/discovery contract.

The owning domain owns:

- which `policyKey` values exist;
- payload type and validation;
- supported target types;
- target validity;
- composition/resolution semantics;
- Founder-readable summary/editor semantics;
- Impact Preview semantics;
- downstream provenance requirements.

Policy Center must never execute arbitrary rules from generic JSON.

## 2. Canonical aggregates

### 2.1 Policy Stream

A Policy Stream is the stable identity for one logical policy over time.

Conceptual shape:

```text
PolicyStream
- id: PolicyId
- domain: PolicyDomain
- policyKey: PolicyKey
- targetType: PolicyTargetType
- targetId: CanonicalId | null
- revision: integer
- createdAt
- createdByUserId
```

Logical uniqueness:

```text
(domain, policyKey, targetType, targetId)
```

`targetId = null` is valid only for target types explicitly defined by the owning domain, e.g. `GLOBAL`.

A Policy Stream is not a rules container. It only identifies the history line for a domain-owned policy.

### 2.2 Policy Version

Conceptual shape:

```text
PolicyVersion
- id: PolicyVersionId
- policyId: PolicyId
- versionNumber: integer
- basedOnVersionId: PolicyVersionId | null
- lifecycleStatus: DRAFT | SCHEDULED | ACTIVE | SUPERSEDED
- payloadJson: string
- payloadContractVersion: integer
- effectiveFrom: instant | null
- effectiveUntil: instant | null
- revision: integer
- changeReason: string
- createdAt
- createdByUserId
- updatedAt
- publishedAt: instant | null
- publishedByUserId: UserId | null
```

Notes:

- `payloadJson` is storage, not interpretation. The owning domain adapter must decode and validate it.
- `payloadContractVersion` allows a domain policy payload contract to evolve without silently reinterpreting historical payloads.
- `basedOnVersionId` records the version cloned/reviewed when the draft was created. It is not a generic inheritance relationship.
- `effectiveFrom/effectiveUntil` describe business-effective time, not row creation time.
- once a version is published, its payload/change reason/effective start are immutable except for system-owned lifecycle metadata required to close the prior effective interval.

## 3. Version stream semantics

The accepted UX requires a stream such as:

```text
v2 SUPERSEDED
  -> v3 ACTIVE
  -> v4 SCHEDULED
  -> v5 DRAFT
```

v1 rules:

1. Version numbers are monotonic within a Policy Stream.
2. One stream may have one Active version, zero or more future Scheduled versions, and at most one mutable Draft at a time.
3. A new Draft is based on the latest logical version, which may be Active or Scheduled.
4. Publishing a Draft never mutates payloads of older versions.
5. Scheduled effective times must form a non-contradictory chronological sequence.
6. Two published versions of the same stream must not govern the same effective instant.
7. Historical versions that were ever effective are never hard-deleted.
8. v1 does not require a generic cancellation workflow. Draft abandonment/cancellation semantics remain out of scope until separately approved.

## 4. Effective-time resolution

Business behavior must not depend on a cron job firing at an exact second.

Canonical resolver input:

```text
resolveEffectivePolicy({
  domain,
  policyKey,
  target,
  effectiveAt
})
```

Resolution must:

1. ask the owning domain definition how the requested policy/target is valid and how any relevant streams compose;
2. select the published version whose effective interval contains `effectiveAt`;
3. decode the payload through the domain adapter using `payloadContractVersion`;
4. return canonical provenance including `policyId` and `policyVersionId`.

Lifecycle labels may be reconciled asynchronously or lazily for presentation, but runtime resolution uses effective timestamps as canonical truth.

This prevents a delayed scheduler from making PINO operate under the wrong policy.

## 5. Domain policy registry contract

Each policy-capable domain registers explicit definitions in code.

Conceptual interface:

```text
PolicyDefinition<TPayload, TPreview> {
  domain
  policyKey
  payloadContractVersion
  supportedTargetTypes
  viewPermission
  managePermission

  validateTarget(target, context)
  decodeAndValidatePayload(rawPayload, contractVersion)
  summarizePayload(payload)
  resolveEffective(context, repository)
  previewChange?(draft, context)
  provenanceRequirements?()
}
```

The exact TypeScript API may vary, but these responsibilities must remain domain-owned.

Policy Center may list registry metadata for discovery, but it must not derive domain semantics from arbitrary database rows.

## 6. Workforce seed definitions

Runtime v1 should integrate only the Workforce policy keys that are separately approved by Workforce architecture.

The first implementation candidate is:

```text
domain: WORKFORCE
policyKey: PA_EVENING_SHIFT
target: CENTER
payload:
  startLocalTime
  endLocalTime
  splitAllowed
```

The currently discussed `17:30-21:00 / splitAllowed=false` is a policy value, not an invariant.

Other Workforce candidates remain gated by their own exact payload/resolution approval:

- PA operating baseline;
- TE coverage expectations;
- TE sharing/merge rules;
- service-level expectations;
- capacity/concurrency thresholds;
- fallback/degraded-service rules;
- escalation thresholds.

Do not create generic schemas for those before Workforce approves their concrete semantics.

## 7. Application/service API contract

TOS is an application surface. Canonical writes occur through pino-core.

Founder/control-plane query capabilities:

```text
listPolicyDomains()
listPolicyStreams(domain)
getPolicyStream(policyId)
getPolicyVersion(policyVersionId)
getPolicyHistory(policyId)
previewPolicyDraft(policyVersionId, previewContext)
```

Privileged command capabilities:

```text
createPolicyDraft({
  domain,
  policyKey,
  target,
  basedOnVersionId?,
  payload,
  changeReason,
  commandId,
  expectedStreamRevision?
})

updatePolicyDraft({
  policyVersionId,
  payload,
  changeReason,
  expectedVersionRevision,
  commandId
})

publishPolicyVersion({
  policyVersionId,
  effectiveFrom,
  expectedVersionRevision,
  expectedStreamRevision,
  commandId
})
```

`publishPolicyVersion` is the canonical backend command. UX may label it `Schedule version` when `effectiveFrom` is in the future.

A human-facing `activate now` endpoint is not required in v1; immediate effectiveness can be represented by publishing for the current effective time if the domain permits it.

## 8. Access Control

Every policy operation derives actor identity from the canonical authenticated User context; callers never supply an authoritative `actorUserId`.

The domain Policy Definition declares its view/manage permission keys.

For Workforce v1:

```text
workforce.policy.view
workforce.policy.manage
```

Current approved constraint remains:

```text
workforce.policy.manage @ GLOBAL
```

Server-side authorization occurs before privileged read/write execution and again within the protected application/service boundary where necessary to prevent bypass.

Explicit deny cases include:

- unauthenticated actor;
- unknown/unprovisioned User;
- suspended User;
- missing domain policy permission;
- invalid permission scope;
- invalid target relationship;
- direct payload that fails domain validation;
- stale revision;
- contradictory effective schedule.

## 9. Mutation safety and concurrency

### Draft creation

Within one transaction:

- authorize;
- resolve/validate Policy Definition;
- validate target;
- validate base version belongs to the stream;
- validate payload;
- verify expected stream revision when supplied;
- ensure no conflicting mutable Draft exists;
- allocate the next version number;
- insert Policy Stream when this is the first version;
- insert Draft version;
- increment stream revision;
- append privileged audit event;
- persist command receipt/idempotency result.

### Draft update

Within one transaction:

- authorize;
- require lifecycle `DRAFT`;
- compare `expectedVersionRevision`;
- validate payload through domain;
- update Draft payload/reason + revision;
- audit;
- persist command receipt.

Published versions are immutable through this command.

### Publish

Within one transaction:

- authorize;
- require lifecycle `DRAFT`;
- compare expected stream/version revisions;
- re-run payload + target validation inside the transaction boundary;
- validate effective-time ordering against all published versions of the stream;
- set `effectiveFrom`;
- transition to `SCHEDULED` or `ACTIVE` as appropriate for record presentation;
- update stream revision;
- audit the publication;
- persist command receipt.

If publication becomes effective immediately, closing the previous Active interval and related audit provenance must be atomic with publication.

## 10. Idempotency

Privileged create/update/publish commands are retry-prone across browser/TOS/Core boundaries.

v1 therefore requires a command-level idempotency key (`commandId`) for policy mutations.

Semantics:

- same actor + command type + `commandId` + equivalent request returns the original successful result;
- same key reused with materially different request returns a stable idempotency conflict;
- receipts must not contain secrets/raw sensitive payloads unnecessarily;
- receipt retention may be bounded by implementation policy, but long enough to cover normal retry windows.

Implementation may use existing/shared persistence infrastructure where available rather than creating a universal idempotency platform for unrelated domains.

## 11. Audit events

Minimum stable event concepts:

```text
POLICY_VERSION_DRAFT_CREATED
POLICY_VERSION_DRAFT_UPDATED
POLICY_VERSION_PUBLISHED
POLICY_VERSION_BECAME_ACTIVE
POLICY_VERSION_SUPERSEDED
```

For a future-effective publication, `POLICY_VERSION_PUBLISHED` records the Founder decision. When effective time arrives, `POLICY_VERSION_BECAME_ACTIVE` may use an explicit system actor. The replaced version receives `POLICY_VERSION_SUPERSEDED` when its effective interval closes.

Audit metadata should include:

- actor/system actor;
- policyId;
- policyVersionId;
- domain + policyKey;
- target;
- version number;
- effectiveFrom/effectiveUntil where applicable;
- change reason;
- commandId/correlation identifier where safe;
- prior/new version references where applicable.

Domain-specific events may additionally be emitted when the domain needs a stable contract, but must not replace the canonical policy lifecycle audit.

## 12. Provenance into downstream decisions

Policy changes are only explainable if downstream domain records preserve which policy version governed them.

The owning domain decides where provenance is mandatory.

For Workforce candidates, future records such as Coverage Demand or published planning decisions should retain relevant `policyVersionId` references when those policies materially generated or constrained the result.

Do not store only a copied policy value when the original version identity is needed for historical explainability.

## 13. Impact Preview contract

Impact Preview is a read/computation operation over a Draft and a bounded context.

Conceptually:

```text
previewPolicyDraft({
  policyVersionId,
  horizon?,
  context?
})
```

Rules:

- preview only a valid Draft;
- authorize policy view/manage as defined by the domain;
- invoke the owning domain adapter;
- clearly mark result as advisory/non-committing;
- never mutate canonical operational records;
- include the Draft revision used for the preview so TOS can identify stale preview output;
- if the domain has no meaningful preview implementation, return an explicit `PREVIEW_NOT_AVAILABLE`, not an empty-impact claim.

## 14. D1 persistence proposal

Table names are implementation-level and may be adjusted to repository conventions, but the minimum relational model is:

```text
policy_streams
- id PK
- domain
- policy_key
- target_type
- target_id nullable
- revision
- created_at
- created_by_user_id

policy_versions
- id PK
- policy_id FK
- version_number
- based_on_version_id nullable
- lifecycle_status
- payload_json
- payload_contract_version
- effective_from nullable
- effective_until nullable
- revision
- change_reason
- created_at
- created_by_user_id
- updated_at
- published_at nullable
- published_by_user_id nullable

policy_command_receipts
- id PK
- actor_user_id
- command_type
- command_id
- request_fingerprint
- result_reference
- created_at
```

Required database constraints/indexes should enforce as much as SQLite/D1 safely supports:

- unique logical Policy Stream identity;
- unique `(policy_id, version_number)`;
- command idempotency uniqueness by actor/command/key;
- indexed lookup by domain/policy key/target;
- indexed effective-time/version history lookup;
- foreign-key integrity where repository conventions support it.

Cross-row effective interval conflicts still require transaction-level domain checks; do not assume a simple unique index can enforce temporal correctness.

## 15. Stable errors

At minimum:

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

Public/TOS responses must not leak raw D1/domain exceptions.

## 16. Observability

Each privileged command should carry a correlation ID and structured internal log context:

- actor User ID;
- command type;
- policy/domain/key identifiers;
- target type/id;
- result/error code;
- latency;
- commandId fingerprint/reference, without exposing sensitive payload values.

Preview failures should be distinguishable from mutation failures.

## 17. Implementation slices

Implementation should be incremental:

```text
Slice 1  Policy registry + typed domain definition contract
Slice 2  Policy Stream/Version persistence + migration
Slice 3  Query/history/effective resolver
Slice 4  Draft create/update + idempotency/concurrency/audit
Slice 5  Publish/effective-time transitions
Slice 6  Workforce PA_EVENING_SHIFT adapter
Slice 7  Impact Preview for PA_EVENING_SHIFT
Slice 8  TOS prototype -> real Core queries/mutations
Slice 9  independent spec/code/test audit
Slice 10 staging/local-integrated verification before production
```

Do not implement all candidate Workforce policies in Slice 6.

## 18. Test contract

Minimum automated coverage:

- one stream receives monotonic versions;
- duplicate logical stream is rejected/reused deterministically;
- Active version cannot be edited in place;
- one Draft mutable at a time;
- Draft can be based on a Scheduled version;
- scheduled versions resolve by effective time correctly;
- delayed activation housekeeping does not change effective resolution result;
- contradictory effective intervals are rejected;
- stale stream/version revision is rejected;
- repeated identical commandId returns original result;
- commandId reused for different request is rejected;
- unknown/suspended/out-of-scope User denied;
- Workforce policy manage requires approved scope;
- domain payload validator is always invoked server-side;
- preview never mutates operational state;
- audit + mutation remain atomic where required;
- historical policyVersionId remains resolvable after supersession.

## 19. Platform Foundations review

### F1 Authority & Identity

Policy Center owns Policy Stream/Version governance identity. Domains own policy semantics. UUIDv7/opaque Core IDs remain canonical.

### F2 Access & Trust

Canonical User context only. Domain permission/scope contracts. Default deny. No client-supplied actor authority.

### F3 Lifecycle & Time

Record time and effective time are separate. Resolver uses effective time as canonical truth. Lifecycle labels support governance/presentation.

### F4 Mutation Safety

Optimistic revisions + transaction checks + command idempotency. No read/check/write race outside the protected transaction boundary.

### F5 Audit

Every privileged policy mutation is audited. State + required audit are atomic.

### F6 Policy Ownership

Only `POLICY` decisions enter this runtime. Domains register typed definitions. No generic rules engine.

### F7 Errors & Operations

Stable policy errors, structured internal observability, redacted public failures, explicit preview-unavailable semantics.

## 20. Decisions intentionally deferred

The runtime contract does not yet approve:

- generic policy cancellation/rollback workflow;
- generic approval workflow;
- generic rule expression language;
- universal target precedence/inheritance;
- arbitrary JSON form generation;
- multi-center policy inheritance;
- bulk policy editing;
- production activation scheduler mechanism;
- Membership/Open Studio/Piner policy schemas.

Those should be added only when a concrete domain need appears.

## Readiness gate before Codex runtime implementation

This proposal may become implementation authority only after technical review confirms:

1. it does not contradict the approved Policy Center/Access contracts;
2. Workforce `PA_EVENING_SHIFT` is a safe first concrete policy key;
3. D1 transaction/concurrency mechanics are feasible within current persistence architecture;
4. effective-time resolver semantics are testable without exact scheduler timing;
5. command idempotency can be introduced without prematurely creating a global workflow framework.

Until that gate is closed, runtime implementation remains `NOT_STARTED`.
