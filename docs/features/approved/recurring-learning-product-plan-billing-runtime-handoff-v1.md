---
title: Recurring Learning Product Plan & Billing Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: recurring-learning-product-plan-billing
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved commercial reconciliation on 2026-09-23
---

# Recurring Learning Product Plan & Billing Runtime Handoff v1

## Purpose

Authorize the approved Product Plan, Billing, Payment and atomic sale runtime without moving Subscription delivery semantics out of the recurring-learning commercial spine.

## Scope

Implement Core persistence, services and BO transports plus Team OS Product Plan configuration, sale creation, Bill summary and Payment/Refund operations. Core work is stacked on the exact contractual-end candidate until PR #1057 merges.
## Non-goals

No external payment gateway, tax invoice numbering, accounting-system sync, installment scheduler, debt collection workflow, automatic campaign repricing, cross-Path unit transfer, Attendance mutation in BO, or formula-driven price authority.

## Dependencies and prerequisites

Consume recurring-learning-commercial-spine, recurring-learning-commercial-ops, bo-operational-read-plane and tos-access-control. Contractual end is supplied by the stacked PR #1057 candidate and must remain independent from projected completion.

## Module and ownership boundary

Core owns Product Plan configuration, Bill, Bill Item, Payment transaction, sale snapshot, financial derivations, Subscription linkage, idempotency and audit. Team OS owns presentation and invokes Core only. Membership continues to own Subscription lifecycle, Service Unit ledger and Enrollment. Delivery/Participation continue to own scheduling and Attendance settlement.

## Canonical model and contracts

Product Plan is independent of Path. Cadence is 1 through 6 sessions/week; termWeeks is 12, 24 or 48; purchasedUnits is cadence multiplied by termWeeks. Cadence/term are immutable. Price, enabled state and badge are versioned configuration.

Sale input selects payer Parent, Student, Path, Product Plan and contractual start date, plus optional discounts, due date and campaign attribution. Server-side Product Plan values are authoritative.

Bill may contain multiple Bill Items. Payment transaction kind is PAYMENT or REFUND and amount is positive. Confirmed transaction core facts are immutable; correction is VOID plus a replacement transaction.

## Persistence and migration

Add migration 0090 after 0089 with product_plans, bills, bill_items and payment_transactions plus Subscription snapshot columns product_plan_id and term_weeks. Seed all 18 approved matrix combinations.
## Access and trust boundary

BO entry remains team.bo.access. Core financial/configuration writes require canonical Access Control permission and scope. Sale requires an ACTIVE payer Parent with an effective ACTIVE Guardian relationship to the Student. Caller-supplied IDs, cadence, units, term or price never establish authority.

## Lifecycle and time

Product Plan configuration is versioned but not a commercial lifecycle. Bill is explicitly OPEN or VOID administratively while OPEN/PARTIALLY_PAID/PAID are derived payment states. Payment transactions are CONFIRMED or VOID. Financial occurrence timestamps remain UTC; due date and contractual dates are ISO local dates.

Contractual end equals contractual start plus termWeeks calendar weeks. Holiday, Pause, class cancellation, make-up or transfer do not mutate it. Projected completion remains computed delivery truth.

## Mutation safety, idempotency, and concurrency

Create-sale atomically commits Bill, Bill Item, Subscription, PURCHASED Service Unit movement, audit and command receipt. Retry with the same idempotency key/fingerprint returns the same sale; conflicting reuse fails closed. Product Plan updates and void commands use expected version/CAS.

## Audit and provenance

Audit Product Plan changes, sale creation, Bill void, Payment/Refund recording and transaction void with actor, targets, monetary snapshots, reason where applicable, request identity and timestamps. Team adds no shadow financial audit.

## Policy and configuration implications

The 18-cell pricing matrix is BO configuration, not a pricing formula. Initial Entry and Hero anchors are configuration facts. Campaign identity is attribution only; later Campaign or Product Plan changes cannot rewrite historical Bill/Bill Item/Subscription snapshots.
## Errors and observability

Fail closed for disabled/unknown Product Plan, invalid monetary values, payer/Student authority mismatch, stale version, duplicate semantic sale, invalid refund/payment kind, over-discount, voided Bill, and malformed date. Preserve request IDs and avoid unnecessary child/guardian PII in logs.

## Required tests

Core focused tests cover matrix seed/config, immutable cadence/term, disabled-plan rejection, sale snapshots, contractual end, payer Guardian authorization, idempotent replay, atomic rollback, Bill derivation, Payment/Refund/void and historical repricing isolation.

Team focused tests cover matrix presentation/config commands, sale request shape, Bill projection, Payment/Refund commands, read-only Student 360 and BO host boundary.

## Validation commands

Run focused Node tests first, git diff --check, migration portability, greenfield migration verification, typecheck and full Core verify. For Team run focused Node/UI tests, typecheck and production build.

## Rollout and rollback safety

Before merge, rollback is branch reset. Migration is additive; runtime deployment must preserve existing Subscriptions and the nullable snapshot columns. Rollback of UI/service code must not delete financial rows. Production migration/deploy remains RC-owned.

## Implementation stop conditions

Stop if implementation requires moving Service Unit consumption, Enrollment, Attendance or delivery schedule authority into Billing/Team, or requires externally fabricated payment evidence. Stop on a missing canonical permission rather than inferring from role/title.

## Definition of Done

Core and Team exact candidates implement the approved contract; required focused/full verification passes; pushed branches and PRs are exact-head attested; builder stops before independent review.

## Independent audit
Select DEEP_CONTRACT for the implementation candidate because this adds durable financial schema and atomic cross-domain sale semantics. Review pricing snapshot invariants, money derivation, immutable correction, payer/Student authority, sale atomicity/idempotency, contractual-vs-forecast independence and material sibling read/write paths. PASS/FINDINGS requires zero unswept critical paths under the canonical Deep CONTRACT policy.
