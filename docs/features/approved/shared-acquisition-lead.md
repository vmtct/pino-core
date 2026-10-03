---
title: Shared Acquisition Lead
feature_id: shared-acquisition-lead
feature_kind: PRODUCT_CAPABILITY
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved cross-brand acquisition intent and manual contact follow-up contract
surfaces: pino-core, pino-web, pino-team-os
related_adrs: docs/adr/0037-pino-umbrella-canonical-ownership-and-toppi-boundary.md, docs/adr/0039-child-open-studio-and-toppi-acquisition-boundary.md
code_modules: src/modules/acquisition; src/transport/http/routes/public-acquisition-intents.ts; src/transport/bo/acquisition-transport.ts
---

# Shared Acquisition Lead

## Current implementation authority — F1 Manual Lead Creation

Founder-approved on 2026-09-28. F1 extends the existing canonical Lead/Intent boundary so an authorized BO operator may create a new acquisition Intent manually without inventing another CRM aggregate.

The F1 command accepts normalized-phone input, source brand, intent kind, and optional child age. Core fixes `sourceSurface=STAFF`; the client cannot supply public provenance or impersonate a public acquisition surface. The command reuses the existing normalized-phone Lead, creates one new Intent, reactivates an archived Lead when needed, preserves replay semantics, and records the authenticated BO user as audit actor without putting the raw phone in audit payloads.

F1 does not add Pancake identity, conversation binding, inbound webhook processing, Parent/Student/Guardian promotion, Registration, Enrollment, Subscription, capacity, messaging, or automatic conversion authority. Those remain separately governed capabilities.

Exact runtime authority and required tests are materialized in `shared-acquisition-lead-runtime-handoff-v2.md`. The F0 public create and staff follow-up contracts remain unchanged.

## Intent
Create one canonical cross-brand acquisition boundary for a family that leaves contact information before any specific learning participation is confirmed.

> Lead is commercial intent. Registration is participation in a specific experience. Neither authenticates a member or creates a Student/Enrollment by itself.

F0 formalizes the low-friction pattern already used by PINO House Open Studio: leave a mobile/Zalo number, let PINO follow up manually, and only later enter a domain Registration/Enrollment flow when there is an explicit participation decision.

## Ownership
`PLT-LEAD` owns cross-brand acquisition contact history and acquisition intents. It does not own Open Studio Listing/Registration/capacity, Toppi Enrollment, PINO House Subscription/Enrollment, Parent authentication, Student identity, payment, messaging delivery, or website presentation.

One normalized phone identifies one acquisition Lead record for commercial follow-up. Phone is never a credential and never grants access to member data. Each public submission creates or reuses the contact Lead and creates one bounded Acquisition Intent. PINO House and Toppi are source brands, not separate Lead authorities.

## F0 canonical model
`AcquisitionLead`: opaque ID; `PHONE`; normalized mobile; `ACTIVE | ARCHIVED`; created/updated time; version.

`AcquisitionIntent`: opaque ID + lead ID; `sourceBrand = PINO_HOUSE | TOPPI`; `sourceSurface = PINO_HOUSE_WEB | TOPPI_WEB | STAFF`; `intentKind = OPEN_STUDIO | PROGRAM_INTEREST | GENERAL_INQUIRY`; optional child age 2..17; bounded non-authoritative public provenance; lifecycle `SUBMITTED | CONTACTED | CONTACT_VERIFIED | CLOSED`; optional close reason; verification method exactly `ZALO_MANUAL` when verified; immutable source provenance plus version/time.

Lead/Intent store no password, OTP proof, member session, Guardian authority, Student identity, placement, Subscription, Enrollment, Booking, Registration, Attendance or capacity reservation.

## Canonical flow
```text
PINO House / Toppi public form
  -> public acquisition intent
  -> canonical Lead get-or-create by normalized mobile
  -> Intent SUBMITTED
  -> staff contacts family manually, normally Zalo
  -> CONTACTED
  -> CONTACT_VERIFIED or CLOSED
  -> optional later owner-controlled Registration / Enrollment workflow
```

`CONTACT_VERIFIED` means commercial contact verification only. It is not Member Authentication and does not prove guardianship.

## Public contract
F0 anonymous submission requires an opaque idempotency key and accepts only mobile, source brand/surface, intent kind, optional child age, and bounded public provenance. It returns only opaque Lead/Intent IDs, current intent status, and `nextStep = MANUAL_CONTACT`.

