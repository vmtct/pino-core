---
title: Public Open Studio Acquisition Runtime Handoff v1
document_type: CODEX_HANDOFF
feature_id: public-open-studio-acquisition
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: BLOCKED_BY_PREREQUISITES
canonical_repo: pino-core
authority: Technical implementation handoff subordinate to the Founder-approved Public Open Studio Acquisition contract
parent_spec: docs/features/approved/public-open-studio-acquisition.md
---

# Public Open Studio Acquisition Runtime Handoff v1

## Purpose

Define the canonical greenfield runtime for low-friction commercial Open Studio acquisition and the private TOS management surface without preserving legacy Notion/member behavior as future authority.

This handoff closes the storage, lifecycle, API, quota, capacity, audit, and TOS permission contracts. It does not authorize production deployment.

## Approved boundary

Two trust lanes remain distinct:

```text
COMMERCIAL LEAD
Session -> phone -> PUBLIC_LEAD -> Public Registration -> seat hold
        -> Zalo/manual contact verification -> confirm -> attendance

EXISTING PINO SPACE
Session -> phone -> PINER_AUTH -> OTP -> PINO member session
        -> authorized Student -> authenticated member Session access/Booking
```

Phone may classify and identify a public acquisition contact. Phone never authenticates a member or authorizes private member data.

## Scope

Implement:

- canonical pre-member acquisition Lead storage;
- privacy-safe `PUBLIC_LEAD | PINER_AUTH` route classification;
- phone-only public Registration submission;
- one-public-registration-per-PINO-week acquisition quota for the unauthenticated lead lane;
- one-use trusted quota override for correction cases;
- capacity hold integration;
- contact verification distinct from confirmation;
- Registration lifecycle through Attendance/No-show/Cancel/Expire/Reject;
- identity-promotion handoff only from trusted Attendance;
- private Core projections/commands suitable for TOS staff management;
- permission declarations required by TOS Access Control;
- pino-web thin-adapter cutover contract.

## Non-goals

- no CRM pipeline/opportunity system;
- no sales automation;
- no Zalo API integration; v1 verification is a trusted staff-recorded action;
- no member OTP implementation in this feature;
- no authenticated Student Booking implementation;
- no billing/subscription logic;
- no Notion compatibility layer;
- no production deployment.

## Dependencies and prerequisites

### Implementation evidence available now

Current Core already proves:

- Session booking windows and database-authoritative capacity;
- 24-hour-or-booking-close capacity holds;
- Registration confirm/cancel/attendance idempotency patterns;
- Attendance -> identity-promotion composition;
- D1 atomic writer + audit conventions.

The current `lead_public_registrations` runtime is legacy/reconstructed evidence only.

### Required before full TOS runtime integration

`tos-access-control` must reach `LOCAL_INTEGRATED` before non-Founder staff management commands are wired as a protected TOS capability.

The acquisition schema/services may be implemented locally before that dependency lands, but privileged staff transport must not introduce a new founder-email/role bypass.

### Required before production `PINER_AUTH` release

`member-authentication` must provide a usable authenticated PINO Space entry so an existing-member route does not intentionally dead-end in production.

## Canonical persistence

Do not make the legacy `lead_public_registrations` table the future canonical model. Introduce a clean acquisition model and migrate/retire legacy runtime explicitly.

### `acquisition_leads`

Represents a pre-canonical commercial contact, not a Parent.

Required fields:

```text
id                         UUIDv7 PK
phone_normalized           normalized VN phone, UNIQUE
phone_display              submitted display form
source_channel             open_studio_public
status                     active | converted
created_at
updated_at
```

Rules:

- one normalized phone identifies one acquisition Lead record for public-history/quota purposes;
- this uniqueness does not assert one canonical Parent per phone;
- a Lead is never used as authentication authority;
- `converted` is historical acquisition state only and does not replace Parent/Student identity.

### `public_registrations`

Represents one public acquisition attempt/reservation against one Session.

Required fields:

