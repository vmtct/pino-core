---
title: Piner Authentication
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-web
related_adrs: 0012, 0014
code_modules:
---

# Piner Authentication

## Intent

Piner authentication must be friendly for Parents, secure enough for member data and entitlement operations, and able to improve canonical Student profile data without turning profile completion into a separate administrative workflow.

The approved target separates first activation from returning authentication:

- First activation: Phone number → child birth month/year → OTP verification → PINO member session → Student Space.
- Returning trusted device: valid PINO member session → restore active Student → Student Space.
- New device / logged-out / expired session: Phone number → OTP verification → PINO member session → Student Space.

Birth information is part of first-time Student activation/profile confirmation, not a recurring login factor.

## Core principles

### Phone number is an identifier, not a credential

A Parent mobile number may identify one or more canonical Parent contexts, but knowing the number alone must never authenticate a Parent or authorize general member access.

Phone alone must not unlock:

- Student identity/listing;
- Journey or Collection;
- membership/payment history;
- passes/eligibility detail beyond an explicitly approved public exception;
- authenticated booking management;
- profile writes;
- any other member-only action.

### OTP authenticates phone possession

OTP verification proves control of the entered mobile number.

Initial implementation may use Firebase Phone Authentication / Google Identity Platform, but Pino Core must expose a provider-independent contract so the OTP provider can later be replaced without changing Piner business behavior.

Conceptual provider contract:

- `sendOtp(phone)`
- `verifyOtp(phone, code)`

Provider-specific verification identifiers/tokens must not become canonical Parent identity.

### Birth month/year is profile data, not an authenticator

Piner asks for the child's birth month and birth year during first-time activation so the information feels integral to setting up the Student Space rather than like a later optional form.

Birth information may help stage or narrow a Student activation candidate before OTP, but it must never authorize access by itself.

The system must not issue a member session or expose Student/member data solely because phone + birth information matches.

### Pino Core owns the member session

Successful OTP verification is exchanged into a PINO-owned member session after canonical Parent resolution.

Piner and member surfaces authorize operations from this session rather than from caller-supplied phone numbers, Student IDs, pass IDs, birth information, or provider identity tokens.

The initial product-policy target is approximately 90 days on a trusted device, subject to security review, explicit revocation, and later versioned policy changes.

Re-authentication should normally occur only when the session expires, the user signs out, the session/device becomes untrusted, or a security-sensitive recovery flow requires it.

## Explicit Open Studio guest privacy exception

The approved Open Studio guest eligibility pre-check is a narrow exception to the general rule above.

For that public flow only:

- the guest may enter a phone number without OTP;
- Core may return only the coarse weekly Free Open Studio eligibility outcome needed to decide whether a new request may proceed;
- the flow may state that this week's Free Open Studio is already confirmed and therefore another Free request cannot be created;
- it must not reveal Student identity, Session details, booking time/date, account history, Journey, Collection, payment, or general member state;
- it must not create a PINO member session or authorize authenticated member actions.

This exception is governed by `open-studio-guest-eligibility.md` and ADR 0012. It must not be generalized to other member flows.

## Parent and Student identity model

### Parent account

- Authentication belongs to the Parent account/context.
- One authenticated Parent may be linked to one or more Students.
- The Parent session determines which Students the caller may access.
- Piner must never authorize a Student merely because the client supplies a valid-looking Student ID.

### Shared phone values

Canonical Parent records may share the same phone number.

OTP proves possession of the phone but does not by itself justify choosing one Parent record heuristically.

If OTP verification leaves multiple canonical Parent candidates:

- do not guess from names, DOB, or similar personal data;
- do not expose unrelated Student/member data;
- enter an explicit account-resolution/recovery state after OTP;
- preserve auditability of the resolution.

Exact recovery UX may be implemented later, but silent heuristic Parent selection is prohibited.

### Student context

After Parent authentication, Piner establishes one active Student context at a time from the authenticated Parent's canonical relationship set.

Changing the active Student changes all learner-specific state, including Journey, Subscription, Explore eligibility/bookings, Birth Profile confirmation state, Collection, Artifacts, and future Pinoria state.

Sibling data must never be merged.

### Remember the active Student

Piner should remember the last active Student on a trusted session/device.

Normal app opens should return directly to that Student Space without repeatedly asking the Parent to choose a child.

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

The system must never silently convert month/year-only data into an invented date such as the first day of the month.

### Why month/year is the baseline

Month/year is sufficient for current needs such as:

- age/stage interpretation;
- birthday-month grouping;
- birthday event/overlay eligibility;
- future age-based program eligibility;
- Parent-friendly personalization.

Exact birth day is optional enrichment unless a future approved policy genuinely requires it.

## First-time activation flow

### UX sequence

1. Enter mobile number.
2. Ask for child birth month and birth year.
3. Stage/use the information only to prepare a Student activation candidate; do not expose private Student data yet.
4. Ask the Parent to verify the mobile number with OTP.
5. On successful OTP verification, resolve the canonical Parent context safely.
6. Establish the PINO member session.
7. Resolve the authenticated Parent's linked Students server-side.
8. Commit/confirm the staged Birth Profile only after successful Parent authentication and Student authorization.
9. Establish the active Student and enter Piner.

Suggested UI wording:

- `Con sinh tháng nào?`
- `Năm sinh?`
- `Xác nhận số điện thoại để hoàn tất`

The UI should not reveal before OTP whether PINO already had matching Student/profile information.

### Existing canonical month/year matches

If staged month/year matches the Student's canonical Birth Profile:

- preserve the canonical value;
- mark/refresh Parent confirmation metadata as appropriate after successful OTP;
- continue without additional friction.

### Canonical Birth Profile is missing

If the authorized Student has no canonical birth month/year:

1. Stage the submitted month/year before OTP.
2. Do not write it canonically yet.
3. Send and verify OTP.
4. After successful Parent authentication and Student authorization, commit the staged month/year.
5. Record provenance and confirmation metadata.

If OTP is not completed, discard the staged value.

### Existing canonical month/year conflicts

A Birth Profile mismatch must never silently overwrite canonical data.

Before OTP, do not reveal the conflict if doing so would disclose Student/profile information.

After successful Parent authentication:

- surface an explicit confirmation/update step if needed;
- allow the Parent to confirm the newly entered month/year;
- preserve an audit event containing previous value, new value, authenticated Parent, source, and timestamp;
- preserve the existing canonical value if the Parent does not confirm the update.

A Birth Profile conflict is a data-quality event, not an authentication failure.

## Open Studio progressive profiling

Open Studio may collect a child's age before Piner activation.

Age can suggest/prefill a likely birth year, but age alone cannot establish canonical birth year because the child's birthday may or may not have occurred in the current calendar year.

Therefore:

- Open Studio age = acquisition-stage hint;
- Piner birth month/year confirmation = canonical Birth Profile baseline;
- exact birth day = optional later enrichment.

A year suggested from age must be visibly confirmable and must not be silently written as canonical birth data.

## Multiple Students

Before OTP succeeds, Piner must not expose sibling names or a list of linked Students merely from phone/birth data.

Phone + birth month/year may help stage an activation candidate internally, but ambiguity is allowed and must not force birth data to behave like a credential.

After OTP verifies and the canonical Parent context is resolved:

- load the authorized Student set;
- select/confirm the appropriate Student if needed;
- keep one active Student context at a time;
- remember the selected Student on the trusted session/device.

If the Parent switches to another Student whose Birth Profile has never been Parent-confirmed, Piner may ask for that Student's month/year once without requiring another OTP while the Parent session remains valid.

## Returning authentication

Birth month/year is not asked on every login.

### Returning trusted device

Open Piner → valid PINO member session → restore last active Student → enter Student Space.

No OTP, birth question, or child chooser should appear unless session/context recovery is required.

### New device / logout / expired session

Phone number → OTP verification → resolve canonical Parent context → PINO member session → restore/select authorized Student → enter Student Space.

Do not ask birth month/year again simply because the Parent is re-authenticating.

## OTP provider architecture

Pino Core owns an OTP abstraction rather than coupling Piner to a vendor.

### Initial provider

Firebase Phone Authentication / Google Identity Platform is the initial recommended provider for MVP speed.

### Future provider portability

Architecture must allow migration to a local SMS/OTP provider without changing:

- Parent identity;
- Student relationships;
- PINO member sessions;
- Student Space authorization;
- Birth Profile behavior;
- downstream entitlement rules.

Provider-specific verification identifiers may be stored only as transient/integration metadata where necessary.

## Abuse and rate-limit baseline

OTP must be protected against resend abuse and SMS traffic pumping.

Initial policy intent:

- Vietnam phone numbers only unless PINO explicitly expands geography;
- normalize phone numbers before lookup/dispatch;
- minimum resend cooldown around 60 seconds;
- bound verification attempts per challenge;
- rate-limit OTP requests per phone, IP, and device/session context;
- do not reveal registered-account/Student match state before authentication succeeds, except for the explicit coarse Open Studio guest eligibility exception;
- record security-relevant OTP events without logging full OTP codes.

