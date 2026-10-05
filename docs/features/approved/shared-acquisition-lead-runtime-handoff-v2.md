---
title: Shared Acquisition Lead Runtime Handoff v2
document_type: IMPLEMENTATION_HANDOFF
feature_id: shared-acquisition-lead
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder-approved F1 Manual Lead Creation implementation handoff subordinate to the Shared Acquisition Lead spec
parent_spec: docs/features/approved/shared-acquisition-lead.md
---

# Shared Acquisition Lead Runtime Handoff v2

## Implementation checkpoint — 2026-09-28

F0 remains locally integrated. F1 re-opens the capability for one narrow extension: an authenticated BO operator with acquisition.lead.manage may create a canonical Acquisition Intent manually on the existing normalized-phone Lead model. F1 requires no schema migration and does not alter public acquisition semantics.

The F1 command accepts phone, sourceBrand, intentKind, and optional childAge only; Core fixes sourceSurface=STAFF, derives the authenticated user actor, preserves canonical phone normalization/Lead reuse/reactivation, uses a distinct replay scope from public intake, and creates one Intent atomically with audit/receipt evidence. The BO surface may present this command and must preserve exact idempotency across uncertain retry.

No Pancake identity, conversation binding, webhook ingestion, Parent/Student/Guardian promotion, Registration, Enrollment, Subscription, capacity, payment, messaging automation, or automatic conversion is authorized by this handoff.

## Purpose
Authorize F1 Manual Lead Creation on top of the already integrated F0 Lead/Intent substrate. Preserve F0 public create and staff follow-up contracts unchanged while adding one authenticated BO create command and presentation path. Do not cut or change public web traffic in this packet.

## Scope
F1 implementation may add:
1. authenticated BO `POST acquisition/intents` through the existing private BO Access boundary;
2. exact manual input `centerId, phone, sourceBrand, intentKind, childAge?` and server-fixed `sourceSurface=STAFF`;
3. canonical Lead reuse/reactivation plus one new Intent using the existing persistence schema;
4. a distinct manual command-receipt scope while preserving exact replay/conflict semantics;
5. authenticated-user audit provenance with no raw phone in audit payload;
6. BO presentation for manual creation, uncertain retry with the same idempotency identity, and refresh/select of the new Intent;
7. bounded Core/Team tests plus Slice Test Contract evidence.

## Non-goals
No Pancake identity/conversation/webhook contract, public read/search, public acquisition behavior change, phone OTP/authentication, Guardian/Student/Person promotion, Open Studio Registration/capacity mutation, Toppi Enrollment, PINO House Subscription/Enrollment, automatic conversion, CRM scoring, Zalo API integration, Notion backfill, deploy, or remote D1 mutation.

## Persistence and migration
`acquisition_leads`: one row per `(contact_type, normalized_contact_value)`; F0 contact type `PHONE`; lifecycle `ACTIVE|ARCHIVED`; timestamps/version. Raw user formatting is not retained.

`acquisition_intents`: Lead FK; source brand/surface; intent kind; optional child age; bounded provenance JSON; status; contact method/time; close reason; timestamps/version. Status is `SUBMITTED|CONTACTED|CONTACT_VERIFIED|CLOSED`; verification method is null except `ZALO_MANUAL` on verified state.

Database constraints prevent invalid enum/range/status-method combinations. No foreign keys into Participation, Membership, Toppi or Identity in F0.

## Public command
`submitAcquisitionIntent` must:
- normalize Vietnamese mobile (`84xxxxxxxxx` -> `0xxxxxxxxx`) and require exactly `0` + 9 digits;
- validate exact source/intent vocabulary and optional age 2..17;
- require 64-hex idempotency hash + request fingerprint at application seam;
- replay same key/same fingerprint; reject same key/different fingerprint;
- atomically get/create Lead, explicitly reactivate an archived Lead when a new accepted public intent arrives, create one Intent, append PII-minimized audit and command receipt;
- return `{leadId,intentId,status:"SUBMITTED",nextStep:"MANUAL_CONTACT"}`;
- never reveal whether the Lead pre-existed.

Anonymous HTTP accepts `Idempotency-Key`, computes the internal hash/fingerprint using the established public transport pattern, rejects unsupported keys, and exposes no lookup endpoint.

## Staff reads and commands
Private reads expose bounded queue/detail fields needed for follow-up, including normalized phone, source, age/context, status and timestamps. They require acquisition permission plus valid Access actor/scope/context.

F1 adds `submitManualIntent`: authenticated BO only; exact input centerId/phone/sourceBrand/intentKind/optional childAge; Center is validated and persisted as immutable Intent provenance; Core forces `STAFF` source surface, normalizes/reuses/reactivates the Lead, creates one `SUBMITTED` Intent, and returns the same bounded result shape as public submit. Browser-supplied source surface, provenance, actor identity, or downstream domain identifiers are rejected.

Existing commands remain:
- `markContacted`: `SUBMITTED -> CONTACTED`;
- `verifyContact`: `SUBMITTED|CONTACTED -> CONTACT_VERIFIED`, method fixed `ZALO_MANUAL`;
- `closeIntent`: any non-closed state -> `CLOSED`, reason required;
- `archiveLead`: only when every Intent is `CLOSED`.

