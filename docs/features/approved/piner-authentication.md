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

The target experience separates first-time activation from returning authentication:

- First activation: Phone number → child birth month/year → OTP verification → signed PINO member session → Student Space.
- Returning trusted device: valid signed PINO member session → restore active Student → Student Space.
- New device / logged-out / expired session: Phone number → OTP verification → signed PINO member session → Student Space.

Birth information is part of first-time Piner activation and Student profile confirmation, not a recurring login factor.

## Core principles

### Phone number is an identifier, not a credential

A Parent's mobile number identifies the Parent account and is used to locate the corresponding canonical Parent/Student relationships.

Knowing a phone number alone must never authorize access to member data, Student state, bookings, passes, or writes.

### OTP authenticates the Parent

OTP verification proves control of the mobile number.

Initial implementation may use Firebase Phone Authentication / Google Identity Platform, but Pino Core must expose a provider-independent contract so the underlying OTP provider can later be replaced with a Vietnam-local provider such as eSMS without changing Piner business flows.

Conceptual provider contract:

- `sendOtp(phone)`
- `verifyOtp(phone, code)`

Provider-specific tokens and verification state must not become canonical Parent identity.

### Birth month/year is activation/profile data, not an authenticator

Piner asks for the child's birth month and birth year during first-time activation so the information feels like a required part of setting up the Student Space rather than an optional profile form.

Birth month/year may help resolve or confirm a Student candidate before OTP, but it must never authorize access by itself. OTP remains the factor that authenticates the Parent.

The system must not issue a member session or expose Student/member data solely because phone + birth information matches.

### Pino Core owns the member session

Successful OTP verification is exchanged for a PINO-owned signed member session.

Piner and public/member surfaces must authorize member operations from this signed session rather than from caller-supplied phone numbers, Student IDs, pass IDs, birth information, or provider identity tokens alone.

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

Changing the active Student changes all learner-specific state, including journey, Subscription, passes, bookings, birth-profile confirmation state, portfolio, artifacts, and future Pinoria state.

Sibling data must never be merged.

### Remember the active Student

Piner should remember the last active Student on a trusted device/session.

Normal app opens should return directly to that Student Space without asking the Parent to choose a child again.

If the Parent intentionally switches children, the selected Student becomes the new active Student for subsequent opens.

## Canonical Student Birth Profile

PINO baseline requires birth month and birth year, not a full exact date of birth.

The canonical model must preserve precision rather than inventing a fake day simply to fit a date column.

Example baseline semantics:

- `birthMonth = 7`
- `birthYear = 2024`
- `birthDay = null`
- `birthPrecision = MONTH_YEAR`
- `birthSource = PARENT_PINER`
- `birthConfirmedAt = timestamp`

If an exact day becomes known later, the profile may be enriched:

- `birthDay = 14`
- `birthMonth = 7`
- `birthYear = 2024`
- `birthPrecision = FULL_DATE`

The system must never silently convert month/year-only data into an invented full date such as the first day of the month.

### Why month/year is the baseline

Month/year is sufficient for current PINO needs such as:

- age/stage interpretation,
- birthday-month grouping,
- birthday event/overlay eligibility,
- future age-based program eligibility,
- parent-friendly personalization.

Exact birth day is optional enrichment unless a future approved policy genuinely requires it.

## First-time activation flow

The first-time setup should make birth information feel integral while still preserving real authentication.

### UX sequence

1. Enter mobile number.
2. Ask for child birth month and birth year.
3. Use the information only to resolve/prepare a Student activation candidate; do not expose private Student data yet.
4. Ask the Parent to verify the mobile number with OTP.
5. On successful OTP verification, establish the PINO member session.
6. Resolve the authenticated Parent's linked Students server-side.
7. Commit/confirm the staged birth profile only after successful Parent authentication.
8. Establish the active Student and enter Piner.

Suggested UI wording:

- `Con sinh tháng nào?`
- `Năm sinh?`
- `Xác nhận số điện thoại để hoàn tất`

The UI should not tell the Parent whether PINO already had the birth information or is collecting it for the first time.

### Existing canonical month/year matches

If staged month/year matches the Student's canonical Birth Profile:

- preserve the canonical value,
- mark/refresh parent confirmation metadata as appropriate after successful OTP,
- continue without additional friction.

### Canonical Birth Profile is missing

If the likely Student candidate has no canonical birth month/year:

1. Stage the submitted month/year before OTP.
2. Do not write it canonically yet.
3. Send and verify OTP.
4. After successful Parent authentication and server-side Student authorization, commit the staged month/year.
5. Record provenance and confirmation metadata.

If OTP is not successfully completed, discard the staged value.

This prevents anonymous callers from changing Student data through a public activation form.

### Existing canonical month/year conflicts

A birth-profile mismatch must never silently overwrite canonical data.

Before OTP, do not reveal that a conflict exists if doing so would disclose Student/profile information.

After successful Parent authentication:

- surface an explicit confirmation/update step if needed,
- allow the Parent to confirm the newly entered month/year,
- preserve an audit event containing the previous value, new value, authenticated Parent, source, and timestamp,
- if the Parent does not confirm the update, preserve the existing canonical value.

A birth-profile conflict is a data-quality event, not an authentication failure.

## Open Studio progressive profiling

Open Studio may collect a child's age before Piner exists.

Age can be used to suggest or prefill a likely birth year during Piner activation, but age alone is insufficient to establish a canonical birth year because the child's birthday may or may not have occurred in the current calendar year.

Therefore:

- Open Studio age = acquisition-stage hint.
- Piner birth month/year confirmation = canonical Birth Profile baseline.
- Exact birth day = optional later enrichment.

A suggested year derived from age must be visibly confirmable and must not be silently written as canonical birth data.

## Multiple Students

A Parent may own multiple Students.

Before OTP succeeds, Piner must not expose sibling names or a list of linked Students merely from a phone number.

Phone + birth month/year may help narrow the activation candidate internally, but ambiguity is allowed.

If multiple Students share the same birth month/year, or birth data is missing/ambiguous, Piner should not force birth data to act as a discriminator.

After OTP verifies the Parent:

- load the authorized Student set,
- select/confirm the appropriate Student if needed,
- keep one active Student context at a time,
- remember the selected Student on the trusted session/device.

If the Parent later switches to another Student whose Birth Profile has never been parent-confirmed, Piner may ask for that Student's month/year once. It does not require another OTP while the Parent session remains valid.

## Returning authentication

Birth month/year is not asked on every login.

### Returning trusted device

Open Piner → valid PINO member session → restore last active Student → enter Student Space.

No OTP, birth question, or child chooser should appear unless the session/context requires recovery.

### New device / logout / expired session

Phone number → OTP verification → PINO member session → restore/select authorized Student → enter Student Space.

Do not ask birth month/year again simply because the Parent is re-authenticating.

Birth information is a first-time Student activation/profile-confirmation concern, not a recurring security question.

## OTP provider architecture

Pino Core should own an OTP abstraction rather than coupling Piner to a vendor.

### Initial provider

Firebase Phone Authentication / Google Identity Platform is the initial recommended provider for MVP speed.

### Future provider portability

The architecture must allow migration to a local SMS/OTP provider without changing:

- Parent identity,
- Student relationships,
- signed Piner sessions,
- Student Space authorization,
- Birth Profile behavior,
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
- Do not expose Student identity/birth-record match state before authentication succeeds.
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
- verified phone with no canonical Parent match,
- authenticated Parent with no linked Student,
- multiple Students,
- missing Student Birth Profile,
- conflicting Student Birth Profile,
- ambiguous birth-month/year candidate before authentication,
- expired/revoked member session.

`No Parent match` and `no linked Student` are onboarding/data-resolution states and should not create records automatically without an explicit approved flow.

## Privacy and UX requirements

- Do not expose whether a mobile number exists in PINO before OTP verification.
- Do not show sibling or Student data until Parent authentication succeeds.
- Do not use birth month/year or exact DOB as a password, secret question, or fallback authentication factor.
- Do not continuously prompt OTP on a trusted device while a valid member session exists.
- Do not ask birth information again on routine returning login once that Student's Birth Profile has been confirmed.
- Keep first activation concise and parent-friendly.
- Always make the active Student context visually clear after entry.
- Ask for no more birth precision than the product currently needs.

## Acceptance Criteria

- A phone number alone cannot retrieve member data or authorize member writes.
- Phone + birth month/year alone cannot establish a member session or authorize Student access.
- First activation presents birth month/year before OTP so Birth Profile completion feels integral to setup.
- Missing birth month/year is staged before OTP and committed only after successful Parent authentication and Student authorization.
- Existing Birth Profile conflicts are never silently overwritten.
- Baseline canonical birth data supports month/year precision without inventing a fake day.
- Open Studio age may prefill/suggest a likely year but cannot silently become canonical birth data.
- A valid OTP verification creates/exchanges into a PINO-owned signed member session.
- An authenticated Parent can only access Students linked to that Parent in Core.
- Client-supplied Student/pass/booking IDs are always authorized against the session before use.
- Returning users with a valid trusted-device session do not need OTP, birth confirmation, or Student selection on every app open.
- New-device/logged-out returning authentication normally requires Phone + OTP only.
- A Student's Birth Profile is confirmed once and reused for later birthday-month and age/stage policies.
- OTP provider implementation can be replaced without changing Piner's domain behavior.
- Security logs never store raw OTP codes.

## Non-goals

- Password-based Parent accounts.
- Social login in MVP.
- Birth information/security-question fallback authentication.
- Requiring exact birth day as baseline Student data.
- Using Firebase/provider identity as PINO's canonical Parent model.
- Automatically creating Parent/Student records merely because an unknown verified phone logs in.
- Defining birthday-event behavior itself; this spec only establishes reliable canonical Birth Profile data for those future policies.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/current/identity-trial.md`
- `docs/features/current/membership-access-booking.md`
- `docs/features/current/open-studio.md`
