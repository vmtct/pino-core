---
title: Open Studio PLG Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: open-studio-plg
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Open Studio Universal PLG feature
parent_spec: docs/features/approved/open-studio-plg.md
---

# Open Studio PLG Runtime Handoff v1

## Purpose

Authorize Slice E Open Studio Listing, Pass, eligibility, public acquisition, Bring-a-Friend, sibling, claim/settlement, and participation integration after Slices A-C and required Slice D catalog/content linkages are locally integrated.

## Scope

Implement exact experience vocabulary `KHAM_PHA | CAO_CAP | CHUYEN_DE`, Syllabus-resolved Listing semantics, Pass classes `MONTHLY_PATH | BRING_A_FRIEND`, owner/sponsor/intended-participant separation, typed eligibility/action DTOs, public/member/staff flows, and atomic capacity/claim settlement.

## Non-goals

No Free-tier synonym, regular Premium Booking, Service Unit/currency reuse, fake Member/Pass for cold leads, Specialty Entitlement from exposure, duplicate Path/Specialty Listing fields, legacy weekly Explore/access offers/Trial compatibility, general campaign engine, payment, UI, remote migration, or deploy.

## Dependencies and prerequisites

Require locally integrated Session/Syllabus/Specialty/capacity (A), Membership/Subscription/Specialty Entitlement (B), Registration/Booking/Participation/Attendance (C), and Piano repertoire linkage from D for Piano `CHUYEN_DE`. Consume Policy Center, member authentication, Access Control, Center/time, audit/errors through contracts.

## Module and ownership boundary

Open Studio owns Listing, Pass issue/claim/settlement history, and PLG eligibility/exposure decision. Delivery owns Session/capacity; Catalog/Piano owns Syllabus-to-Specialty resolution; Participation owns Registration/Booking/Attendance; Membership owns House/Subscription/Entitlement; Policy Center stores versions.

## Canonical model and contracts

`open_studio_listings` always stores Session, experience type, booking-window bounds, lifecycle `DRAFT | PUBLISHED | CLOSED | CANCELLED`, revision/provenance. For `HOUSE_PATH`, it also stores the existing legacy Syllabus reference and Path/Specialty resolution remains unchanged. For separately approved `OPEN_STUDIO_DISCOVERY`, legacy `syllabus_id` is null and curriculum identity is the Session-bound exact shared `learningSyllabusVersionId`; Path is not resolved or projected. `CHUYEN_DE` remains a House-path concern in this handoff; TPP-OS F0 discovery uses `KHAM_PHA`.

`open_studio_passes` stores class, owner Membership, sponsor Student where applicable, Path scope where applicable, policy issue-period identity, effective/expiry, issue policy/version/source and lifecycle/history. A claim/settlement table or bounded append-only movements records intended participant Student/Registration, Listing/Session, `RESERVED | CONSUMED | RELEASED`, reason/time, and unique active/settled identity. Expiry is derived from time; no status cron is required.

E0 clarification: Listing lifecycle is exactly `DRAFT | PUBLISHED | CLOSED | CANCELLED`; booking-window phase and Session lifecycle remain independent derived inputs and `WITHDRAWN` does not exist. Monthly Path issuance resolves Center through an explicit effective House Membership + Path Open Studio assignment. Bring-a-Friend resolves Center through a separate effective sponsor House Membership assignment. Neither is a general home-Center relation or derived from source Attendance, and issued Passes snapshot the issuance Center. Both V1 classes use one immutable row per right and Center-local `YYYY-MM` period identity; Center or Policy changes never multiply an already-issued period. Bring-a-Friend V1 is explicitly monthly, cross-Path, quantity-configurable, valid for the exact sponsor-Center calendar month, non-carrying, and creates no guest identity until later claim/admission.

E1A clarification: a Pass Claim becomes `RESERVED` only in the same atomic boundary that confirms its dated Booking or Registration and acquires final C0 capacity; pending requests do not hold Pass authority. V1 redemption Center is the Pass issuance Center. `OWNER` uses Booking, while every `SIBLING` and `GUEST` uses Registration. A canonical sibling Claim may retain the explicitly validated sibling Student ID, but Registration resolution remains deferred until qualifying PRESENT settlement. Same-Path active Premium `CAO_CAP` Pass admission is rejected, and Public Acquisition creates a confirmed Registration without a Pass or Claim.

