---
title: Pinoria Starter Onboarding Ceremony
document_type: FEATURE_SPEC
feature_id: pinoria-starter-onboarding-ceremony
feature_kind: PRODUCT_CAPABILITY
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved interactive prototype and scope 2026-10-01
surfaces: pino-core, pino-team-os
---

# Pinoria Starter Onboarding Ceremony

Status: **APPROVED**  
Feature-Code: **PNR-ONB**  
Feature-Id: **pinoria-starter-onboarding-ceremony**  
Domain: **PINORIA**

## Outcome

Give a present Student or Staff member one explicit starter-character ceremony. BO grants the recipient one ceremony attempt, TOS selects an exact ACTIVE Starter Set, and the existing PINORIA_HOUSE runtime previews/reveals the same selection.

## Canonical ownership

- PinoriaSelf is the recipient identity for both Student and Staff.
- Ward Set remains the reusable bundle owned by PNR-WARD; PNR-ONB adds starter eligibility and exact-version selection.
- Recipient grant is durable one-time authority distinct from operator ACL.
- TV is presentation only. A committed ceremony remains canonical if TV is unavailable.

## Starter Set contract

An onboarding-enabled Set must be ACTIVE, contain ACTIVE members, include exactly one usable HEAD/HAIR, FACE, and OUTFIT, and have no duplicate equip slot. Other slot-bearing members are optional. WEBM is optional presentation media; layered rendering is the canonical fallback.

## Grant and rerun

A PinoriaSelf has at most one AVAILABLE onboarding grant. Successful commit consumes it. Explicit BO re-enable creates a new attempt and preserves history. A rerun keeps the existing Character identity and replaces slot-bearing loadout state with the newly selected Starter Set.

## Commit

Commit is exact-version and atomic: verify grant + presence + Set version; materialize Character if absent; grant all Set members; auto-equip slot-bearing members; consume grant; persist ceremony/audit; append ONBOARDING_CEREMONY presentation; emit presence reconciliation.

## First-presence cutover

First learner check-in establishes Person, PinoriaSelf, and presence without auto-provisioning a Character or requiring a preset. The ceremony becomes canonical first Character materialization. Existing learner Character/Ward paths remain compatibility-readable during transition.

## Access

- BO pinoria.onboarding.manage: GLOBAL or CENTER scope.
- TOS pinoria.onboarding.run: CENTER scope.
- Recipient ceremony grant never substitutes for operator ACL.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. Person and PinoriaSelf remain the canonical cross-role identity. PNR-ONB owns only ceremony eligibility, grant/session state, first Character materialization and starter allocation; it does not create Student- or Staff-specific Character authorities.

### F2. Access Control, Actor Context, and Trust Zone

COMPLETE. BO management uses pinoria.onboarding.manage at GLOBAL or CENTER scope, TOS execution uses pinoria.onboarding.run at CENTER scope, and recipient grant is separate from operator ACL. TV runtime authority remains PLT-TV and never inherits Staff browser authority.

### F3. Lifecycle and Time

COMPLETE. Grant AVAILABLE/CONSUMED/REVOKED, ceremony OPEN/COMMITTED/CANCELLED/EXPIRED, exact selected Set version, presence lifetime and TV presentation lifetime remain distinct. Rerun creates a new attempt instead of mutating prior history.

### F4. Mutation Safety, Idempotency, and Concurrency

COMPLETE. Ceremony commit is exact-version and atomic, one AVAILABLE grant per PinoriaSelf is database-enforced, retries converge through command receipts, and concurrent commit cannot duplicate Character, ownership or grant consumption.

### F5. Audit and Change Provenance

COMPLETE. Grant enable/revoke, starter binding and ceremony commit retain actor/time/attempt/Set-version/Character/presentation provenance. Prior attempts remain immutable historical evidence.

### F6. Policy, Configuration, and Decision Ownership

COMPLETE. Ward Set remains reusable PNR-WARD configuration; PNR-ONB adds an explicit starter-capability binding. WEBM is optional presentation media, not business authority. The one-time default and explicit rerun are product semantics rather than hidden policy inference.

### F7. Errors, Observability, and Operational Failure

COMPLETE. Missing grant, stale Set version, inactive catalog member, presence mismatch and unauthorized Center scope fail closed with stable domain errors. TV preview/reveal delivery is observable but non-authoritative: presentation failure never rolls back a committed ceremony.

## Explicit non-goals

No new Staff-specific character model, no separate onboarding TV type, no Production deploy from DEV, and no requirement for WEBM.