```text
id                         UUIDv7 PK
lead_id                    FK acquisition_leads
session_id                 FK sessions
status                     holding | contact_verified | confirmed |
                           attended | no_show | cancelled | expired | rejected
participant_name           nullable
participant_date_of_birth  nullable
canonical_student_id       nullable; only after trusted attendance resolution
submission_key_hash        required/unique
submission_fingerprint     required
submitted_at
contact_verified_at        nullable
contact_verified_by_user_id nullable FK users when Access runtime exists
contact_verification_channel nullable; v1 canonical value zalo_manual
confirmed_at               nullable
cancelled_at               nullable
rejected_at                nullable
expired_at                 nullable
attended_at                nullable
no_show_at                 nullable
```

Participant data is optional at submission. Never create fake names or fake dates solely to satisfy storage.

### `public_acquisition_quota_claims`

Represents one weekly acquisition-quota claim attached to one Registration.

```text
id
lead_id
registration_id UNIQUE
week_start_local_date      Monday in Asia/Ho_Chi_Minh
status                     active | consumed | released
created_at
consumed_at nullable
released_at nullable
release_reason nullable
```

Initial approved public acquisition quota is one accepted public Registration per normalized phone per PINO-local Monday-Sunday week.

Concurrency must be database-authoritative. A second active/consumed claim for the same Lead/week is rejected unless a valid override grants an additional slot.

Claim transitions:

- accepted Registration -> `active`;
- attended or no_show -> `consumed`;
- cancelled, rejected, or expired -> `released`;
- confirmation alone does not consume the weekly claim permanently;
- released claims no longer count against the weekly quota.

### `public_acquisition_quota_overrides`

Trusted correction mechanism; not a generic rules engine.

```text
id
lead_id
week_start_local_date
granted_slots              v1 = 1
granted_by_user_id          FK users
reason                     required
created_at
revoked_at nullable
```

Each active override adds one slot for only that Lead/week. Every grant/revoke is authorized and audited.

### Capacity

Reuse the canonical Session/capacity invariant. Evolve capacity-hold persistence so the canonical new `public_registrations.id` is the public-registration source.

Hold rules remain:

- quantity = 1;
- created atomically with accepted Registration + quota claim;
- expiry = `min(submitted_at + 24h, session.booking_closes_at)`;
- `holding` and `contact_verified` keep the active hold;
- confirm turns the hold into confirmed allocation;
- cancel/reject/expire releases the hold;
- confirmation of an expired hold must atomically reacquire capacity or fail `SESSION_FULL`;
- public `remainingSeats` continues to count confirmed allocations + unexpired active holds.

## Legacy migration rule

Migration must preserve any existing legacy Registration/Attendance/audit evidence but must not fabricate participant/contact values.

Preferred greenfield strategy:

1. create the new canonical acquisition tables;
2. keep legacy tables read-only during migration validation;
3. migrate only rows that can be represented faithfully, preserving original IDs where safe or explicit legacy mapping where not;
4. switch runtime services/projections to the new canonical tables;
5. stop all new writes to legacy `lead_public_registrations`;
6. retain legacy evidence until an explicit later archival migration.

If existing production rows cannot be migrated without semantic invention, stop and report rather than invent placeholder data.

## Route classification API

Public endpoint concept:

```text
POST /v1/open-studio/intake-route
Idempotency: not required; read/classification only
body: { phone }
response: { nextAction: "PUBLIC_LEAD" | "PINER_AUTH" }
```

Classification algorithm:

1. normalize phone using the canonical VN-phone normalizer;
2. if any active canonical `parent_contact_identifiers(kind='phone')` mapping exists for that normalized phone, return `PINER_AUTH`;
3. otherwise return `PUBLIC_LEAD`.

Important:

- zero/multiple Parent matches are not disclosed;
- shared-phone ambiguity still returns only `PINER_AUTH`;
- response contains no Parent/Student IDs, counts, names, Membership, Booking, entitlement, or quota data;
- classification does not create a member session and does not resolve a Parent principal;
- server applies public abuse/rate controls and privacy-safe telemetry.

## Public Registration API

Evolve the canonical endpoint to contact-first input:

```text
POST /v1/open-studio/registrations
Idempotency-Key: required
body: {
  sessionId,
  phone,
  participantName?,
  participantDateOfBirth?
}
```

Do not require `contactName` or `childName`.

Transaction for `PUBLIC_LEAD`:

