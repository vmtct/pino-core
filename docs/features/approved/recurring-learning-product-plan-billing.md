---
title: Recurring Learning Product Plan & Billing
feature_id: recurring-learning-product-plan-billing
feature_code: PLT-BILLING
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: IMPLEMENTED
canonical_repo: pino-core
authority: Founder-approved commercial reconciliation on 2026-09-23
surfaces: pino-core, pino-team-os
parent_feature: recurring-learning-commercial-spine
---

# Recurring Learning Product Plan & Billing

## Intent

Materialize the commercial facts approved by the Founder on 2026-09-23 without moving delivery authority out of the recurring-learning commercial spine.

Product Plan is path-independent and describes only cadence, term and list price. Billing records money. Subscription remains the Path-specific service entitlement.

## Canonical Product Plan

- `cadence` is integer sessions/week from 1 through 6.
- `termWeeks` is exactly 12, 24 or 48 calendar weeks.
- `purchasedUnits = cadence * termWeeks`.
- Product Plan has no Path ownership; one plan may be sold with any compatible Path.
- `(cadence, termWeeks)` is immutable identity and unique in the active matrix.
- BO may configure list price, enabled state and badge without rewriting historical sales.
- badges are `ENTRY`, `HERO`, or `STANDARD`; at most one ENTRY and one HERO are active labels.
- initial ENTRY is 1x12 at VND 1,990,000; initial HERO is 2x12 at VND 3,900,000.
## Initial pricing matrix

| cadence | 12 weeks | 24 weeks | 48 weeks |
| ---: | ---: | ---: | ---: |
| 1 | 1,990,000 | 3,900,000 | 7,200,000 |
| 2 | 3,900,000 | 7,200,000 | 13,200,000 |
| 3 | 5,400,000 | 9,900,000 | 18,000,000 |
| 4 | 6,600,000 | 12,000,000 | 21,600,000 |
| 5 | 7,800,000 | 14,000,000 | 25,000,000 |
| 6 | 9,000,000 | 16,000,000 | 28,800,000 |

Prices are initial BO configuration facts, not a runtime pricing formula.

## Contractual dates and Subscription snapshots

On sale, Subscription snapshots Product Plan identity, cadence, term weeks and purchased units. `contractualStartDate` is persisted commercial truth distinct from operational `serviceStartsOn`; the two may initially be equal at sale but neither derives authority from the other. Contractual end is commercial truth:

`contractualEndDate = contractualStartDate + termWeeks calendar weeks`.

The Product Plan contract snapshot is immutable after sale. Holiday, Pause, cancellation, transfer and make-up do not mutate contractual dates. Projected completion remains derived operational truth from units and future delivery.
## Billing model

A Bill is a commercial obligation for one payer Parent and may contain multiple Bill Items. A Bill Item snapshots the sold Product Plan, beneficiary Student, linked Subscription, quantity, unit price and item discount.

Bill-level discount is separate from item discount. Net bill amount is the sum of item net amounts minus bill-level discount. Due date is nullable. Overdue is derived and is not a persisted lifecycle state.

Payment transactions are immutable financial events. Transaction kind is `PAYMENT` or `REFUND`; amount is always positive. Method is `CASH`, `BANK_TRANSFER`, `CARD`, or `OTHER`. Incorrect confirmed transactions are voided with provenance rather than edited or deleted. Database guards serialize financial truth so every confirmed insert or void must leave collected amount within `0..netAmount`; concurrent over-collection and voids that would invalidate later refunds fail closed.

Bill state is derived as `OPEN`, `PARTIALLY_PAID`, or `PAID`; `VOID` is an explicit terminal administrative state. Subscription entitlement is not conditional on Bill being PAID.

Campaign identity is attribution. Actual monetary discount is snapshotted on Bill/Bill Item and historical bills are never repriced from later campaign changes.

## Sale command

The canonical BO sale command selects payer Parent, Student, Path, Product Plan and contractual start date, with optional bill/item discount, due date and campaign attribution.

In one database-authoritative transaction it:
1. validates active payer/Guardian relationship and enabled Product Plan;
2. snapshots cadence, term, units and price;
3. creates Bill and Bill Item;
4. creates+activates the Path-specific Subscription;
5. appends PURCHASED Service Units;
6. binds Bill Item to the created Subscription; and
7. commits audit plus idempotency receipt atomically.

Recording a Payment is a separate explicit command and never fabricates payment evidence.

## Ownership boundaries

Core owns Product Plan, Bill, Bill Item, Payment, sale snapshot and financial derivations. Team OS owns BO presentation only. Membership continues to own Subscription lifecycle, Service Unit ledger, Enrollment and projected completion. Delivery/Participation continue to own schedule and Attendance settlement.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
COMPLETE. Canonical IDs and ownership are explicit; Product Plan is path-independent and Bill/Payment are separate from Subscription.

### F2. Access Control, Actor Context, and Trust Zone
COMPLETE. BO commands require server-side access permission and canonical payer/Student context.

### F3. Lifecycle and Time
COMPLETE. Contractual dates, financial occurrence time and record time are separate.

### F4. Mutation Safety, Idempotency, and Concurrency
COMPLETE. Sale is atomic/idempotent; configuration uses optimistic versioning; confirmed financial facts are immutable/voidable.

### F5. Audit and Change Provenance
COMPLETE. Sale, plan configuration, payment/refund and void actions are audited with actor and reason.

### F6. Policy, Configuration, and Decision Ownership
COMPLETE. Matrix values are BO configuration; commercial snapshots are immutable historical facts; no price formula is authority.

### F7. Errors, Observability, and Operational Failure
COMPLETE. Validation, insufficient authority, stale version and financial consistency fail closed without fabricated state.

## Non-goals

No automatic payment collection, invoice numbering/tax accounting, external accounting sync, installment scheduler, debt collection workflow, cross-Path unit transfer, or Attendance mutation in BO.
## Acceptance criteria

- all 18 cadence/term combinations exist and are configurable on BO;
- 1x12 is seeded ENTRY at 1,990,000 VND and 2x12 HERO at 3,900,000 VND;
- Product Plan contains no Path foreign key;
- sale snapshots current plan facts; later price/config changes do not mutate existing Subscription/Bill Item;
- contractual start is snapshotted separately from service start; contractual end derives from contractual start + term weeks and stays independent from projected completion;
- one Bill can contain multiple items and one Bill can receive multiple payment/refund transactions;
- payment/refund amount is positive and confirmed facts cannot be rewritten;
- due date may be null and overdue is derived only when a due date exists;
- create-sale is idempotent and atomic across billing, subscription, purchased units and audit;
- Team OS persists no billing truth;
- focused tests, migration verification, typecheck and build pass before independent review.