E1B clarification: legitimate pre-settlement Booking or Registration cancellation atomically releases its `RESERVED` Claim; PRESENT, ABSENT, and Registration no-show atomically consume it with stable reason `RESERVATION_SETTLED`. Claim consumption records reservation use rather than participant outcome, so explicit no-show void followed by PRESENT correction keeps the same Claim `CONSUMED` and derives current outcome from Attendance/no-show provenance. `CLOSED` stops new claims while preserving confirmed reservations and their settlement authority; `CANCELLED` atomically cancels unsettled reservations and releases reserved Claims, and is rejected when consumed history exists. Session cancellation uses the same bounded reconciliation while remaining Delivery lifecycle authority.

F1C4A clarification: an authenticated Parent is a canonical consumer command actor and is never represented as a Staff Access User. Claim reservation and release provenance supports exactly `ACCESS_USER | PARENT_USER`; historical Staff provenance remains lossless. Any currently effective Guardian may manage a Student's member Open Studio actions in V1, and both sponsor and known sibling authority are re-evaluated at command time. Later consumer cancellation follows current Guardian authority for the sponsor Student rather than exclusive ownership by the original reservation actor; the original actor remains immutable provenance. E1A admission/capacity and E1B settlement/cutoff semantics are unchanged.

Eligibility input for House Pass flows remains actor/principal context, intended participant, sponsor/owner, Listing/Session/legacy Syllabus, Pass/class/period, Membership/Subscription/Specialty/Path context, age/fit, capacity, campaign, Policy/version, and decision instant. `OPEN_STUDIO_DISCOVERY` bypasses House Pass eligibility entirely in F0: public acquisition uses the existing Registration policy/capacity lane, and authorized Student Booking uses PLT-PARTICIPATION directly. Its projection resolves shared Syllabus/Program context but no House Path/Pass state.

Commands: draft/publish/close/cancel Listing; issue monthly Pass deterministically; claim/release/consume; submit public acquisition; sponsor Bring-a-Friend; create sibling Registration; book existing Student; cancel/reject; settle Attendance exposure. Queries: public-safe listings/availability, member opportunities/Pass availability, staff listing/claim status, exposure/conversion projections.

## Bounded Toppi discovery Listing compatibility

The separately approved `TPP-OS` F0 handoff may extend the existing Listing repository/service only to consume Delivery's `OPEN_STUDIO_DISCOVERY` Session mode. Existing House Listing behavior remains unchanged.

For a discovery Session, the Listing keeps the ordinary `session_id`, legacy `syllabus_id` is null, and the exact shared Syllabus version is inherited from the Session's `learning_syllabus_version_id`. Publish validation must resolve that version through `PLT-SYLLABUS`, require `PUBLISHED`, and for TPP-OS require owner type `TOPPI_PROGRAM` with a valid TPP-ENR ProgramCode. The service must never manufacture a House `path_program_id` or query Toppi paid-learning persistence.

Public projection branches by Session mode: current House DTO behavior remains Path-backed, while discovery DTO omits House Path entirely and uses only bounded shared-catalog/ProgramCode presentation. Existing House member/home/Pass opportunity readers remain `HOUSE_PATH`-only and filter discovery listings before Path/Pass logic. Pass claim services must fail closed for discovery mode; public acquisition may still use the existing Registration path, and authorized Student Booking remains a direct PLT-PARTICIPATION concern.

An additive/rebuild migration may make legacy `open_studio_listings.syllabus_id` nullable only with an explicit dual-mode check that preserves every existing House row and current Session/legacy-Syllabus validation. No existing Listing is auto-converted.

## Persistence and migration

Slice E creates greenfield tables only. Enforce Listing reference/lifecycle, one policy-period issue identity per owner/Path/class, one active claim per Pass, one final consume, sponsor/participant shapes, and no duplicated resolvable catalog fields. Retire old claims/offers/Trial/Open Studio tables without semantic backfill under Slice A's reviewed reset.

## Access and trust boundary

- Public contracts reveal bounded Listing/opportunity and create rate-limited/idempotent Registration only.
- Parent/member requires authenticated Parent + Guardian for Student; sibling/guest remains Registration.
- Staff uses `open_studio.manage` and `session.participation.manage` with scope/context; learner context uses `student.profile.view`.
- Policy uses BO entry + `learning.policy.manage @ GLOBAL`.
- Contact/name/ID/client counters/campaign content never authorize. Server evaluates Policy, participant, Pass, and hard capacity.

## Lifecycle and time

Listing booking window, Pass policy period/effective/expiry, claim reserve/release/consume, Session occurrence, Attendance settlement, and record time are distinct. Center timezone defines monthly period/cutoff. Valid cancellation before cutoff and PINO rejection/cancellation release; no-show consumes. Historical exposure is immutable.

