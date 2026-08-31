---
title: Workforce Identity Foundation
document_type: FEATURE_SPEC
feature_id: workforce-identity-foundation
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
---

# Workforce Identity Foundation

## Intent and domain rules

Core is greenfield authority for native StaffMember identity/lifecycle. Workforce owns StaffMember; Access owns User and the optional unique link. Both use platform UUIDv7 IDs and either may exist independently. No legacy identifier, mapping, similarity, or Notion flow participates.

TOS requires ACTIVE User, explicit link to a real ACTIVE StaffMember, and an effective TOS/BOTH grant with valid scope/context. Founder has no bypass; bootstrap never creates StaffMember. BO remains independent through `team.bo.access`; `team.tos.access` does not exist. Scheduling remains out of scope.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
Workforce owns `StaffMember(id, displayLabel, status, createdAt, updatedAt)`. Access consumes typed proof and owns explicit linking. External authentication claims map only to User.

### F2. Access Control, Actor Context, and Trust Zone
Native create/lifecycle are protected BO operations. TOS proof is server-side and fail-closed. No public contract exists.

### F3. Lifecycle and Time
Lifecycle is `active|inactive`; timestamps are UTC. Hard delete and employment history are deferred.

### F4. Mutation Safety, Idempotency, and Concurrency
IDs are server-created. Access enforces unique links and transactional link/audit. No similarity fallback exists.

### F5. Audit and Change Provenance
Create/status/link emit stable audit events without PII. There is no source provenance.

### F6. Policy, Configuration, and Decision Ownership
Identity separation, explicit linking, ACTIVE proof and no Founder bypass are INVARIANT. Provisioning/linking are OPERATIONAL_DECISION. Cloudflare claims/bindings are DEPLOYMENT_CONFIG. No POLICY is introduced.

### F7. Errors, Observability, and Operational Failure
Not-found, inactive, conflict and forbidden outcomes fail closed; logs exclude PII and tokens.

## Acceptance Criteria
Tests prove native UUIDv7 identity, both optional sides, explicit-only linking, ACTIVE TOS proof, Founder normal semantics, boundaries, and fresh migrations.

## Non-goals
Notion/legacy migration, scheduling, payroll, leave, UI, deployment and production mutation.
