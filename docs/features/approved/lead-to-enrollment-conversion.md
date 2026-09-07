---
title: Lead to Enrollment Conversion
feature_id: lead-to-enrollment-conversion
feature_kind: EXPERIENCE_SLICE
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved Sales orchestration from canonical commercial intent to Ops-ready learner
surfaces: pino-core, pino-team-os
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0039-child-open-studio-and-toppi-acquisition-boundary.md
code_modules: src/modules/acquisition; src/modules/identity; src/modules/membership; src/modules/delivery; src/modules/open-studio
---

# Lead to Enrollment Conversion

## Intent
Close the commercial lifecycle from genuine sales intent to an Ops-ready learner without turning Sales into a duplicate owner of Lead, identity, commercial, Delivery, or Open Studio truth.

Canonical target: `Commercial intent -> Lead -> Qualify -> Guardian/Student resolution -> canonical offer -> Subscription -> Enrollment -> OPS_READY -> first expected Session -> learner check-in -> Pinoria ARRIVAL`.

## Authority boundaries
- `PLT-LEAD` remains sole owner of Lead/Intent and acquisition lifecycle.
- Identity remains sole owner of Parent/Guardian/Student canonical identity.
- `PLT-COMMERCIAL` remains sole owner of Subscription, Service Units, commercial lifecycle and pricing truth.
- `PLT-DELIVERY` remains sole owner of Enrollment placement, Running Class, capacity and Session derivation/materialization.
- `PLT-OPEN-STUDIO` remains sole owner of Open Studio Registration/Booking/admission/participation; participation never auto-creates Lead, Subscription or Enrollment.
- `PLT-SALES` is an orchestration and BO experience slice. It must not create copied authority.

## Canonical distinctions
A Family/Guardian/Student may exist without any Lead or commercial state. Open Studio participation means participation intent, not Sales intent. A Lead exists only for explicit commercial intent. Customer means canonical commercial commitment exists. Learner status never implies Customer status.

## Product slices
- F0 BO Pipeline: Sales list/detail over canonical Lead.
- F1 Customer Resolution: resolve/link or safely create only missing canonical Guardian/Student identities.
- F2 Open Studio Promotion: explicit staff-only bridge from participant to Lead; never automatic.
- F3 Offer Selection: Core-projected, versioned and stale-safe canonical offer selection.
- F4 Subscription Commit: delegate to PLT-COMMERCIAL; Lead may become WON only after successful commercial commit.
- F5 Placement: delegate to PLT-DELIVERY; `WON != OPS_READY`; placement may remain pending.
- F6 Handoff Projection: derived `LEAD_ONLY | IDENTITY_READY | COMMERCIAL_READY | PLACEMENT_PENDING | OPS_READY`.
- F7 BO Composed UX: one Sales workspace composing canonical commands and refetching canonical state after each mutation.
- F8 Follow-up: bounded owner/next-follow-up/notes/contact outcome/LOST reason only; no generic CRM.
- F9 Composed E2E: prove Lead -> Sale -> Ops -> first Pinoria Arrival and separately prove Open Studio registration -> participation -> no Lead until explicit promotion.

## F1 Customer Resolution contract
Resolution begins from one canonical Lead/Intent. Core must resolve an exact existing Parent/Guardian first and exact existing Student first. It must support existing Guardian + new Student, existing Student + missing Lead relation, siblings sharing a Guardian, and Lead provenance originating from Open Studio. Ambiguous identity fails closed.

Creation is allowed only for canonical identity facts that are demonstrably missing and safe to create. F1 must never create House Membership, Subscription, Service Units, Enrollment, Session, Booking, Attendance, or Open Studio commercial state.

The resulting conversion relation is canonical Sales orchestration provenance, conceptually `LeadCustomerResolution`, containing Lead/Intent identity, Parent/Guardian identity, Student identity, resolution kind (`LINKED_EXISTING | CREATED_GUARDIAN | CREATED_STUDENT | CREATED_BOTH`), actor, provenance and timestamp. Exact persistence shape may reuse an equivalent existing relation but must not create another generic Person authority.

## Mutation safety
F1 commands are idempotent and concurrency-safe. Same logical retry converges on one result; changed-payload reuse fails closed. Exact-match resolution precedes creation. Ambiguous or conflicting identity never falls back to creating duplicates. Required state + audit + command receipt commit atomically.

## Access and trust
BO Sales is desktop-first and protected by canonical Access Control. Reuse bounded permissions; do not introduce a giant `sales.admin` bypass. Core remains authorization authority and browser/client state is never identity or commercial authority.

## Lifecycle and time
Lead, identity, Subscription and Enrollment lifecycles remain independent. F1 records resolution time/provenance only. Later F4 commercial commit and F5 placement have their own effective-time semantics. `WON` does not imply `OPS_READY`.

## Audit and provenance
Every material resolution records actor, Lead/Intent source, exact identities linked/created, resolution kind, request/correlation identity and recorded time without duplicating sensitive contact payload in audit.

## Policy/config classification
- `INVARIANT`: Open Studio participant is not automatically a Lead; Sales cannot own commercial/Delivery/identity truth; ambiguous identity fails closed.
- `POLICY`: none introduced by F1.
- `OPERATIONAL_DECISION`: staff resolution/link/create choice when evidence is sufficient.
- `DEPLOYMENT_CONFIG`: bindings, endpoints and environment identifiers only.

## Errors and observability
Stable failures cover Lead/Intent not found, Lead lifecycle not convertible, ambiguous identity, stale/concurrent resolution, replay mismatch, unauthorized actor, invalid canonical identity state and dependency failure. Projection failure must not fabricate readiness.

## Platform Foundations Review
### F1. Domain Authority and Canonical Identity
COMPLETE. PLT-SALES composes existing Lead, Identity, Commercial, Delivery and Open Studio authorities; it owns no duplicate business identity.
### F2. Access Control, Actor Context, and Trust Zone
COMPLETE. BO mutations require canonical staff principal plus bounded permissions; public/Open Studio flows do not gain Sales mutation authority.
### F3. Lifecycle and Time
COMPLETE. Lead, identity, commercial, placement and readiness states remain distinct; F1 records only resolution provenance/time.
### F4. Mutation Safety, Idempotency, and Concurrency
COMPLETE. Exact-match-first resolution, fail-closed ambiguity, idempotent commands, guarded writes and atomic audit/receipt are required.
### F5. Audit and Change Provenance
COMPLETE. Resolution provenance binds source Lead/Intent, actor and canonical linked/created identities.
### F6. Policy, Configuration, and Decision Ownership
COMPLETE. F1 adds no Policy Center stream and does not encode pricing/capacity business truth.
### F7. Errors, Observability, and Operational Failure
COMPLETE. Stable errors distinguish ambiguity, stale state, authorization, replay and dependency failure; no optimistic fake truth.

## Non-goals
Payments, bank reconciliation, invoices/tax, commissions, automated discount engine, automated Zalo/SMS/email sequences, campaign engine, lead scoring, generic CRM, marketing analytics, retention/churn, renewal automation, referral, Toppi-specific commercial model, production deploy or production migration execution.

## Implementation order
Core F1 -> Core F2 -> Core F3 -> Core F4 -> Core F5 -> Core F6 -> Team F0/F7 -> Team Open Studio CTA -> F8 -> F9. Core producers precede Team consumers.

## Acceptance
Product completion requires governed execution of `Commercial inquiry -> Lead -> Guardian/Student resolution -> Subscription -> Enrollment -> OPS_READY -> first learner check-in`, while separately proving `Open Studio registration -> participation -> no Lead` until explicit staff promotion.