1. normalize phone;
2. re-run existing-member classification inside the command;
3. if now `PINER_AUTH`, do not create a public Registration; return stable route-required outcome;
4. get/create `acquisition_leads` by normalized phone without treating it as Parent identity;
5. calculate PINO-local week start;
6. atomically enforce quota + active override capacity;
7. create Registration in `holding`;
8. create quota claim `active`;
9. create capacity hold;
10. append required audit/business events;
11. persist idempotency receipt/result.

Required stable outcomes include:

- `PINER_AUTH_REQUIRED`
- `PUBLIC_ACQUISITION_QUOTA_REACHED`
- `SESSION_FULL`
- `SESSION_NOT_OPEN`
- `INVALID_PHONE`
- `IDEMPOTENCY_CONFLICT`
- dependency unavailable.

Quota-blocked public response must not reveal private account/member history. pino-web presentation may show `Chat với PINO`.

## Duplicate and idempotency rules

- one idempotency key + same fingerprint returns the same result;
- same key + different fingerprint -> `IDEMPOTENCY_CONFLICT`;
- network retry cannot create another Lead, Registration, quota claim, or hold;
- a different idempotency key for the same phone/week is still subject to weekly quota;
- quota enforcement and hold allocation occur in the same correctness boundary as Registration creation.

## Registration lifecycle

Canonical transitions:

```text
holding -> contact_verified | cancelled | rejected | expired
contact_verified -> confirmed | cancelled | rejected | expired
confirmed -> attended | no_show | cancelled
```

Terminal states:

```text
attended | no_show | cancelled | rejected | expired
```

Rules:

- `contact_verified` is intentionally distinct from `confirmed`;
- v1 contact verification channel is `zalo_manual`;
- verification never issues member authentication/session state;
- confirm after an expired capacity hold must reacquire the seat atomically;
- Attendance is trusted evidence and remains distinct from confirmation;
- no_show does not create identity or Trial;
- attended may invoke the existing identity/Trial owning contracts atomically where eligible.

## Trusted staff commands

Private Core commands, exposed to TOS only through canonical Access Control:

```text
registration.verifyContact(registrationId, channel="zalo_manual")
registration.confirm(registrationId)
registration.reject(registrationId, reason)
registration.cancel(registrationId, reason?)
registration.recordAttendance(registrationId, attended|no_show, provenance)
lead.grantQuotaOverride(leadId, weekStartLocalDate, reason)
lead.revokeQuotaOverride(overrideId, reason)
```

All mutating commands require idempotency keys and state+audit atomicity.

## TOS permissions

Register these stable permissions with Access Control:

```text
open_studio.registration.view
open_studio.registration.verify
open_studio.registration.confirm
open_studio.registration.reject
open_studio.registration.cancel
open_studio.attendance.record
open_studio.lead.view
open_studio.lead.quota_override
```

Do not authorize from role names such as Founder/Manager/TA.

Scope is derived from the target Registration's Session -> canonical Path/RunningClass/Center context. `GLOBAL` applies globally; exact `PATH` and `RUNNING_CLASS` scopes use canonical IDs; unresolved scope context denies rather than guesses.

## TOS read projections

Core must provide private projections sufficient for a staff surface without direct D1 access.

### Registration queue projection

At minimum:

```text
registrationId
leadId
phoneDisplay
participantName?
participantDateOfBirth?
registrationStatus
submittedAt
contactVerifiedAt?
session { id, title, localDate, startsAt, endsAt, pathProgramId, runningClassId }
hold { status, expiresAt? }
quota { weekStartLocalDate, claimStatus }
canonicalStudentId?   // only after trusted resolution and only to authorized staff
```

Support server-side filters for status, Session/date range, Path/RunningClass and phone search where authorized.

### Lead projection

At minimum:

```text
leadId
phoneDisplay
status
createdAt
registrationHistory[]
currentWeekQuota { used, limit, activeOverrides }
```

This is an acquisition-history projection, not a CRM opportunity pipeline and not a member profile.

## TOS UX contract

Initial staff surface may remain compact:

```text
Open Studio
  -> Registrations
     -> queue/list
     -> Registration detail / Lead history drawer
```

Quick actions when authorized:

- Xác minh Zalo
- Xác nhận
- Từ chối
- Huỷ
- Đã đến
- Không đến
- Cho thêm 1 lượt tuần này

TOS renders Core state and invokes Core commands. It never calculates quota, availability, identity resolution, or lifecycle transitions locally.

## pino-web cutover

