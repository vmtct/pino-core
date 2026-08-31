---
title: BO Operational Read Plane Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: bo-operational-read-plane
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved BO Operational Read Plane spec
parent_spec: docs/features/approved/bo-operational-read-plane.md
---

# BO Operational Read Plane Runtime Handoff v1

## Purpose

Authorize Wave 2B-1 source implementation of the Founder-only, read-only BO operational projection over existing canonical domains.

## Scope

Add one canonical BO read permission; extend the private BO control plane with the approved GET routes; add BO-specific Team OS API facades and desktop read pages; preserve request IDs, no-store responses, structured errors, and host isolation.

## Non-goals

No writes, Bookings, Attendance mutation, Open Studio mutation, Workforce Scheduling, learner/reward/Pinoria capability, new authority, production mutation, or merge/deploy authorization.

## Dependencies and prerequisites

- `tos-access-control`: canonical User resolution, BO entry, permission authorization, and protected Founder full-access semantics available.
- Existing Running Class, Session, Syllabus, Registration, and Founder-read domain contracts available on main.
- Current Team OS `BoShell`, BO JWT verifier, `PINO_BO_CORE`, and host boundary available.

## Module and ownership boundary

Catalog and Delivery remain domain owners. Core application/read services build canonical projections. `src/transport/bo` is the private service-binding adapter. Team OS authenticates and adapts only; it never imports Core persistence or Founder/Workforce application APIs.

## Canonical model and contracts

Private routes:

```text
GET context
GET path-programs
GET running-classes
GET syllabi
GET sessions
GET sessions/:sessionId/registrations
```

Outputs retain existing canonical IDs and domain fields. Session projections include a canonical registration count derived from the registrations relation. No client-provided identity or entitlement selector is accepted.

## Persistence and migration

No schema or migration change. Existing tables and repositories are read only. The additive `bo.operations.view` permission uses the existing permission-registry synchronization path.

## Access and trust boundary

Team OS verifies the BO Access assertion with the BO audience. Core resolves the canonical principal, requires BO surface entry, then requires `bo.operations.view @ GLOBAL` for operational routes. Context remains a surface-entitlement read. Any absent proof denies. Query/body identity/resource selectors never become authority.

## Lifecycle and time

Read only. Existing lifecycle states and canonical timestamps are projected without transition or reinterpretation.

## Mutation safety, idempotency, and concurrency

NOT_APPLICABLE for domain state. Every non-GET operation is rejected and no command path exists.

## Audit and provenance

No domain audit event is emitted for reads. Existing permission-registry additive synchronization audit remains unchanged.

## Policy and configuration implications

All behavior is invariant or deployment configuration. No business policy is introduced.

## Team Surface Decision

```yaml
surface: BO
primary_device: DESKTOP

tos:
  app_family: NONE
  entry_context: NONE
  footer_items: []
  theme: NONE
  primary_action: NONE
  capture_requirements: NONE

bo:
  sidebar_group: Operations
  subnavigation: Overview | Running Classes | Sessions | Registrations | Syllabus / Programs
  primary_layout: TABLE

shared:
  permission_context: team.bo.access opens BO; bo.operations.view @ GLOBAL authorizes this read plane
  cross_domain_links: canonical Path, Running Class, Syllabus, Session, and Registration IDs only

founder_layout_review: APPROVED
```

## Errors and observability

Preserve canonical error bodies and Core request IDs; use `cache-control: no-store`; redact assertions; return a bounded internal error on service failure; never fall back to Founder APIs, Notion, or local mock data.

## Required tests

- Founder/full-access success for each route.
- Missing/invalid identity, unknown/inactive User, missing BO entry, and missing feature permission deny.
- Forged email/userId/staffMemberId/username/resource/body selectors do not alter the principal or output.
- Non-GET methods and unknown routes fail closed.
- BO host allows only approved BO UI/API routes; TOS blocks all `/bo` and `/api/bo` routes; BO blocks TOS/Founder APIs.
- Team OS facade forwards only verified identity and exact GET path, preserves request ID/no-store/error, and exposes no write method.
- UI source contains no mutation controls or Founder/Workforce/Notion fallback.

## Validation commands

Core: `npm run verify` plus focused BO tests. Team OS: `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build`.

## Rollout and rollback safety

This handoff authorizes source and PR preparation only. No production deployment, migration, Worker upload, traffic, Access, DNS, binding, D1, R2, data, policy, or permission mutation is authorized.

## Implementation stop conditions

Stop if existing canonical contracts cannot supply the projection without a new entity/schema, if BO authorization would rely on Access allowlists or client selectors, if host isolation must weaken, if a mutation is required, or if a P0/P1 conflict appears.

## Definition of Done

Both repository branches contain the exact read-only contract/UI, all governance and validation gates pass, no migration exists, PRs are open without merge, CI is green or any exact blocker is reported, and no production mutation occurred.

## Independent audit

A fresh reviewer must compare this approved spec/handoff against both repository diffs and tests before merge or pre-production readiness. Production still requires a separate exact-candidate release audit and explicit approval.
