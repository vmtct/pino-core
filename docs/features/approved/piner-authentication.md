---
title: Piner Authentication
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-web
related_adrs:
code_modules:
---

# Piner Authentication

## Intent

Piner authentication must be friendly for parents, secure enough for member data and entitlement operations, and able to improve canonical Student data without turning profile completion into a separate administrative flow.

The target experience is:

Phone number → OTP verification when required → child selection → child date-of-birth confirmation/completion → signed Piner session → Member Space.

## Core principles

### Phone number is an identifier, not a credential

A Parent's mobile number identifies the Parent account and is used to locate the corresponding canonical Parent/Student relationships.

Knowing a phone number alone must never authorize access to member data, Student state, bookings, passes, or writes.

### OTP is the authentication factor

OTP verification proves control of the mobile number.

Initial implementation may use Firebase Phone Authentication / Google Identity Platform, but Pino Core must expose a provider-independent contract so the underlying OTP provider can later be replaced with a Vietnam-local provider such as eSMS without changing Piner business flows.

Conceptual provider contract:

- `sendOtp(phone)`
- `verifyOtp(phone, code)`

Provider-specific tokens and verification state must not become canonical Parent identity.

### Pino Core owns the member session

Successful OTP verification is exchanged for a PINO-owned signed member session.

Piner and public/member surfaces must authorize member operations from this signed session rather than from caller-supplied phone numbers, Student IDs, pass IDs, or provider identity tokens alone.

The session should be long-lived enough to make Piner feel frictionless on a trusted device. The initial policy target is approximately 90 days, subject to later security review and revocation requirements.

Re-authentication should normally occur only when the session expires, the user signs out, the device/session becomes untrusted, or a security-sensitive recovery flow requires it.

## Parent and Student identity model

### Parent account

- Authentication belongs to the Parent account.
- One authenticated Parent may have one or more linked Students.
- The Parent session determines which Students the caller is allowed to access.
- Piner must never authorize a Student merely because the client supplies a valid-looking Student ID.

### Student context

After Parent authentication, Piner establishes one active Student context at a time.

The active Student must come from the authenticated Parent's canonical relationship set.

Changing the active Student changes all learner-specific state, including journey, Subscription, passes, bookings, DOB confirmation state, portfolio, artifacts, and future Pinoria state.

Sibling data must never be merged.

## Date-of-birth confirmation and collection

DOB is not an authentication factor.

It is a child identity-confirmation and canonical profile-completion step performed only after the Parent's phone ownership has been authenticated.

### UX behavior

The UI should ask naturally:

"Ngày sinh của con là gì?"

It should not reveal whether PINO already has the DOB or is collecting it for the first time.

This keeps onboarding friendly and avoids exposing unnecessary information about existing records.

### Student DOB is missing

If canonical `Student.dateOfBirth` is null:

1. Ask for DOB as part of the normal child-entry flow.
2. Store the submitted DOB as the Student's canonical DOB.
3. Record provenance and confirmation metadata.
4. Continue into Piner.

Suggested metadata semantics:

- `dateOfBirth`
- `dateOfBirthSource = PARENT_PINER`
- `dateOfBirthConfirmedAt`

DOB becomes reusable canonical data for future age eligibility, birthday events, birthday overlays, age/stage interpretation, and personalization.

### Student DOB already exists and matches

If the submitted DOB matches the canonical DOB:

- mark/refresh confirmation metadata as appropriate,
- continue into Piner without additional friction.

### Student DOB already exists and conflicts

If the Parent enters a different DOB:

- do not silently overwrite the canonical value,
- allow the authenticated Parent to resolve the conflict through an explicit confirmation UI,
- if confirmed, update canonical DOB and preserve an audit event describing the previous value, new value, authenticated Parent, timestamp, and source,
- if not confirmed, preserve the existing canonical value and surface a suitable follow-up state if needed.

A DOB conflict is a data-quality event, not an authentication failure, because phone ownership has already been verified.

## OTP provider architecture

Pino Core should own an OTP abstraction rather than coupling Piner to a vendor.

### Initial provider

Firebase Phone Authentication / Google Identity Platform is the initial recommended provider for MVP speed.

### Future provider portability