There is no anonymous Lead lookup, phone-existence oracle, or public search/list endpoint. Same idempotency key with changed payload fails closed.

## Staff contract
Authorized staff may read a bounded acquisition queue/detail projection and transition an Intent through the approved lifecycle. Staff cannot use this feature to create or infer Student/Parent/Guardian/Enrollment/Registration state.

F0 commands: `markContacted`; `verifyContact(method=ZALO_MANUAL)`; `closeIntent(reason)`; `archiveLead(reason)` only when no non-closed Intent remains. Transitions are versioned/idempotent/audited and history is retained. A later accepted public submission for the same normalized phone may reactivate an archived Lead to `ACTIVE`; the reactivation is explicit and audited, and the prior archive time/reason remains retained in append-only audit provenance.

## Integration boundary
PINO House and Toppi web/BFF code are adapters only. They may render different copy/art and collect different bounded context, but both call the same Core public Lead contract after cutover.

The current Open Studio `hold-request` may remain as a temporary adapter during migration. Cutover stops Notion from being canonical Lead authority. If a family later chooses a specific Open Studio session, the adapter or staff workflow calls existing `PLT-OPEN-STUDIO` / `PLT-PARTICIPATION` Registration separately. F0 does not automatically create or link Registration.

Toppi discovery remains governed by ADR 0039: Lead is optional acquisition context, never a prerequisite or authority for Open Studio Registration, Attendance, or Toppi Enrollment.

## Platform Foundations Review
### F1. Domain Authority and Canonical Identity
COMPLETE. Lead/Intent own commercial intent only; domain Registration/Enrollment and identity retain ownership.
### F2. Access Control, Actor Context, and Trust Zone
COMPLETE. Anonymous transport is create-only and enumeration-safe. Staff reads/mutations require existing BO surface entitlement plus dedicated acquisition permission. Phone never authenticates.
### F3. Lifecycle and Time
COMPLETE. Lead and Intent lifecycles are explicit. Contact verification time differs from record and later participation time.
### F4. Mutation Safety, Idempotency, and Concurrency
COMPLETE. Public submit and staff mutations require command idempotency; versioned transitions fail on stale state; Lead get-or-create/reactivation + Intent create is one finite D1 transaction; staff mutation receipts are reserved against expected pre-state so concurrent retries cannot duplicate evidence or false-succeed.
### F5. Audit and Change Provenance
COMPLETE. Audit records IDs/source/status/correlation without raw phone. Canonical rows retain normalized contact needed for follow-up; archive and reactivation events retain bounded archive provenance even when current Lead fields return to ACTIVE state.
### F6. Policy, Configuration, and Decision Ownership
COMPLETE. Lifecycle vocabulary is invariant. Rate/Turnstile thresholds and Zalo destination are deployment/application config. No Policy Center stream in F0.
### F7. Errors, Observability, and Operational Failure
COMPLETE. Stable failures distinguish invalid input, replay mismatch, stale lifecycle version, invalid transition, authorization denial and dependency failure. Public errors do not reveal whether a phone exists.

## Acceptance criteria
- PINO House and Toppi submit into one canonical Lead/Intent contract.
- One normalized mobile reuses one Lead without becoming identity/authentication.
- Every accepted public submission creates exactly one idempotent Intent with source provenance.
- Manual Zalo contact can progress `CONTACTED -> CONTACT_VERIFIED` without member/learner state.
- No Lead action reserves capacity or creates Registration/Booking/Enrollment/Subscription.
- Anonymous clients cannot search, enumerate, or read Leads.
- Staff lifecycle transitions are authorized, versioned, idempotent and audited.
- Existing Open Studio/Toppi authorities remain unchanged.

## Non-goals
Full CRM scoring, automated messaging/Zalo API, marketing automation, pipeline forecasting, payments, member auth, identity resolution, Student creation, domain participation/enrollment creation, automatic conversion, adult Afterwork acquisition, production deploy, or remote D1 mutation.

## Technical readiness
`LOCAL_INTEGRATED` for the bounded F0 Core persistence/application/public+staff transport. Local full verification is green; exact-head CI and independent PRE-MAIN audit remain merge gates. Website cutover stays a later integration packet.

## Pancake-first external identity extension

