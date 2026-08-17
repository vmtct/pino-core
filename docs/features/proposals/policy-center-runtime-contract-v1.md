---
title: Policy Center Runtime Contract v1
spec_status: PROPOSED
implementation_status: NOT_STARTED
ux_review_status: FOUNDER_ACCEPTED
technical_review_status: READY_WITH_PREREQUISITES
canonical_repo: pino-core
authority: Technical realization proposal under the approved Founder Policy Center contract
surfaces:
  - pino-team-os
related_features:
  - docs/features/approved/policy-center.md
  - docs/features/approved/tos-access-control.md
  - docs/features/proposals/policy-center-runtime-technical-readiness.md
  - docs/features/proposals/center-identity-foundation.md
related_adrs:
  - docs/adr/0016-policy-center-domain-owned-policy-governance.md
  - docs/adr/0017-policy-center-effective-time-and-d1-write-boundary.md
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

Technical-readiness refinements are normative where this document previously left an implementation ambiguity. In particular, ADR 0017 governs stored publication state, effective-state derivation, and D1 write-boundary semantics.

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
- targetIdentityKey: string
- revision: integer
- createdAt
- createdByUserId
```

Logical uniqueness:

```text
(domain, policyKey, targetType, targetIdentityKey)
```

`targetIdentityKey` is a persistence/indexing normalization so GLOBAL/null targets cannot create duplicate streams under SQLite null-uniqueness semantics. It is not a second domain identity. For a concrete target it corresponds to the canonical target ID; for an approved null target such as GLOBAL it uses a stable normalized sentinel.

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
- publicationState: DRAFT | PUBLISHED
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

Founder-facing effective state is derived at a supplied time:

```text
DRAFT       = publicationState DRAFT
SCHEDULED   = PUBLISHED and effectiveFrom > effectiveAt
ACTIVE      = PUBLISHED and effectiveFrom <= effectiveAt < effectiveUntil (or no end)
SUPERSEDED  = PUBLISHED and effectiveUntil <= effectiveAt
```

Notes:

- `payloadJson` is storage, not interpretation. The owning domain adapter must decode and validate it.
- `payloadContractVersion` allows a domain policy payload contract to evolve without silently reinterpreting historical payloads.
- `basedOnVersionId` records the version cloned/reviewed when the draft was created. It is not a generic inheritance relationship.
- `effectiveFrom/effectiveUntil` describe business-effective time, not row creation time.
- once a version is published, its payload/change reason/effective start are immutable; only system-owned interval metadata on the prior latest published version may be closed when a later version is published.
- runtime resolution never depends on a cron job mutating SCHEDULED -> ACTIVE -> SUPERSEDED status flags.

## 3. Version stream semantics

The accepted UX may display a stream such as:

```text
v2 SUPERSEDED
  -> v3 ACTIVE
  -> v4 SCHEDULED
  -> v5 DRAFT
```

v1 rules:

1. Version numbers are monotonic within a Policy Stream.
2. One stream may have zero or more published versions and at most one mutable Draft at a time.
3. A new Draft is based on the latest logical version, which may currently display as Active or Scheduled.
4. Publishing a Draft never mutates payloads of older versions.
5. Published effective times form one non-overlapping chronological sequence.
6. V1 publication appends the effective timeline: the new `effectiveFrom` must be strictly later than the latest already-published version's `effectiveFrom`.
7. Publishing a new version atomically sets the prior latest published version's `effectiveUntil` to the new `effectiveFrom`.
8. Two published versions of the same stream must not govern the same effective instant.
9. Historical versions that were ever effective are never hard-deleted.
10. V1 does not implement generic cancellation, rollback, or middle-of-timeline insertion. Those semantics require a later explicit contract.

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

Current / Upcoming / History presentation is derived from effective intervals relative to the presentation time. A delayed scheduler or missing housekeeping process must not change the resolver result.

## 5. Domain policy registry contract

Each policy-capable domain registers explicit definitions in code.

Conceptual interface:

```text
PolicyDefinition<TPayload, TPreview> {
  domain
  policyKey
  payloadContractVersion
  supportedTargetTypes
  managePermission
  viewPermission?

  validateTarget(target, context)
  decodeAndValidatePayload(rawPayload, contractVersion)
  summarizePayload(payload)
  resolveEffective(context, repository)
  previewChange?(draft, context)
  provenanceRequirements?()
}
```

If no separately approved `viewPermission` exists, Policy Center reads default to `managePermission`; implementation must not invent a new permission key from an example in a non-registry document.

The exact TypeScript API may vary, but these responsibilities must remain domain-owned.

Policy Center may list registry metadata for discovery, but it must not derive domain semantics from arbitrary database rows.

## 6. Workforce seed definitions

Runtime v1 should integrate only the Workforce policy keys that are separately approved by Workforce architecture.

The first implementation candidate remains:

```text
domain: WORKFORCE
policyKey: PA_EVENING_SHIFT
target: CENTER
payload:
  startLocalTime
  endLocalTime
  splitAllowed