Exact thresholds remain implementation/security policy and may be tuned without changing product architecture.

## Session authorization rules

After authentication, server-side authorization must derive access from the PINO member session.

For member operations:

- derive Parent identity from session;
- derive accessible Students from canonical active relationships;
- derive membership, Explore eligibility, bookings, Journey, and Collection from the authorized Student context;
- validate every requested resource against the authenticated context;
- avoid exposing/trusting raw internal record IDs where clients do not need them.

Possession of an identifier never implies authorization.

## Legacy public/member migration

Existing flows that use phone numbers or caller-supplied IDs as de facto authorization must not be copied into Piner.

Piner establishes the target canonical member-auth model defined by ADR 0014.

Over time, authenticated member continuation from `pino-web` should move to or reuse the same PINO member-session model rather than maintaining a separate phone-only member mechanism.

Anonymous Open Studio discovery/intake remains separate and may use only the explicit guest eligibility exception defined by ADR 0012.

## Recovery and exceptional states

MVP should support clear handling for:

- OTP delivery failure;
- wrong/expired OTP;
- rate-limit state;
- verified phone with no canonical Parent match;
- verified phone mapping ambiguously to multiple canonical Parent records;
- authenticated Parent with no linked Student;
- multiple Students;
- missing Student Birth Profile;
- conflicting Student Birth Profile;
- ambiguous birth-month/year candidate before authentication;
- expired/revoked member session.

`No Parent match`, `multiple Parent candidates`, and `no linked Student` are onboarding/data-resolution states and must not create/merge records automatically without an explicit approved flow.

## Privacy and UX requirements

- Do not expose general member/account/Student data from a mobile number before OTP verification.
- The only approved no-OTP disclosure is the coarse Open Studio weekly eligibility outcome defined in the separate guest-flow spec/ADR.
- Do not show sibling or Student data until Parent authentication and canonical Parent resolution succeed.
- Do not use birth month/year or exact DOB as a password, secret question, or fallback authentication factor.
- Do not continuously prompt OTP on a trusted device while a valid member session exists.
- Do not ask birth information again on routine returning login once that Student's Birth Profile has been confirmed.
- Keep first activation concise and Parent-friendly.
- Always make the active Student context visually clear after entry.
- Ask for no more birth precision than the product currently needs.

## Acceptance Criteria

- Phone alone cannot establish a Piner member session or authorize member writes.
- Phone + birth month/year alone cannot establish a member session or authorize Student access.
- First activation presents birth month/year before OTP so Birth Profile completion feels integral to setup.
- Missing birth month/year is staged before OTP and committed only after successful Parent authentication and Student authorization.
- Existing Birth Profile conflicts are never silently overwritten.
- Baseline canonical birth data supports month/year precision without inventing a fake day.
- Open Studio age may suggest a likely year but cannot silently become canonical birth data.
- Valid OTP verification can exchange into a PINO-owned member session after safe canonical Parent resolution.
- Shared-phone ambiguity is not resolved heuristically.
- An authenticated Parent can access only Students linked to that Parent in Core.
- Client-supplied Student/booking/resource IDs are always authorized against the session before use.
- Returning users with a valid trusted-device session do not need OTP, birth confirmation, or Student selection on every app open.
- New-device/logged-out returning authentication normally requires Phone + OTP only.
- A Student Birth Profile can be confirmed once and reused for later age/stage/birthday policies.
- OTP provider implementation can be replaced without changing Piner domain behavior.
- Security logs never store raw OTP codes.
- The approved Open Studio guest pre-check may run without OTP only within its coarse disclosure boundary and does not authenticate the Parent.

## Non-goals

- Password-based Parent accounts.
- Social login in MVP.
- Birth information/security-question fallback authentication.
- Requiring exact birth day as baseline Student data.
- Using Firebase/provider identity as PINO canonical Parent identity.
- Automatically creating/merging Parent or Student records merely because an unknown verified phone logs in.
- Generalizing the Open Studio no-OTP privacy exception to other member flows.
- Defining birthday-event behavior itself.

## Related

- `docs/features/approved/piner-member-space.md`
- `docs/features/approved/open-studio-guest-eligibility.md`
- `docs/features/current/identity-trial.md`
- `docs/features/current/membership-access-booking.md`
- ADR 0012 — Open Studio guest eligibility privacy exception.
- ADR 0014 — Piner member authentication boundary.