Every mutation requires expected version and idempotency. Same semantic replay returns prior result; stale version or illegal transition fails deterministically. No command silently reopens a closed Intent.

## Transport and permission
Add `acquisition.lead.manage` as a BO-only surface permission at GLOBAL or CENTER scope. CENTER grants authorize only manual Intents and Lead operations whose immutable Intent provenance remains within that Center; public/unassigned or cross-Center Leads require GLOBAL authority. F0 staff queue/detail and commands use it; surface entitlement remains separately required by existing BO control planes. TOS is not authorized.

Public route is intentionally outside Access auth and create-only. Rate limiting / Turnstile belongs to host/deployment and is required before production cutover, but its absence never authorizes anonymous reads.

## Audit and provenance
Audit actions: `ACQUISITION_INTENT_SUBMITTED`, `ACQUISITION_INTENT_CONTACTED`, `ACQUISITION_CONTACT_VERIFIED`, `ACQUISITION_INTENT_CLOSED`, `ACQUISITION_LEAD_ARCHIVED`, `ACQUISITION_LEAD_REACTIVATED`. Archive audit retains the bounded archive reason; reactivation audit retains prior archive time/reason before current Lead fields are cleared. Payloads never contain raw phone.

Stable errors cover invalid public input, replay conflict, intent/lead not found, invalid lifecycle transition, stale version, active intents blocking archive, authorization denial and dependency failure.

## Required tests
Cover fresh migration; phone normalization; one Lead across PINO_HOUSE/TOPPI intents; exact replay and changed-payload conflict; unsupported public keys; no anonymous GET; age/source validation; lifecycle legal/illegal transitions; stale version race; archive guard; PII-minimized audit; permission/scope denial; public error non-enumeration; module boundaries; full `npm run verify`.

## Implementation stop conditions
Stop rather than widen scope if implementation requires canonical Person/Household, domain Registration/Enrollment writes, automated Zalo integration, generic CRM pipeline semantics, production secrets, remote database mutation, or direct writes into another domain module.

## Dependencies and prerequisites
Requires canonical ID/audit/command-receipt infrastructure, Center/time contracts, and PLT-ACCESS domain contract. Open Studio, Participation, Membership, Identity and Toppi are downstream/adjacent owners only; F0 does not require their mutations.

## Module and ownership boundary
The new acquisition module may depend on shared platform primitives only. It must not import foreign domain repositories or write Participation, Identity, Membership, Delivery, Open Studio or Toppi tables. Web and BO are transport/presentation consumers; TOS is not authorized in F0.

## Access and trust boundary
Anonymous traffic is create-only with bounded input and idempotency. Staff read/write paths resolve verified Access actor, permission and canonical scope server-side. Client-supplied actor identity is never authority. Client-supplied Center is a requested resource only and must be validated against the authenticated Access grant before mutation.

## Lifecycle and time
Intent status uses SUBMITTED -> CONTACTED -> CONTACT_VERIFIED or CLOSED. Verification records an instant and ZALO_MANUAL method. Record time and future participation time remain separate. Archived Leads are never physically deleted; a later accepted public intent reactivates the same normalized-phone Lead to ACTIVE and must preserve the prior archive event through append-only audit provenance.

## Mutation safety and concurrency
Lead get-or-create/reactivation, Intent create, audit and receipt commit atomically. Staff mutations reserve a command receipt against the expected pre-state before changing the row, so concurrent same-key retries converge and different-key same-version races return stale without duplicate audit. Same key+payload replays; same key+different payload conflicts. A Center-scoped Lead archive must bind its authorized Center to the atomic receipt/update guards so a concurrent cross-Center Intent cannot be archived under stale Center authority.

## Policy and configuration implications
No Policy Center stream is introduced. Turnstile/rate thresholds, public host allowlists and Zalo destination remain environment/application configuration and are mandatory rollout concerns, not domain state.

## Errors and operational failure
Use stable domain errors for invalid input, replay conflict, not found, invalid transition, stale version, archive blocked and authorization failure. Public responses remain enumeration-safe and never expose existing-contact state.

## Validation commands
Run npm run migrate:local, targeted acquisition tests, npm run verify:feature-contracts, npm run verify:module-boundaries, git diff --check, and full npm run verify before merge readiness.

## Rollout and rollback safety
F0 is additive local schema/runtime only. No remote migration or traffic cutover. A later web integration must support rollback to the existing hold-request adapter until Core staging evidence is green; Notion authority is retired only in that later cutover packet.

## Independent audit
A fresh reviewer must verify exact candidate/main context, public enumeration safety, PII handling, lifecycle/idempotency/concurrency, Access boundaries, no foreign-domain writes, migration guards, and test evidence before merge.

## Handoff readiness
F0 is done when fresh migration, Core module, anonymous create-only transport, authorized staff read/mutations, audit/receipt/error contracts and required tests are green with no web production cutover.
