---
title: Public Open Studio Acquisition Runtime Readiness
document_type: READINESS_PLAN
feature_id: public-open-studio-acquisition
spec_status: SUPERSEDED
implementation_status: NOT_STARTED
readiness_status: RECONSTRUCTED_ONLY
canonical_repo: pino-core
authority: Technical-readiness queue subordinate to the approved Public Open Studio Acquisition spec
parent_spec: docs/features/approved/public-open-studio-acquisition.md
---

# Public Open Studio Acquisition Runtime Readiness

> Historical readiness analysis only. The parent feature is superseded by `open-studio-plg`, `participation-attendance-visit-diary`, and ADR 0029; this plan must not be promoted into a runtime handoff.

## Purpose

Close the canonical storage and management design for low-friction commercial Open Studio acquisition while keeping implementation blocked until named prerequisites are ready.

This document is not implementation authorization. The parent feature remains `APPROVED_NOT_IMPLEMENTATION_READY` until a final runtime handoff is promoted after prerequisite review.

## Greenfield authority

Founder has confirmed this feature is greenfield. There is no production legacy Registration/Lead dataset that must be preserved or migrated into the future canonical model.

Existing reconstructed tables and services such as `lead_public_registrations` are implementation evidence/scaffolding only. They are not migration authority and do not create a compatibility requirement.

Therefore:

- do not design a data-migration project for historical public Registration/Lead rows;
- do not preserve legacy field requirements merely because reconstructed schema exists;
- create the canonical acquisition model cleanly;
- switch future writes/read projections to the canonical model;
- retire/remove obsolete reconstructed tables and services through normal cleanup once the new runtime is integrated and verified;
- do not fabricate legacy rows, mappings, placeholders, or compatibility adapters.

## Closed architecture decisions

### 1. Two trust lanes

Commercial acquisition and member booking are separate:

```text
NEW / PRE-MEMBER LEAD
Session -> phone -> PUBLIC_LEAD -> Public Registration -> seat hold
        -> Zalo/manual contact verification -> confirm -> attendance

EXISTING PINO SPACE
Session -> phone -> PINER_AUTH -> OTP -> PINO member session
        -> authorized Student -> authenticated member Session access/Booking
```

Phone may classify and identify a public acquisition contact. It never authenticates a member or authorizes private member data.

### 2. Canonical Lead storage

Introduce `acquisition_leads` as the pre-canonical commercial contact record.

Conceptual fields:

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

- one normalized phone identifies one acquisition-history/quota Lead record;
- this does not assert one canonical Parent per phone;
- Lead is never authentication authority;
- `converted` is historical acquisition state only and never replaces Parent/Student identity.

### 3. Canonical Public Registration storage

Do not make reconstructed `lead_public_registrations` the future canonical model. Introduce a clean `public_registrations` model.