```

The Founder-confirmed current value is:

```text
17:30-21:00
splitAllowed = false
```

This is a policy value, not an invariant.

The adapter is blocked until a canonical Center identity/timezone source exists. It must not use the label `Cần Thơ` or another display string as target identity. The companion `Canonical Center Identity Foundation` proposal defines the minimum prerequisite.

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

`publishPolicyVersion` is the canonical backend command. UX may label it `Schedule version` when the derived effective state is future/Scheduled.

A human-facing `activate now` endpoint is not required in v1; immediate publication is permitted only if it still satisfies the chronological append rule for the stream.

## 8. Access Control

Every policy operation derives actor identity from the canonical authenticated User context; callers never supply an authoritative `actorUserId`.

The domain Policy Definition declares its approved permission key(s).

For Workforce integrated v1, the approved Access registry currently contains:

```text
workforce.policy.manage
```

with the approved constraint:

```text
workforce.policy.manage @ GLOBAL
```

Therefore Policy Center v1 uses that permission for both protected Workforce policy reads and mutations. `workforce.policy.view` may be introduced later only through an explicit Access Control contract change; it is not silently added by Policy Center implementation.

Server-side authorization occurs immediately before protected read/write execution at the canonical application/service boundary. Access Control runtime is a prerequisite; Policy Center must not invent temporary username/bearer/admin bypasses.

Explicit deny cases include:

- unauthenticated actor;
- unknown/unprovisioned User;
- suspended User;
- missing approved domain policy permission;
- invalid permission scope;
- invalid target relationship;
- direct payload that fails domain validation;
- stale revision;
- contradictory publication chronology/effective schedule.

## 9. Mutation safety and D1 concurrency

ADR 0003 defines D1 `batch()` as the atomic write boundary. Policy commands must prepare a finite statement set and commit it once.

Application/domain code may perform immediately-before-write pure/read-oriented checks such as authorization, definition lookup, payload decoding/validation, preliminary target validation, and request fingerprinting. These checks are not the final concurrency guard.

Any fact that can become false under concurrent writes must be asserted again by conditional SQL, constraints, revision predicates, or equivalent database guards inside the single atomic batch.

### Draft creation

Atomic batch must enforce/commit:

- command idempotency reservation/guard;
- expected stream revision when supplied;
- logical stream uniqueness;
- base version belongs to stream when supplied;
- at most one mutable Draft per stream;
- next version number uniqueness;
- Policy Stream insert when this is the first version, if needed;
- Draft version insert;
- stream revision increment;
- privileged audit event;
- completed command result reference.

### Draft update

Atomic batch must enforce/commit:

- command idempotency reservation/guard;
- target version is still `DRAFT`;
- `expectedVersionRevision` matches;
- update Draft payload/reason + revision;
- audit;
- completed command result reference.

Payload validation occurs in the domain adapter immediately before the batch; the SQL mutation predicate must still prevent stale/non-Draft writes.

Published versions are immutable through this command.

### Publish

Atomic batch must enforce/commit:

- command idempotency reservation/guard;
- target version is still `DRAFT`;
- expected stream/version revisions match;
- publication `effectiveFrom` is strictly later than the latest published `effectiveFrom`;
- set Draft to `PUBLISHED` with immutable effective start/publisher metadata;
- close the prior latest published version's `effectiveUntil` to the new effective start where applicable;
- update stream revision;
- audit `POLICY_VERSION_PUBLISHED`;
- complete command result reference.

If a required guard cannot be represented safely in the finite D1 statement set, implementation stops for architecture review rather than using an unsafe JavaScript read/check/write race.

## 10. Idempotency

Privileged create/update/publish commands are retry-prone across browser/TOS/Core boundaries.

v1 requires a command-level idempotency key (`commandId`) for policy mutations.

Semantics:

- command identity uniqueness is `(actorUserId, commandType, commandId)`;
- same completed command identity + equivalent request fingerprint returns the original successful result;
- same command identity reused with materially different request returns `POLICY_IDEMPOTENCY_CONFLICT`;
- a first execution reserves command identity inside the same atomic batch as mutation/audit/result completion;
- if concurrent identical first attempts race, database uniqueness selects one winner; the loser re-reads the completed receipt and returns it only if the fingerprint matches;
- failed correctness guards abort the entire batch, so no success receipt or audit survives without canonical mutation;
- receipts must not contain secrets/raw sensitive payloads unnecessarily;
- receipt retention may be bounded by implementation policy, but long enough to cover normal retry windows.

Implementation may use shared persistence primitives where justified rather than creating a universal workflow/idempotency platform for unrelated domains.

## 11. Audit events

Minimum correctness audit concepts for v1 mutations:

```text
POLICY_VERSION_DRAFT_CREATED
POLICY_VERSION_DRAFT_UPDATED
POLICY_VERSION_PUBLISHED
```

Because effective state is derived, `POLICY_VERSION_BECAME_ACTIVE` and `POLICY_VERSION_SUPERSEDED` are not required source-of-truth mutation events. A later housekeeping/notification process may emit derived lifecycle observation events, but runtime correctness must not depend on them.

Audit metadata should include:

- actor/system actor where relevant;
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
- authorize using the domain's approved read permission (for Workforce v1, `workforce.policy.manage @ GLOBAL`);
- invoke the owning domain adapter;
- clearly mark result as advisory/non-committing;
- never mutate canonical operational records;
- include the Draft revision used for the preview so TOS can identify stale preview output;
- if the domain has no meaningful preview implementation, return an explicit `POLICY_PREVIEW_NOT_AVAILABLE`, not an empty-impact claim.

## 14. D1 persistence proposal

Table names may follow repository conventions, but the minimum relational model is:

```text
policy_streams
- id PK
- domain
- policy_key
- target_type
- target_id nullable
- target_identity_key NOT NULL
- revision
- created_at
- created_by_user_id

