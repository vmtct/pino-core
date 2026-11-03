---
title: Global Term Core CRUD — PAP-1318
document_type: IMPLEMENTATION_HANDOFF
feature_id: operating-cycle-foundation
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Explicit Founder assignment 2026-11-01, PAP-1318 under PAP-1317
parent_spec: docs/features/approved/operating-cycle-foundation.md
---

# Global Term Core CRUD

PAP-1318 extends PLT-CYCLE / `operating-cycle-foundation` with bounded GLOBAL
Term CRUD. It supersedes v3's exclusion of Term update only for these private
HO commands. PAP-901's GLOBAL ownership and existing CENTER behavior remain.
This assignment authorizes local source and isolated tests only; no remote
mutation, fixture, PR, merge, Staging or Production action is authorized.

## Private Team service contract

Use the existing workforce planning service binding, with `body` as its input
object and `idempotencyKey` for every POST. Responses use `{data}` or the existing
correlated error DTO.

| Method | Exact path | Input / result |
| --- | --- | --- |
| GET | `global-terms/ho` | No input. Term DTO array with `weekCount`. |
| GET | `global-terms/ho/:uuid` | No input. Term DTO with `weeks` and `history`. |
| POST | `global-terms/ho` | `code`, `displayName`, `startDate`, `endDate`; created Term, 201. |
| POST | `global-terms/ho/:uuid/update` | `expectedUpdatedAt`, `displayName`; optional `code`, `startDate`, `endDate`; Term, 200. |
| POST | `global-terms/ho/:uuid/delete` | `expectedUpdatedAt`; `{termId,centerId,deleted:true}`, 200. |

Unknown fields, including `centerId`, `scopeType`, and `id`, are rejected.
The legacy anchor is the lowest UUID among canonical active Centers, validated
through CenterService. No active Center returns 409; no synthetic Center is
created. The anchor is storage compatibility, never CENTER ownership or ACL.

Every route independently requires `access.authorizeFounderHo(principal)`, BO
surface entitlement, and `operating_cycle.global_week.manage` with empty GLOBAL
resource context. Reuse this existing GLOBAL-only permission to avoid registry
reconciliation/migration and preserve existing grants. A non-Founder with that
permission is still denied. No ACL registry or existing global-weeks writer is
changed. No public HTTP or generic BO alias is added.

The Core service request has no HTTP host field: the external Team OS BFF owns
HO-host enforcement. This repository cannot attest that downstream boundary.
The consumer must reject Center-host requests and forward authenticated identity
through the existing private service binding; caller-provided host/Center labels
are not security proof. Downstream host E2E remains separate and unverified.

## Platform Foundations Review

1. **F1 — Authority/identity:** Operating Cycle owns UUIDv7 Term identity. GLOBAL
   scope, ID, creation timestamp and legacy center anchor are immutable. Center
   remains canonical for active-anchor resolution. No alternate identity/store.
2. **F2 — Access/trust:** Private Founder control plane; all reads and writes
   require independent canonical Founder status plus explicit GLOBAL permission
   and BO entitlement. User audit uses the validated canonical principal. CENTER
   Terms return 404. Manager/Staff grants cannot substitute for Founder status.
3. **F3 — Lifecycle/time:** Mutable planning primitive; no new lifecycle. Dates
   remain inclusive real ISO calendar dates. Monotonic `updatedAt` is the CAS
   token. Hard deletion requires no references; no archive/cascade is introduced.
4. **F4 — Safety:** Update/delete enforce scope, anchor and CAS in their D1 write
   statement. Code/date edits additionally require no child weeks in that same
   statement; displayName can change with children. All current direct Term
   references are `term_weeks.term_id` with RESTRICT FK (0012). All operational
   links are downstream of weeks. Explicit NOT EXISTS plus FK enforcement prevents
   deletion with children or operational links. A future direct reference requires
   review of these guards; do not introduce a cascading Term FK. No migration.
   Mutation, conditional audit and receipt commit atomically. A zero-row CAS never
   yields success. Same key/request replays; a different fingerprint conflicts.
   Update/delete use separate command scopes and stored result snapshots. New
   GLOBAL create receipts also retain snapshots across later edit/delete; legacy
   create receipts retain their prior readback semantics. Internal callers must
   supply trustworthy replay evidence; Team derives it from method/path/body.
5. **F5 — Provenance:** Reuse `OPERATING_CYCLE_TERM_CREATED`; add
   `OPERATING_CYCLE_GLOBAL_TERM_UPDATED` (before/after snapshots) and
   `OPERATING_CYCLE_GLOBAL_TERM_DELETED` (deleted snapshot). Detail history reads
   only canonical `term` audit events for that exact ID, newest first, capped at
   100; it is not a complete paginated history or a general audit endpoint.
6. **F6 — Classification:** Identity, FK/containment, authorization, CAS and replay
   are INVARIANT. Term names/codes/dates and deletion are OPERATIONAL_DECISION.
   Anchor selection is a deterministic compatibility implementation rule. No
   new POLICY, Policy Center version, or DEPLOYMENT_CONFIG is introduced.
7. **F7 — Errors:** Existing 400 validation, 401 authentication, 403 authorization,
   404 absent/wrong-scope, 409 stale/referenced/duplicate/replay conflict and
   persistence errors remain. Failed guarded writes append no success evidence.

## Conflict isolation and validation

PAP-601's AI mutation adapter and rename command remain untouched. The HO writer
updates `updated_at` using CAS and writes its own audit/receipt. It does not claim
to repair or attest an external contested writer. W1–W4 metadata and references
must remain byte-for-byte unchanged by Term display-name edits and rejected
structural/delete requests.

Validate focused Global Term CRUD, Operating Cycle/TermWeek/trigger/replay tests,
`npm run typecheck`, lint, feature contracts and `npm run verify` where local-only.
Exact-head CI and guarded merge admission remain for the external orchestrator;
local PASS is not permission for a security merge exception. No downstream BFF
implementation or wrong-host E2E is claimed by this Core-only change.