Conceptual fields:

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
contact_verification_channel nullable; v1 = zalo_manual
confirmed_at               nullable
cancelled_at               nullable
rejected_at                nullable
expired_at                 nullable
attended_at                nullable
no_show_at                 nullable
```

Phone-only submission is valid. Participant name/DOB are optional at public intake. Never create fake names or fake dates solely to satisfy persistence.

### 4. Weekly public acquisition quota

Use a separate `public_acquisition_quota_claims` record per accepted Registration.

Conceptual fields:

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

Initial acquisition policy is one accepted public Registration per normalized phone per PINO-local Monday-Sunday week.

Claim behavior:

- accepted Registration -> `active`;
- attended or no_show -> `consumed`;
- cancelled, rejected, or expired -> `released`;
- confirmation alone does not permanently consume the weekly claim;
- released claims no longer count against the weekly quota.

Quota enforcement must be database-authoritative under concurrency.

### 5. Manual quota correction

Introduce `public_acquisition_quota_overrides` as a narrow trusted correction mechanism, not a generic rules engine.

```text
id
lead_id
week_start_local_date
granted_slots              v1 = 1
granted_by_user_id          canonical TOS User
reason                     required
created_at
revoked_at nullable
```

Each active override adds one additional public slot only for that Lead/week. Grant/revoke must be authorized and audited.

### 6. Capacity ownership

Reuse canonical Core Session/capacity correctness.

Rules:

- accepted public Registration holds exactly one seat;
- Registration + quota claim + capacity hold are created in one correctness boundary;
- hold expiry remains `min(submitted_at + 24h, booking_closes_at)`;
- `holding` and `contact_verified` retain the active hold;
- confirm converts to confirmed allocation;
- cancel/reject/expire release the hold;
- confirming an expired hold must atomically reacquire capacity or fail `SESSION_FULL`;
- public `remainingSeats` remains confirmed allocations + unexpired active holds.

### 7. Public route-classification API

Target public contract:

```text
POST /v1/open-studio/intake-route
body: { phone }
response: { nextAction: "PUBLIC_LEAD" | "PINER_AUTH" }
```

Classification:

1. normalize phone with canonical VN-phone normalization;
2. if any active canonical `parent_contact_identifiers(kind='phone')` mapping exists, return `PINER_AUTH`;
3. otherwise return `PUBLIC_LEAD`.

Privacy rules:

- zero/one/many Parent matches are never disclosed;
- shared-phone cases still return only `PINER_AUTH`;
- no Parent/Student IDs, names, counts, Membership, Booking, entitlement or quota details are returned;
- classification never resolves/authenticates a Parent principal or issues a member session.

### 8. Phone-only Public Registration API

Target canonical input:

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

Transaction:

1. normalize phone;
2. re-run member-route classification inside the command;
3. if now `PINER_AUTH`, return a stable route-required outcome and create nothing;
4. get/create acquisition Lead by normalized phone;
5. derive PINO-local week;
6. atomically enforce quota + active override allowance;
7. create Registration `holding`;
8. create quota claim `active`;
9. create one capacity hold;
10. append required audit events;
11. persist idempotency result.

Stable outcomes include:

- `PINER_AUTH_REQUIRED`
- `PUBLIC_ACQUISITION_QUOTA_REACHED`
- `SESSION_FULL`
- `SESSION_NOT_OPEN`
- `INVALID_PHONE`
- `IDEMPOTENCY_CONFLICT`
- dependency unavailable.

Quota-blocked public UX may offer `Chat với PINO`, but the server response must not reveal private member/account history.

### 9. Idempotency and duplicate safety

- same idempotency key + same fingerprint returns the same result;
- same key + different fingerprint -> `IDEMPOTENCY_CONFLICT`;
- retry cannot create another Lead, Registration, quota claim or hold;
- a different key for the same phone/week remains quota constrained;
- quota and seat allocation occur in the same correctness boundary as Registration creation.

### 10. Registration lifecycle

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

`contact_verified` is intentionally separate from `confirmed`.

V1 manual verification channel is `zalo_manual`. It never creates member-authentication state.

Attendance remains distinct from confirmation. `no_show` creates no canonical identity/Trial. `attended` may invoke the existing identity/Trial owning contracts where eligible.

### 11. Trusted TOS commands

Core should expose private commands conceptually equivalent to:

```text
registration.verifyContact(registrationId, channel="zalo_manual")
registration.confirm(registrationId)
registration.reject(registrationId, reason)
registration.cancel(registrationId, reason?)
registration.recordAttendance(registrationId, attended|no_show, provenance)
lead.grantQuotaOverride(leadId, weekStartLocalDate, reason)
lead.revokeQuotaOverride(overrideId, reason)
```

All mutations require idempotency keys and state+audit atomicity.

### 12. TOS permissions

Register stable Access Control permissions:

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

Never authorize from role names such as Founder, Manager or TA.

Scope derives from Registration -> Session -> canonical Path/RunningClass/Center context. Unknown scope context denies rather than guesses.

### 13. TOS read projections

Registration queue projection should include at least:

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
canonicalStudentId?  // only after trusted resolution and only to authorized staff
```

Lead projection should include at least:

```text
leadId
phoneDisplay
status
createdAt
registrationHistory[]
currentWeekQuota { used, limit, activeOverrides }
```

