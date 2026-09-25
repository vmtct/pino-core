---
title: Recurring Learning Commercial Operations
feature_id: recurring-learning-commercial-ops
feature_code: PLT-COMMERCIAL-OPS
feature_kind: EXPERIENCE_SLICE
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved operational slice directive on 2026-09-22
parent_feature: recurring-learning-commercial-spine
surfaces: pino-team-os
---

# Recurring Learning Commercial Operations

## Intent

Provide the canonical Back Office owner surface for PINO House recurring-learning commercial operations. Authorized managers can select a Student, create+activate a Subscription, place it into a compatible Running Class, observe canonical Service Unit balance, and create a normal renewal successor without moving commercial authority out of Core.

This is an experience slice over the implemented `PLT-COMMERCIAL` foundation. It owns presentation/workflow composition only. Subscription lifecycle, Service Unit accounting, renewal lineage, Enrollment validity/capacity, Attendance settlement, permissions, audit, and idempotency remain owned by existing Core contracts.

## V1 manager journey

1. Open `School -> Subscriptions` in BO.
2. Select a canonical Student, including deep-link from Student 360.
3. Submit Path, service start, weekly commitment, purchased units and optional commercial reference. Existing Core `POST subscriptions` creates and activates atomically with the PURCHASED Service Unit movement.
4. For an ACTIVE Subscription, choose a compatible active Running Class for the same Path and place Enrollment on an effective local date. Core enforces commitment/capacity.
5. Read effective Service Unit balance and current Enrollment from the canonical lifecycle projection. BO never decrements units; TOS Attendance settlement remains the consumption path.
6. Create a normal renewal successor from an existing Subscription. Early renewal does not supersede the predecessor or double entitlement.
7. Cancel Subscription or end Enrollment only through existing governed commands with explicit intent, reason and current version.

## Founder update — Product Plan derived registration placement

This update supersedes the V1 manual `weeklyCommitment` / `purchasedUnits` input for **new manager registrations**. Those values are now authoritative snapshots derived from the selected Product Plan in Core Billing.

For a new registration, BO must:

1. Select Student, active Path, payer Parent, Product Plan and contractual start date.
2. Derive the required recurring placement count from `ProductPlan.cadence`; the operator cannot type or override cadence or purchased units.
3. Render exactly `cadence` placement slots before confirmation. Every slot selects one pre-created `ACTIVE` Running Class for the same Path, and the same Running Class cannot fill two slots for the same Subscription.
4. Create the Bill + Subscription through canonical Billing sale authority, then immediately run canonical Enrollment `bulk-preflight` and `bulk-place` for the exact Subscription commitment. BO reports registration complete only after the bulk placement succeeds.
5. Preserve replay identity across the composed sale/placement attempt. If sale succeeds but authoritative placement loses a capacity/policy race, the Subscription remains truthful and visibly pending placement; BO retries placement against that same Subscription and never creates a second sale.
6. Never create a Running Class from the registration flow. Running Class inventory is managed separately by Delivery operations.

This is workflow composition, not a transfer of authority: Product Plan economics remain PLT-BILLING/Core authority; Running Class eligibility/capacity and Enrollment commitment remain PLT-DELIVERY/Core authority.

## Non-goals

Payment/invoice/refund/discount/price calculation; package catalog semantics; time-only extension; cross-Path carry; automatic schedule transfer; BO attendance/manual unit consumption; embedding writes in Student 360; new Core schema, permission, policy or commercial invariant.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP
tos:
  app_family: NONE
  entry_context: none
  footer_items: []
  theme: none
  primary_action: none
  capture_requirements: []
bo:
  sidebar_group: School
  subnavigation: Subscriptions
  primary_layout: SPLIT_VIEW
shared:
  permission_context: membership.subscription.view/manage plus canonical scope
  cross_domain_links: Students, Running Classes, TOS Attendance settlement
founder_layout_review: APPROVED
```

The existing reserved `School -> Subscriptions` slot becomes `/bo/subscriptions`. This preserves the approved BO grouped-sidebar model and does not change TOS navigation.

## Platform Foundations Review

### F1 Domain Authority and Canonical Identity

Core PLT-COMMERCIAL remains authority for Subscription, Service Unit movement, Enrollment, Pause and renewal. Team OS stores no commercial truth.

### F2 Access Control, Actor Context, and Trust Zone

BO entry requires `team.bo.access`; Core reads/writes enforce `membership.subscription.view/manage` with canonical scope/context. IDs and UI visibility grant nothing.

### F3 Lifecycle and Time

UI renders Core lifecycle unchanged. Enrollment effective dates remain Center-local; record timestamps remain UTC.

### F4 Mutation Safety, Idempotency, and Concurrency

Reuse existing Team BO facades and Core atomic/idempotent command boundaries; no client-side correctness race or balance mutation.

### F5 Audit and Change Provenance

Existing Core commercial audit events remain atomic with mutations; no Team shadow ledger.

### F6 Policy, Configuration, and Decision Ownership

Weekly commitment, units, class, dates and commercial reference are operator inputs. Renewal grace stays in its existing policy stream. No new policy.

### F7 Errors, Observability, and Operational Failure

Preserve Core structured errors and Team request-ID propagation. Failed commands retain operator context and never fabricate success.

## Acceptance criteria

- `/bo/subscriptions` is BO-host-only and appears under School.
- Student 360 remains read-only and deep-links to `/bo/subscriptions?studentId=<id>`.
- Create+activate, normal renewal, cancel, place Enrollment and end Enrollment call only existing canonical facades and refresh lifecycle after success.
- Placement options are active Running Classes matching the Subscription Path; Core still performs all authoritative validation.
- New Product Plan registrations render exactly `ProductPlan.cadence` distinct Running Class slots; BO does not accept free-form cadence/units for that flow.
- Registration completion requires canonical `bulk-preflight` + `bulk-place`; a post-sale placement failure is surfaced as pending placement and must not create a duplicate sale.
- No client-side Service Unit decrement exists; TOS Attendance settlement is reflected after refresh.
- Focused helper/presentation/host-boundary tests, typecheck and production build pass.
- A bounded cross-runtime staging golden journey proves BO create/place -> Core lifecycle -> TOS Attendance settlement -> reduced balance before any LIVE claim.