Commercial web owns only presentation and same-origin adapters.

Target flow:

```text
select Session -> phone
  -> Core intake-route
     PUBLIC_LEAD -> submit Core public Registration
     PINER_AUTH  -> navigate to PINO Space OTP entry
```

Retire the legacy Notion-backed `/api/open-studio/book` write path. Do not port its Notion capacity/pass/member logic into the new adapter.

Production enablement remains behind explicit release governance.

## Audit events

Stable business/security-relevant events include at least:

```text
OPEN_STUDIO_LEAD_CREATED
OPEN_STUDIO_REGISTRATION_SUBMITTED
OPEN_STUDIO_CAPACITY_HELD
OPEN_STUDIO_CONTACT_VERIFIED
OPEN_STUDIO_REGISTRATION_CONFIRMED
OPEN_STUDIO_REGISTRATION_REJECTED
OPEN_STUDIO_REGISTRATION_CANCELLED
OPEN_STUDIO_REGISTRATION_EXPIRED
OPEN_STUDIO_ATTENDANCE_RECORDED
OPEN_STUDIO_QUOTA_OVERRIDE_GRANTED
OPEN_STUDIO_QUOTA_OVERRIDE_REVOKED
```

Audit stores canonical actor/User where staff-authenticated, target IDs, reason/source where required, timestamp and request ID. Do not store OTP/session secrets or unnecessary child/member private data in event payloads.

## Required tests

At minimum:

1. unknown phone route -> `PUBLIC_LEAD`, no private data;
2. one or many Parent phone mappings -> only `PINER_AUTH`;
3. phone-only Registration succeeds without names/Student creation;
4. submit transaction creates exactly one Lead + Registration + quota claim + hold;
5. same idempotency retry returns same result;
6. conflicting idempotency key fails;
7. second public Registration in same PINO week is quota-blocked;
8. cancelled/rejected/expired Registration releases quota claim;
9. attended/no_show consumes weekly claim;
10. authorized override grants exactly one additional slot and is audited;
11. final-seat concurrency cannot overbook;
12. expired hold confirmation reacquires atomically or returns `SESSION_FULL`;
13. contact verification does not create Parent/Student/member session;
14. no_show does not create identity/Trial;
15. attended identity promotion remains transactionally correct;
16. unauthorized/suspended/out-of-scope TOS User cannot view or mutate Registration/Lead state;
17. UI-hidden command called directly still denies without permission;
18. pino-web adapter receives only public-safe route/registration responses;
19. legacy Notion booking path is not invoked by canonical flow.

## Validation

Run repository-standard checks:

```text
npm run verify
local D1 migration apply on a clean database
upgrade test from migrations 0001-0007 with representative legacy Registration evidence
focused acquisition/quota/capacity concurrency tests
TOS protected integration tests once Access Control is available
```

## Rollout order

1. implement new Core schema/services locally;
2. migrate/verify legacy evidence without new legacy writes;
3. implement route-classification + phone-only public Registration locally;
4. integrate Access Control permission registry and protected staff commands after `tos-access-control` is `LOCAL_INTEGRATED`;
5. surface Registration queue/Lead history in TOS;
6. verify `member-authentication` production entry is usable before enabling `PINER_AUTH` commercial redirect;
7. update pino-web thin adapters/UI;
8. independent spec/code/test audit;
9. pre-prod audit;
10. explicit production release + post-release verification.

## Stop conditions

Stop and return to Founder review only if implementation discovers a real product choice, including a need to change:

- one-public-registration-per-week acquisition policy;
- contact verification versus confirmation semantics;
- quota release/consume behavior;
- first-Attendance identity promotion doctrine;
- pre-auth privacy boundary.

Stop for technical resolution rather than inventing behavior if:

- legacy rows cannot be migrated faithfully;
- Access Control principal/scope contract is unavailable for staff commands;
- capacity/quota cannot be made atomic in D1;
- `PINER_AUTH` would expose member data or become authorization;
- implementation requires a new CRM or generic policy engine.

## Definition of Done

The feature is `LOCAL_INTEGRATED` only when canonical Lead/Registration/quota/hold persistence, public route + submission APIs, retry/concurrency correctness, lifecycle/audit, Access-protected staff commands, TOS projections, and required tests pass with no unresolved P0/P1 drift.

Production remains separately governed.