The architecture must allow migration to a local SMS/OTP provider without changing:

- Parent identity,
- Student relationships,
- signed Piner sessions,
- Member Space authorization,
- DOB confirmation behavior,
- downstream entitlement rules.

Provider-specific verification identifiers may be stored only as transient/integration metadata where necessary.

## Abuse and rate-limit baseline

OTP must be protected against resend abuse and SMS traffic pumping.

Initial policy intent:

- Vietnam phone numbers only unless PINO explicitly expands geography.
- Normalize phone numbers before lookup and OTP dispatch.
- Minimum resend cooldown around 60 seconds.
- Bound verification attempts per challenge.
- Rate-limit OTP requests per phone, IP, and device/session context.
- Do not reveal whether a phone number is registered before authentication succeeds.
- Record security-relevant OTP events without logging full OTP codes.

Exact thresholds remain implementation policy and may be tuned without changing the product architecture.

## Session authorization rules

After authentication, server-side authorization must derive access from the signed PINO member session.

For member operations:

- derive Parent identity from session,
- derive accessible Students from canonical Parent↔Student relationships,
- derive eligible passes/bookings/Subscriptions from authorized Student context,
- validate every requested resource against the authenticated context,
- avoid exposing or trusting raw internal record IDs where the client does not need them.

The client may carry opaque public/resource identifiers for UX routing, but possession of an identifier must never imply authorization.

## Legacy public/member migration

Existing public/member flows that use phone numbers or caller-supplied IDs as de facto authorization must not be copied into Piner.

Piner establishes the new canonical member-auth model.

Over time, authenticated member continuation from `pino-web` should move to or reuse the same PINO member session model rather than maintaining a separate phone-only member mechanism.

Public anonymous Open Studio discovery/intake remains separate from authenticated member operations.

## Recovery and exceptional states

MVP should support clear handling for:

- OTP delivery failure,
- wrong/expired OTP,
- rate-limit state,
- authenticated phone with no canonical Parent match,
- authenticated Parent with no linked Student,
- multiple Students,
- missing Student DOB,
- conflicting Student DOB,
- expired/revoked member session.

"No Parent match" and "no linked Student" are onboarding/data-resolution states and should not create records automatically without an explicit approved flow.

## Privacy and UX requirements

- Do not expose whether a mobile number exists in PINO before OTP verification.
- Do not show sibling or Student data until Parent authentication succeeds.
- Do not use DOB as a password, secret question, or fallback authentication factor.
- Do not continuously prompt OTP on a trusted device while a valid member session exists.
- Keep the first-run flow concise and parent-friendly.
- Always make the active Student context visually clear after entry.

## MVP flow

### Returning trusted device

Open Piner → valid PINO session → restore/select active Student → enter Member Space.

### First login / expired session

1. Enter mobile number.
2. Send OTP through configured provider.
3. Verify OTP.
4. Exchange verified provider result for signed PINO member session.
5. Load authorized Students.
6. If multiple Students, select child.
7. Ask/confirm DOB according to canonical Student state.
8. Enter Piner with that Student active.

## Acceptance Criteria

- A phone number alone cannot retrieve member data or authorize member writes.
- A valid OTP verification creates/exchanges into a PINO-owned signed member session.
- An authenticated Parent can only access Students linked to that Parent in Core.
- Client-supplied Student/pass/booking IDs are always authorized against the session before use.
- Missing Student DOB can be collected naturally during first entry and becomes canonical Student data.
- Existing DOB conflicts are never silently overwritten.
- DOB is never treated as an authentication credential.
- Returning users with a valid trusted-device session do not need OTP on every app open.
- OTP provider implementation can be replaced without changing Piner's domain behavior.
- Security logs never store raw OTP codes.

## Non-goals

- Password-based Parent accounts.
- Social login in MVP.
- DOB/security-question fallback authentication.
- Using Firebase/provider identity as PINO's canonical Parent model.
- Automatically creating Parent/Student records merely because an unknown verified phone logs in.
- Defining birthday-event behavior itself; this spec only establishes reliable canonical DOB data for those future policies.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/current/identity-trial.md`
- `docs/features/current/membership-access-booking.md`
- `docs/features/current/open-studio.md`