The legacy anonymous F0 public intake remains phone-keyed for compatibility until a separately reviewed cutover. For omnichannel acquisition through Pancake, PLT-LEAD also owns an additive external identity layer whose canonical key is `(provider, provider page/account, provider customer, channel)`. Phone and email attached to that external identity are lookup/enrichment media only: they are normalized and searchable but MUST NOT collapse two distinct provider identities.

One external identity may bind to at most one Acquisition Lead. One Lead may bind multiple external identities/channels. The first successful external-identity→Lead binding is append-only and emits exactly one PII-minimized audit event; idempotent retries do not duplicate that evidence. This extension does not store conversation identity, deep links, webhook delivery state, Parent/Guardian/Student identity, or automatic conversion; those require separate reviewed slices. Pancake remains the conversation system of record while PAP/PINO owns Lead lifecycle and later journey conversion.

## Pancake Channel + Conversation extension

A later additive PLT-LEAD slice builds on the external-identity foundation with a bounded Pancake Channel registry and Conversation projection. The stable provider page ID is named `providerPageId` in application contracts and remains identity material; it is not a Pancake route locator or username.

`PancakeChannel` is keyed by stable `providerPageId`, carries the normalized channel kind, operator-facing display name, enabled state, discovery provenance, timestamps and version. A singleton setting controls whether trusted observations may auto-materialize previously unknown channels. Settings and channel configuration commands are versioned, idempotent and audited.

`PancakeConversation` binds one opaque `providerConversationId` to one external identity within a Channel and may retain the exact validated Pancake `providerDeepLink`. The URL path segment is routing metadata only and may rotate independently of `providerPageId`; the link must stay on `https://pancake.vn` and carry exactly one Pancake routing reference (`customer_id` as observed on current webhooks, or `c_id`; when `c_id` is present it must equal the stored opaque conversation reference). A later valid deep link may refresh routing without changing external identity, Lead binding, Channel identity, or Conversation identity.

Pancake remains the message/conversation system of record. PINO stores no message body/history in this extension. BO Lead detail may expose bounded conversation metadata and a safe “Chat trên Pancake” action. Public Pancake webhook ingestion, automatic Lead creation from inbound traffic, Parent/Guardian/Student conversion, and message synchronization remain separate slices.


## Lead CRM Detail / Interest & Follow-up extension

The CRM extension keeps the canonical Lead/Intent ownership boundary intact. AcquisitionLead remains shared identity/history; commercial detail belongs to each AcquisitionIntent. The existing Intent lifecycle SUBMITTED | CONTACTED | CONTACT_VERIFIED | CLOSED remains authoritative and is not replaced by an alternate pipeline state machine.

Each Intent owns exactly one versioned CRM profile. V1 records bounded interest area plus optional canonical references to an active Path, enabled Product Plan, active Center and active Workforce StaffMember owner. It also records one explicit next-follow-up timestamp and an explicit qualification state UNQUALIFIED | QUALIFIED | NOT_A_FIT; NOT_A_FIT requires a bounded reason. Qualification never silently closes an Intent or creates Parent, Student, Registration, Enrollment or Subscription state.

Follow-up evidence is append-only. Authorized BO users may add a bounded manual NOTE or a canonical CONTACT_OUTCOME = CONNECTED | NO_ANSWER | CALL_BACK | NOT_INTERESTED | OTHER. Activity rows retain actor and creation provenance. Note content remains operational CRM data and is deliberately excluded from audit payloads; audit records only bounded mutation type/outcome metadata.

Queue urgency is derived only from explicit Intent closure and nextFollowUpAt: CLOSED | UNPLANNED | UPCOMING | OVERDUE. V1 introduces no hidden SLA, sequence engine, automated messaging, AI scoring or campaign automation. Pancake remains the conversation system of record; existing Chat-on-Pancake deep links remain provider-owned and PLT-LEAD CRM stores no Pancake message body, snippet or attachment.

CRM configuration and activity commands require the existing acquisition.lead.manage BO permission, authenticated user actor, idempotency evidence and CAS/version protection. Catalog reads expose only active/enabled canonical owner, Path, Center and Product Plan options. Manual phone Leads and Pancake external-identity Leads converge on this same Intent-level CRM model; no phone is fabricated for external-identity Leads.

Identity merge/household resolution and Lead conversion into Parent/Student/Subscription remain separate later slices.