policy_versions
- id PK
- policy_id FK
- version_number
- based_on_version_id nullable
- publication_state  -- DRAFT | PUBLISHED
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
- result_reference nullable
- created_at
- completed_at nullable
```

Required constraints/indexes should enforce as much as SQLite/D1 safely supports:

- unique `(domain, policy_key, target_type, target_identity_key)`;
- unique `(policy_id, version_number)`;
- unique partial index allowing at most one `DRAFT` per `policy_id`;
- unique `(actor_user_id, command_type, command_id)`;
- CHECK constraints for publication state and other bounded storage values;
- indexed lookup by domain/policy key/target;
- indexed published effective-time/version history lookup;
- foreign-key integrity where repository conventions support it.

Cross-row chronological publication guards still require conditional SQL/constraint strategy in the atomic write boundary; a simple unique index alone does not express all temporal correctness.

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

These extend the existing centralized pino-core error registry/DomainError pattern. Public/TOS responses must not leak raw D1/domain exceptions.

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

## 17. Implementation prerequisites and slices

Two prerequisites are explicit:

```text
Prerequisite A  Access Control runtime foundation
Prerequisite B  Canonical Center identity foundation
```

Then Policy Center implementation should be incremental:

```text
Slice 1  Policy registry + typed domain definition contract
Slice 2  Policy Stream/Version persistence + migration
Slice 3  Query/history/effective resolver
Slice 4  Draft create/update + idempotency/concurrency/audit
Slice 5  Publish/effective interval logic
Slice 6  Workforce PA_EVENING_SHIFT @ CENTER adapter
Slice 7  Impact Preview for PA_EVENING_SHIFT
Slice 8  TOS accepted prototype -> real Core queries/mutations
Slice 9  independent spec/code/test audit
Slice 10 local integrated verification -> staging where needed -> production
```

Do not implement all candidate Workforce policies in Slice 6.

Generic internal Policy kernel work must not expose an interim unauthenticated Founder API while Access Control is absent.

## 18. Test contract

Minimum automated coverage:

- one stream receives monotonic versions;
- duplicate logical stream is rejected/reused deterministically, including GLOBAL/null target normalization;
- published payload cannot be edited in place;
- one Draft mutable at a time;
- Draft can be based on a future/Scheduled published version;
- Current/Upcoming/History derive correctly by effective time;
- delayed/missing activation housekeeping does not change effective resolution result;
- new publication must append after latest published effective start;
- publishing closes the prior latest interval atomically;
- contradictory/stale publication is rejected;
- stale stream/version revision is rejected;
- repeated identical commandId returns original result;
- commandId reused for different request is rejected;
- concurrent identical first attempts create one canonical mutation/audit result;
- unknown/suspended/out-of-scope User denied after Access runtime exists;
- Workforce policy access requires approved `workforce.policy.manage @ GLOBAL` in v1;
- domain payload validator is always invoked server-side;
- invalid/noncanonical Center target is rejected after Center identity exists;
- preview never mutates operational state;
- audit + mutation + command receipt remain atomic where required;
- historical policyVersionId remains resolvable after supersession.

## 19. Platform Foundations review

### F1 Authority & Identity

Policy Center owns Policy Stream/Version governance identity. Domains own policy semantics. UUIDv7/opaque Core IDs remain canonical. Concrete target IDs must resolve through canonical target owners; Center-targeted Workforce policy is blocked until canonical Center identity exists.

### F2 Access & Trust

Canonical User context only. Approved domain permission/scope contracts. Default deny. No client-supplied actor authority and no interim Policy Center auth bypass.

### F3 Lifecycle & Time

Record time and effective time are separate. Persist `DRAFT | PUBLISHED`; derive Scheduled/Active/Superseded from effective intervals. Resolver uses effective time as canonical truth.

### F4 Mutation Safety

Optimistic revisions + SQL/constraint guards inside one D1 atomic batch + command idempotency. No JavaScript read/check/write race as final concurrency guard.

### F5 Audit

Every privileged policy mutation is audited. State + required audit + command result receipt are atomic.

### F6 Policy Ownership

Only `POLICY` decisions enter this runtime. Domains register typed definitions. No generic rules engine.

### F7 Errors & Operations

Stable policy errors, structured internal observability, redacted public failures, explicit preview-unavailable semantics.

## 20. Decisions intentionally deferred

The runtime contract does not approve:

- generic policy cancellation/rollback workflow;
- middle-of-timeline insertion/rescheduling semantics;
- generic approval workflow;
- generic rule expression language;
- universal target precedence/inheritance;
- arbitrary JSON form generation;
- multi-center policy inheritance;
- bulk policy editing;
- production activation scheduler as a correctness dependency;
- Membership/Open Studio/Piner policy schemas;
- a separate `workforce.policy.view` permission without an Access Control contract change.

Those should be added only when a concrete domain need appears.

## Readiness gate before Codex runtime implementation

Technical review status is `READY_WITH_PREREQUISITES`.

Confirmed ready:

1. the contract does not contradict approved Policy Center governance after ADR 0017 refinement;
2. `PA_EVENING_SHIFT` is a safe first narrow Workforce policy after Center identity and Access prerequisites;
3. D1 finite-batch transaction/concurrency mechanics fit existing persistence architecture;
4. effective-time resolver semantics are testable without exact scheduler timing;
5. command idempotency can be introduced as a scoped mutation primitive rather than a generic workflow framework.

Explicit prerequisites:

- Access Control runtime must be implemented before protected Policy Center TOS endpoints;
- canonical Center identity must be implemented before the Workforce CENTER-target adapter;
- Workforce v1 reads/writes use the approved `workforce.policy.manage @ GLOBAL` permission unless Access Control is separately extended.

Runtime implementation remains `NOT_STARTED` until implementation work is explicitly launched. Production remains unchanged.