Support server-side filters for status, Session/date range, Path/RunningClass and authorized phone search.

This is acquisition history, not a CRM opportunity pipeline and not a member profile.

### 14. TOS UX contract

Initial surface remains compact:

```text
Open Studio
  -> Registrations
     -> queue/list
     -> Registration detail / Lead history drawer
```

Authorized quick actions:

- Xác minh Zalo
- Xác nhận
- Từ chối
- Huỷ
- Đã đến
- Không đến
- Cho thêm 1 lượt tuần này

TOS renders Core state and invokes Core commands. It never computes quota, capacity, identity resolution or lifecycle transitions locally.

### 15. Greenfield bootstrap and cleanup

There is no production legacy Registration/Lead dataset to migrate.

Implementation should:

1. create the canonical acquisition tables cleanly;
2. start canonical writes only in the new model;
3. wire Core public/private projections to the new model;
4. treat reconstructed `lead_public_registrations` and related legacy-only runtime as superseded scaffolding;
5. remove or archive obsolete scaffolding once the canonical implementation is verified and no active code path depends on it.

No migration mapping, historical row preservation, placeholder population, or backwards-compatibility behavior is required for Registration/Lead data.

### 16. pino-web cutover

Commercial web remains presentation + thin same-origin adapter:

```text
select Session -> phone
  -> Core intake-route
     PUBLIC_LEAD -> Core Public Registration
     PINER_AUTH  -> PINO Space OTP entry
```

Retire legacy Notion-backed `/api/open-studio/book`; do not port its Notion member/pass/capacity rules into the new web adapter.

## Audit events

Required stable events include at least:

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

Staff-authenticated events preserve canonical User actor, target, reason/source where required, timestamp and request ID. Do not place OTP/session secrets or unnecessary child/member private data in audit payloads.

## Required tests for eventual handoff

1. unknown phone -> `PUBLIC_LEAD` without private data;
2. one or many active Parent phone mappings -> only `PINER_AUTH`;
3. phone-only Registration succeeds without participant name/Student creation;
4. accepted submission creates exactly one Lead + Registration + quota claim + hold;
5. same idempotency retry returns same result;
6. conflicting idempotency use fails;
7. second public Registration in same week is quota blocked;
8. cancelled/rejected/expired releases quota claim;
9. attended/no_show consumes quota claim;
10. authorized override adds exactly one slot and is audited;
11. final-seat concurrency cannot overbook;
12. expired-hold confirm reacquires atomically or returns `SESSION_FULL`;
13. Zalo verification does not create Parent/Student/member session;
14. no_show creates no identity/Trial;
15. attended identity promotion remains transactionally correct;
16. unauthorized/suspended/out-of-scope TOS User cannot view/mutate Lead/Registration;
17. direct API command denies even if UI action is hidden;
18. pino-web receives only public-safe route/registration responses;
19. canonical flow never invokes legacy Notion booking writes.

## Remaining prerequisites before READY_FOR_IMPLEMENTATION handoff

The storage, lifecycle, API, TOS management and greenfield bootstrap design above is closed. There is no migration-evidence prerequisite.

The feature remains `NOT_READY` only because of these integration prerequisites:

1. **TOS Access Control runtime**
   - `tos-access-control` must reach `LOCAL_INTEGRATED` before non-Founder staff management commands are wired;
   - no new founder-email/role bypass may be introduced just to ship Registrations management.

2. **Member Authentication production route**
   - `member-authentication` must provide a usable PINO Space OTP entry before production enables `PINER_AUTH` redirect behavior;
   - route classification and the `PUBLIC_LEAD` Core runtime may be implemented/tested before that, but production must not intentionally dead-end returning families.

3. **Final implementation handoff**
   - convert this closed readiness plan into a repository-standard `IMPLEMENTATION_HANDOFF` after the prerequisite states above are satisfied or explicitly sliced with safe dependency boundaries.

No further Founder/product decision is currently required. Return to Founder only if implementation would need to change the approved one-per-week public quota, verification-vs-confirmation separation, quota release/consume behavior, first-Attendance identity doctrine, or pre-auth privacy boundary.
