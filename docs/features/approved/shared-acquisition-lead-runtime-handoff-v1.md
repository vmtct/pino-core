---
title: Shared Acquisition Lead Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: shared-acquisition-lead
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Shared Acquisition Lead spec
parent_spec: docs/features/approved/shared-acquisition-lead.md
---

# Shared Acquisition Lead Runtime Handoff v1

## Implementation checkpoint — 2026-09-02

F0 Core is implemented and locally integrated: migration `0066_shared_acquisition_lead.sql`, canonical Acquisition Lead/Intent application service, anonymous create-only transport, governed BO lifecycle transport, Access permission, stable errors, audit/receipt contracts, migration and module-boundary guards, and targeted tests. Full `npm run verify` passes on the reconciled main context. No production traffic cutover, remote D1 mutation, automated Zalo integration, Registration/Enrollment write, or Student/Guardian promotion is included. Exact-head CI and independent PRE-MAIN audit remain required before merge readiness.

## Purpose
Authorize F0 Core only: canonical Lead/Intent persistence, idempotent public create, authorized staff queue/detail and manual-contact lifecycle commands. Do not cut production web traffic in this packet.

## Scope
Implementation may add:
1. `acquisition_leads` and `acquisition_intents` D1 tables plus indexes/guards;
2. an `acquisition` Core module with validation, repository/application services and projections;
3. anonymous create-only HTTP `POST /v1/acquisition/intents`;
4. private BO acquisition queue/detail reads and lifecycle mutations through existing Access boundary;
5. dedicated permission `acquisition.lead.manage` at GLOBAL scope;
6. command receipts, stable errors, audit events and tests;
7. adapter contract tests for PINO House and Toppi source vocabulary without web cutover yet.

## Non-goals
No public read/search, phone OTP/authentication, Guardian/Student/Person promotion, Open Studio Registration/capacity mutation, Toppi Enrollment, PINO House Subscription/Enrollment, automatic conversion, Zalo API integration, Notion backfill, deploy, or remote D1 mutation.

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

Commands:
- `markContacted`: `SUBMITTED -> CONTACTED`;
- `verifyContact`: `SUBMITTED|CONTACTED -> CONTACT_VERIFIED`, method fixed `ZALO_MANUAL`;
- `closeIntent`: any non-closed state -> `CLOSED`, reason required;
- `archiveLead`: only when every Intent is `CLOSED`.

Every mutation requires expected version and idempotency. Same semantic replay returns prior result; stale version or illegal transition fails deterministically. No command silently reopens a closed Intent.

## Transport and permission
Add `acquisition.lead.manage` as a BO-only surface permission at GLOBAL scope. F0 staff queue/detail and commands use it; surface entitlement remains separately required by existing BO control planes. TOS is not authorized.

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
Anonymous traffic is create-only with bounded input and idempotency. Staff read/write paths resolve verified Access actor, permission and canonical scope server-side. Client-supplied actor or Center identity is never authority.

## Lifecycle and time
Intent status uses SUBMITTED -> CONTACTED -> CONTACT_VERIFIED or CLOSED. Verification records an instant and ZALO_MANUAL method. Record time and future participation time remain separate. Archived Leads are never physically deleted; a later accepted public intent reactivates the same normalized-phone Lead to ACTIVE and must preserve the prior archive event through append-only audit provenance.

## Mutation safety and concurrency
Lead get-or-create/reactivation, Intent create, audit and receipt commit atomically. Staff mutations reserve a command receipt against the expected pre-state before changing the row, so concurrent same-key retries converge and different-key same-version races return stale without duplicate audit. Same key+payload replays; same key+different payload conflicts.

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

## Additive Pancake external identity foundation

A later additive PLT-LEAD slice introduces Pancake external identity persistence without changing F0 anonymous phone intake. The canonical provider key is provider/page/customer/channel; PHONE and EMAIL are non-unique media for lookup/enrichment. The foundation may bind one external identity to one Lead and may bind multiple external identities to the same Lead. The first successful binding is immutable, race-safe, and writes one PII-minimized audit event; exact retries add no duplicate audit. It deliberately excludes conversation/deep-link persistence, inbound webhook ingestion, CRM follow-up expansion, and Parent/Student/Subscription conversion.

## Pancake Channel + Conversation extension

A later additive PLT-LEAD slice builds on the external-identity foundation with a bounded Pancake Channel registry and Conversation projection. The stable provider page ID is named `providerPageId` in application contracts and remains identity material; it is not a Pancake route locator or username.

`PancakeChannel` is keyed by stable `providerPageId`, carries the normalized channel kind, operator-facing display name, enabled state, discovery provenance, timestamps and version. A singleton setting controls whether trusted observations may auto-materialize previously unknown channels. Settings and channel configuration commands are versioned, idempotent and audited.

`PancakeConversation` binds one opaque `providerConversationId` to one external identity within a Channel and may retain the exact validated Pancake `providerDeepLink`. The URL path segment is routing metadata only and may rotate independently of `providerPageId`; the link must stay on `https://pancake.vn` and carry exactly one Pancake routing reference (`customer_id` as observed on current webhooks, or `c_id`; when `c_id` is present it must equal the stored opaque conversation reference). A later valid deep link may refresh routing without changing external identity, Lead binding, Channel identity, or Conversation identity.

Pancake remains the message/conversation system of record. PINO stores no message body/history in this extension. BO Lead detail may expose bounded conversation metadata and a safe “Chat trên Pancake” action. Public Pancake webhook ingestion, automatic Lead creation from inbound traffic, Parent/Guardian/Student conversion, and message synchronization remain separate slices.