## Mutation safety, idempotency, and concurrency

Pass issue/claim/release/consume use generic receipts and domain unique indexes. Claim + Booking/Registration + final capacity reservation + audit is one finite D1 batch. Cancellation releases capacity/claim atomically where policy permits. Attendance settlement consumes once. Same-Path active Subscription denies Monthly Pass loophole for regular `CAO_CAP`; approved other Path/sibling/Specialty exploration remains evaluated. `HARD_BLOCKED` always denies; `ABOVE_OPTIMAL` returns warning metadata.

## Audit and provenance

Events: `OPEN_STUDIO_LISTING_PUBLISHED|CLOSED|CANCELLED`, `OPEN_STUDIO_PASS_ISSUED|RESERVED|RELEASED|CONSUMED`, `OPEN_STUDIO_ELIGIBILITY_DECIDED` where material, `OPEN_STUDIO_GUEST_SPONSORED`, `OPEN_STUDIO_EXPOSURE_SETTLED`. Record bounded owner/sponsor/participant reference, Path where applicable, legacy/shared Syllabus provenance as appropriate to Session mode, Specialty where applicable, experience/class/period, Session, policy/campaign, capacity/consequence, reason/time/correlation without unnecessary PII.

## Policy and configuration implications

Implement the four exact streams in the shared plan: `open_studio.monthly_path_pass.v1`, `open_studio.bring_a_friend.v1`, `open_studio.public_acquisition.v1`, `open_studio.cancellation.v1`. Open Studio validates/resolves them; Policy Center does not interpret payload semantics or add generic target inheritance. Rate-limit infrastructure is deployment config.

## Team Surface Decision

```yaml
surface: DUAL
primary_device: DESKTOP
tos:
  app_family: LOP_HOC
  entry_context: authorized materialized Open Studio Session
  footer_items: []
  theme: inherited LOP_HOC
  primary_action: participant operations
  capture_requirements: [registration and participation context]
bo:
  sidebar_group: Learning
  subnavigation: Open Studio
  primary_layout: QUEUE
shared:
  permission_context: open_studio.manage/session.participation.manage plus scope
  cross_domain_links: Session, Syllabus, Student, Registration, Booking, Specialty
founder_layout_review: PENDING
```

Core runtime only; Piner/public/TOS/BO presentation is a later surface slice.

## Errors and observability

Use `OPEN_STUDIO_PASS_UNAVAILABLE`, `OPEN_STUDIO_PASS_EXPIRED`, `OPEN_STUDIO_INELIGIBLE`, `OPEN_STUDIO_CLAIM_CONFLICT`, plus hard-capacity and generic validation/forbidden/stale/idempotency/policy/dependency errors. Metrics cover listing/eligibility/claim/release/consume/exposure/conversion/denial without guest/child PII.

## Required tests

Cover exact vocabulary; Listing Specialty resolution for Piano/Art; lifecycle/window; all four policies and historical versions; cold lead no Member/Pass; monthly issue uniqueness; Bring-a-Friend/sibling actual identity; sponsor/participant mismatch; same-Path loophole deny and allowed cross-sell cases; claim/capacity races; cutoff release/no-show consume/PINO release; `ABOVE_OPTIMAL` versus block; Attendance promotion; permission/guardian/public redaction/rate bounds; legacy concept absence; atomic receipt/audit; fresh migrations.

## Validation commands

Run full `npm run verify`, fresh migrations, feature validators, and Open Studio policy/concurrency/public-contract tests. No remote D1, Cloudflare, or deployment action is authorized.

## Rollout and rollback safety

Slice E follows A-D dependencies and empty/rebased mock state. Cutover requires policy seeds separately approved, public anti-abuse verification, no old route/table reads, integrity/preservation checks, and independent audit. Production backup/traffic steps need separate authority.

## Implementation stop conditions

Stop if Syllabus cannot deterministically resolve Path/Specialty; prerequisites are absent; implementation needs old Explore/Trial semantics, fake identity, Pass as currency, hard-capacity bypass, a new experience enum/policy payload, or non-atomic/multi-database work.

## Definition of Done

Slice E domain/schema/contracts/tests are locally integrated with deterministic listing/eligibility/claim/settlement, exact Policy/permissions, no legacy semantics, full verification, and no unresolved P0/P1 drift.

## Independent audit

A fresh reviewer traces Listing/Pass/participant/capacity/settlement/Policy invariants through exact schema/source/tests and public privacy controls before merge or environment mutation.
