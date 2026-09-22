---
title: Recurring Learning Commercial Operations Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: recurring-learning-commercial-ops
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to recurring-learning-commercial-ops
parent_spec: docs/features/approved/recurring-learning-commercial-ops.md
---

# Recurring Learning Commercial Operations Runtime Handoff v1

## Purpose

Authorize the Founder-approved BO owner surface that composes existing commercial contracts into one operational manager journey without changing Core commercial semantics.

## Scope

Implement in pino-team-os: Student selection -> create+activate Subscription -> Enrollment placement -> canonical balance read -> normal renewal. Keep Student 360 read-only and use it only as a deep-link source.

## Non-goals

No payment/pricing/invoice/refund model, package catalog, Service Unit mutation in Team, attendance command in BO, new permission/policy/schema, cross-Path carry, automatic transfer, or Core Subscription/Enrollment semantic change.

## Dependencies and prerequisites

Consume current recurring-learning-commercial-spine, delivery-occurrence-capacity, bo-operational-read-plane, and tos-access-control. Existing Team BO shell, private Core bindings, learner lifecycle read, Path/Running Class catalog reads, and commercial write facades must remain available.

## Module and ownership boundary

Core owns Subscription lifecycle, Service Unit movement/balance, Enrollment/capacity, renewal lineage, Access Control and audit. Team owns only BO presentation, form state, facade invocation, safe error display, and canonical refresh. TOS Attendance settlement remains the existing consumption path.

## Canonical model and contracts

Reads: boApi.learners(), boApi.learnerLifecycle(studentId), and existing BO Path/Running Class catalog reads.

Writes: boApi.createSubscription, renewSubscription, cancelSubscription, placeEnrollment, and endEnrollment.

Create uses Core POST subscriptions, which creates+activates and appends PURCHASED atomically. Placement options may be filtered client-side to active Running Classes matching the Subscription Path for UX, but Core revalidates all invariants.

## Persistence and migration

No schema or D1 migration is expected. Team must add no local commercial persistence. Any discovered requirement for new persistence stops this handoff and returns to Core governance.

## Access and trust boundary

Surface is BO/internal. BO shell entry remains team.bo.access. Core child reads/writes enforce membership.subscription.view/manage with canonical resource context. No role/title/email/client-side permission inference is permitted.

## Lifecycle and time

Render canonical lifecycle without reinterpretation. Subscription and Enrollment versions are current mutation inputs. Enrollment effective dates use the existing Center-local contract. Record timestamps remain UTC. Normal renewal creates successor lineage and must not be presented as immediate supersession.

## Mutation safety, idempotency, and concurrency

Reuse existing Team facades and Core atomic/idempotent command boundaries. Do not implement read/check/write authority in React. Every successful command refreshes canonical lifecycle and learner directory; failure preserves operator state and never optimistically mutates canonical balance.

## Audit and provenance

Existing Core commercial audit events remain mandatory and atomic with domain writes. Team adds no duplicate audit trail. Preserve request IDs for operator troubleshooting.

## Policy and configuration implications

No new policy/config stream. Convenience defaults weeklyCommitment=2 and purchasedUnits=24 are editable UI defaults only and must not be labeled canonical policy. Renewal grace remains owned by the existing commercial policy stream.

## Errors and observability

Surface Core/Team bounded error text plus request ID when available. Do not expose stack traces or child-sensitive diagnostic payloads. A failed refresh after a successful command must be shown as refresh uncertainty, not fabricated command failure/success.

## Exact Team surface

Create /bo/subscriptions in the existing reserved School -> Subscriptions nav slot. Desktop layout is split-view with learner directory left and selected commercial workspace right. Mobile stacks responsively but remains BO. Student 360 adds /bo/subscriptions?studentId=<id> deep-links only.

## Required tests

- pure helper tests for matching eligible Running Classes, lifecycle summaries and form defaults;
- static presentation test proving Student 360 contains no commercial write calls and contains the owner-surface deep-link;
- owner-surface test proving create/renew/cancel/place/end facades are composed there;
- host-boundary test for /bo/subscriptions;
- responsive Playwright smoke with mocked BO APIs, including create success -> refresh and renewal/placement affordances;
- existing Team BO write-facade tests remain green.

Cross-runtime staging must prove create/place alone does not consume a Service Unit and one authorized TOS Attendance settlement reduces canonical balance exactly once.

## Validation commands

Run focused Node tests first, then git diff --check, targeted lint if applicable, npm run typecheck, the focused Playwright smoke, and npm run build. Broaden only after focused proof is green.

## Rollout and rollback safety

No data migration. Pre-merge rollback is branch reset. Runtime rollout follows ordinary Team deployment/release controls. If browser/runtime evidence fails, revert the Team presentation candidate; Core commercial state remains authoritative and is not rolled back by UI code.

## Implementation stop conditions

Stop if implementation needs a new permission, schema, policy, pricing/payment concept, cross-Path carry, automatic transfer, or material Core Subscription/Enrollment contract change. Stop on an unavailable required Core facade rather than introducing a shadow contract.

## Definition of Done

The route/navigation/deep-link are integrated, Student 360 remains read-only, canonical existing commands are wired with safe refresh/error handling, focused tests/type/build pass, and the exact candidate is ready for independent review and merge. Runtime status is not LIVE without staging and Production evidence.

## Independent audit

A fresh independent reviewer must compare this spec/handoff to the exact Team candidate, confirm no commercial semantics moved into Team, confirm Student 360 stayed read-only, inspect authorization/host boundaries and focused tests, and return PASS with no blocking findings before merge.
