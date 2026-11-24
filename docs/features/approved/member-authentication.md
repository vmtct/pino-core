---
title: Member Authentication and Student Context
feature_id: member-authentication
feature_kind: FOUNDATION
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved future member authentication and Student-context contract
surfaces: piner, pino-core, pino-web
related_adrs: docs/adr/0019-pino-member-authentication-boundary.md, docs/adr/0031-parent-authentication-and-session-foundation.md, docs/adr/0034-zalo-zbs-parent-otp-delivery.md, docs/adr/0035-parent-pin-authentication.md, docs/adr/0043-first-parent-pin-issue-defers-phone-verification.md
code_modules: src/modules/identity, src/transport/http/routes/parent-member-auth.ts, src/integrations/zalo-oa
---

# Member Authentication and Student Context

PAP-2211 · Person-linked Piner User defines the approved [Person mobile field contract](./member-authentication-person-mobile.md) and [Person-linked member Student context](./member-authentication-person-student-context.md) for its successor slices.

## Current implementation authority — Parent PIN v2

ADR 0035 and the Founder-approved Parent Auth v2 instruction supersede OTP as the canonical runtime authentication factor. Canonical login is PHONE plus a six-digit PIN bootstrapped or reset by authorized staff. A temporary PIN is one-time, expires after 72 hours, and establishes only `PIN_CHANGE_REQUIRED`; the Parent must replace it before a normal ninety-day Parent session is issued. Persistent PIN login is provider-independent. Five failures lock the credential for fifteen minutes. Public credential failures are enumeration-safe.

Zalo, SpeedSMS, OA state, and OTP challenge persistence/source remain historical and operational evidence but are not Parent PIN login dependencies. Staff PIN issuance never changes contact verification state. Under ADR 0043, authorized first-time Parent PIN issuance does not require `verified_at` in this phase; reset and recovery retain their verified-contact requirements. The exact runtime authority is materialized in `member-authentication-runtime-handoff-v2.md`, ADR 0035, and ADR 0043.

The OTP-focused material below documents the superseded v1 flow and remains relevant only for historical compatibility, preserved data/source, and unaffected Parent session/Guardian invariants. Where it conflicts with the v2 section, ADR 0035 and the v2 handoff control.

## Historical implementation authority — F1C2A through F1R0A

ADR 0031 and the Founder-approved F1C2A clarification supersede conflicting shared-active-contact wording below. ADR 0034 and F1C2Z1 align newly issued Parent OTP challenges to fifteen minutes while retaining six digits and five failed attempts. Current canonical contact authority permits exactly one non-retired owner per `(identifier_type, normalized_value)` while retaining retired history. F1C2A materializes application and persistence foundations; F1C2B adds the bounded Bearer-based Parent/member HTTP transport; F1C2Z0/Z1 add fail-closed Zalo OA token and production delivery adapters. F1R0A closes anonymous delivery-outcome enumeration and makes the default local-development flow usable.

The V1 public login channel is `PHONE` only. `EMAIL` remains valid canonical Parent contact vocabulary but is not an enabled login channel. Supported PHONE challenge start returns the same bounded `202` handle whether the contact is unknown, retired, belongs to an inactive Parent, or a real delivery succeeds or fails. A real delivery failure still cancels its persisted challenge as `DELIVERY_FAILED`, and verification maps every unusable challenge to the same bounded consumer failure. Development may additionally return `developmentOtp` only when `APP_ENV=development` and the explicit local adapter is effective; staging and production cannot select or expose it.

## Intent

Define the canonical future member-authentication boundary for Parents using Piner/member surfaces: OTP authentication, PINO-owned member session, Parent→Student authorization, one active Student context at a time, and first-activation birth-profile completion.

This specification is Founder-approved behavior. The current release-candidate Core runtime now has provider-neutral PHONE OTP authentication, six-digit challenges with fifteen-minute expiry and five failed attempts, Zalo ZBS production delivery infrastructure, opaque hash-only Parent Sessions with ninety-day absolute expiry, explicit revocation, concurrent Sessions, and per-request Guardian relationship revalidation. Sessions do not slide and have no refresh token. Phone+DOB and thirty-day Parent Session behavior is historical pre-greenfield context, not current release-candidate runtime.

The feature remains `PARTIAL / IMPLEMENTING`: authenticated birth-profile confirmation, active-Student preference/presentation, Piner consumer integration, production provider bootstrap/configuration, operational bot/rate/cost controls, and deployment remain outside the completed Core authentication boundary.

## Approved experience

### First activation

Approved conceptual flow:

`phone -> stage child birth month/year -> OTP verification -> canonical Parent resolution -> PINO member session -> restore/select authorized Student -> commit authorized birth-profile confirmation -> Piner`

Rules:

- asking birth month/year before OTP is a product-sequencing choice, not authentication;
- staged profile input is private temporary state only;
- no canonical Student profile write occurs before successful OTP verification, canonical Parent resolution, and authorization of the target Student;
- the pre-auth flow must not disclose whether PINO already has matching private Student/profile data.

### Returning trusted device

`valid PINO member session -> validate current Parent/Student authorization -> restore last still-authorized Student -> Piner`

No OTP, birth question, or Student chooser should repeat merely because the Parent reopens Piner while a valid session and active Student context remain usable.

### Returning new/logged-out/expired device

`phone -> OTP verification -> canonical Parent resolution -> PINO member session -> restore/select authorized Student -> Piner`

Birth information is not a recurring login factor.

## Authentication boundary

### Phone is an identifier, not a credential

- A normalized phone number may locate candidate Parent contexts.
- Knowing the phone number alone never authenticates a Parent and never authorizes private member state.
- Phone must not expose Student names, Journey, Thành quả, membership/payment history, booking details, or other private account information before authentication, except for a separately governed intentionally coarse public exception.

### OTP is the approved authentication factor

- OTP verifies current possession/control of the entered phone number.
- OTP provider-specific challenge IDs, subjects, tokens, and verification artifacts are replaceable integration state.
- Provider identity never becomes canonical Parent identity.
- Successful provider verification is exchanged into a PINO-owned member session only after safe canonical Parent resolution.
- Raw OTP values must never be persisted in business/audit records or logged.

### Canonical Parent resolution

Authentication must resolve to exactly one canonical Parent/member principal before private member state is exposed or a PINO member session is issued.

Shared phone values remain valid canonical data.

If OTP verification leaves more than one valid Parent candidate:

- do not guess using name, DOB, birth month/year, child age, or other personal data;
- do not expose unrelated Student/member data;
- enter an explicit recovery/resolution state;
- preserve enough provenance to make a later approved resolution explainable.

If OTP verification resolves no approved canonical Parent:

- enter an explicit recovery/onboarding state;
- do not auto-create, auto-merge, or auto-link Parent/Student records;
- a future self-service onboarding path requires its own approved contract.

## PINO-owned member session

The member session is a PINO security object independent from the OTP provider session/challenge.

Approved rules:

- trusted member-session product target: **90 absolute days**;
- session supports revocation;
- secret bearer/session material is never stored in plaintext;
- server-side protected member actions derive the Parent/member principal from the validated PINO session;
- client-provided phone, Student ID, booking ID, subscription ID, or provider token never substitutes for member-session authorization;
- current relationships and owning-domain access rules are evaluated server-side when protected resources are accessed;
- a long-lived session must not freeze stale guardianship, membership, entitlement, or resource ownership.

The exact token format, rotation strategy, cookie/storage mechanism, and cryptographic implementation are technical-readiness decisions provided these invariants remain true.

## Parent and Student authorization

- One authenticated Parent may be related to one or more Students.
- The authorized Student set is resolved from current canonical relationships server-side.
- A caller-supplied Student ID never proves ownership.
- Every learner-specific read/write validates the requested Student/resource against the authenticated Parent and owning-domain rules.
- Revocation/removal of a Parent→Student relationship takes effect server-side even when the client cached a prior Student choice.

### Active Student context

Piner presents one active Student at a time.

- restore the last active Student only if still authorized;
- otherwise require selection from the current authorized Student set;
- switching Students changes the active learner context across Home, Journey, Thành quả, Khám Phá, practice, booking, and future Pinoria projections;
- active-Student preference is bounded presentation/session state, not ownership truth;
- sibling state must never merge.

## Student birth profile

Approved family-facing baseline is birth **month + year**; exact day may remain known when already available or later intentionally collected.

Rules:

- birth information is profile data, not an authentication factor or security question;
- preserve precision explicitly; do not invent a day simply to populate a full-date field;
- month/year staged before authentication is committed only after authenticated Parent resolution + Student authorization;
- existing canonical full-date or month/year data is never silently overwritten by staged input;
- a mismatch is a post-auth profile/data-quality resolution, not an authentication failure;
- profile confirmation/change retains source/provenance and timestamp semantics appropriate to the final technical model.

The relationship between existing full-DOB persistence and the approved month/year family-facing profile requires migration/data-model review before implementation.

## Public Open Studio boundary

A separately governed anonymous Open Studio flow may expose only a coarse eligibility result without OTP when explicitly approved for that trust zone.

That exception:

- does not issue a member session;
- does not authenticate a Parent;
- does not expose Student identity or general member state;
- must never be generalized into other Piner/member flows.

## Domain Rules

1. `pino-core` Identity/Auth owns canonical member-session semantics and Parent→Student member authorization contracts.
2. Parent and Student identities use canonical Core IDs; phone, DOB, birth month/year, OTP/provider IDs, and external tokens are not canonical identity.
3. OTP proves phone possession; it does not by itself authorize an arbitrary Parent record, Student, or resource.
4. Shared-phone ambiguity fails closed into explicit resolution rather than heuristic identity selection.
5. Unknown verified phones do not auto-create, auto-merge, or auto-link canonical identities.
6. One Parent session may authorize multiple Students, but learner-specific operations validate current canonical relationships.
7. Member sessions expire after the approved 90-day absolute target unless revoked earlier; exact implementation may add stronger security controls without weakening the target UX silently.
8. Session validity does not freeze current entitlement or relationship state.
9. Secret session material and raw OTP values are never persisted in plaintext.
10. Birth profile data is not an authentication secret.
11. Pre-auth profile input cannot mutate canonical Student state.
12. Provider integration remains replaceable and must not leak vendor semantics into canonical Parent identity.

## UX Implications

- First activation stays compact: phone, child month/year staging, OTP, then authenticated Student resolution.
- Returning trusted sessions enter Piner directly when the last Student remains authorized.
- Routine re-authentication asks phone + OTP only; birth data does not repeat as a credential.
- Multiple Students are displayed only after Parent authentication and canonical Parent resolution.
- The active Student is always visually clear.
- Ambiguous/unknown verified-phone states use calm recovery/onboarding language without leaking whether other family accounts exist.
- Error copy may distinguish delivery/rate-limit/invalid challenge/session expiry after the server maps them to privacy-safe outcomes.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Canonical owner: `pino-core` Identity/Auth capability.
- Canonical identities: existing Parent, Student, Parent↔Student relationship/guardianship plus PINO member-session security state.
- A Birth Profile representation may be added/refined only as needed to preserve month/year/full-date precision and provenance.
- External references: normalized phone, OTP-provider challenge/subject, device/browser hints, active-Student preference.
- Cross-module consumers such as Membership, Booking, Journey, Collection, Practice, and Explore receive authenticated Parent + authorized Student context through explicit contracts; they do not query Identity persistence directly.
- Historical phone+DOB auth remains migration/cutover evidence only; the current release-candidate member flow is PHONE OTP under ADRs 0019, 0031, and 0034.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

- unauthenticated Parent before OTP/member-session establishment;
- authenticated Parent/member principal;
- learner using the selected Student context under the Parent session;
- OTP provider/system integration.

#### Trust zones

- public/pre-auth: minimal challenge/profile-staging data only;
- authenticated member: only authorized Parent/Student state;
- private integration: provider credentials/challenge diagnostics;
- separately governed Open Studio public exception remains a distinct trust boundary.

#### Authorization model

Member authorization is relationship/ownership-based and owning-domain-rule-based, not TOS role permission.

Every protected member read/write performs server-side session validation and Student/resource ownership validation.

Explicit deny cases include:

- missing, invalid, revoked, or expired member session;
- phone supplied but OTP not verified;
- verified phone with zero approved Parent resolution;
- verified phone with ambiguous Parent resolution;
- requested Student not currently related to authenticated Parent;
- stale relationship removed after session creation;
- pre-auth profile write attempt;
- raw provider token used directly as member-resource authorization.

### F3. Lifecycle and Time

Approved conceptual lifecycles:

- OTP challenge: issued -> verified | expired | exhausted/cancelled;
- member session: active -> expired | revoked;
- staged birth input: staged -> committed after authenticated Student authorization | discarded;
- Birth Profile: current canonical profile with explicit confirmed-change provenance.

Approved member-session TTL is 90 absolute days.

OTP challenge TTL, resend cooldown, attempt window, abuse thresholds, token rotation, and profile-conflict resolution timing are technical/security readiness details. They may be stricter than the product target but must not silently convert birth data back into an authenticator or introduce a conflicting member lifecycle.

### F4. Mutation Safety, Idempotency, and Concurrency

Required invariants:

- OTP send/verify retries cannot create duplicate canonical sessions/effects incorrectly;
- member-session exchange is retry-safe;
- shared-phone resolution never uses first-match/race behavior;
- profile confirmation/update detects stale/conflicting canonical data rather than silently overwriting it;
- relationship authorization is revalidated for protected operations;
- identity auto-create/merge is not an error-recovery shortcut.

Technical readiness must define D1/write boundaries, challenge/session command idempotency, profile conflict strategy, provider retry semantics, and abuse protections before `READY_FOR_IMPLEMENTATION`.

### F5. Audit and Change Provenance

Material provenance must cover at least:

- member-session revocation and security-sensitive session administration;
- explicit ambiguous-identity recovery/resolution when such workflow exists;
- Student Birth Profile confirmation/change with authenticated actor and prior/new precision/value context as appropriate;
- security-abuse/rate-limit events where operationally useful.

Routine successful login may use privacy-safe security telemetry instead of creating a business audit event for every sign-in.

Audit/logging must never store raw OTP codes, provider bearer tokens, member-session secrets, or unnecessary full phone/child data.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- OTP is the approved member authentication factor;
- phone/provider IDs are not canonical Parent identity;
- authentication is not Student/resource authorization;
- birth data is profile data, not an authentication secret;
- shared-phone ambiguity fails closed;
- unknown verified identities do not auto-create/merge;
- caller-supplied Student IDs do not prove ownership;
- session secrets are not persisted in plaintext;
- pre-auth profile input cannot canonically overwrite Student data;
- downstream member authorization derives from current canonical relationships.

#### `POLICY`

- current approved member-session TTL: **90 absolute days**;
- OTP resend/attempt/rate thresholds and any risk-based trusted-session controls may be Identity/Auth policy when historical/business governance is useful, but they are not automatically generic Policy Center fields;
- supported phone geography/normalization may become domain policy if PINO intentionally expands beyond the current market.

Owning domain: Identity/Auth. Policy history/versioning should be introduced only where changing values need historical explainability; do not create a generic auth rules engine.

#### `OPERATIONAL_DECISION`

- support/recovery resolution of an ambiguous authenticated Parent identity under a future approved workflow;
- Parent confirmation of a conflicting Student Birth Profile after authentication.

#### `DEPLOYMENT_CONFIG`

- OTP/SMS provider credentials;
- provider project/tenant IDs;
- secrets/keys;
- provider/service endpoints;
- environment bindings.

### F7. Errors, Observability, and Operational Failure

Stable caller-facing concepts must include privacy-safe forms of:

- authentication required;
- challenge delivery unavailable;
- challenge rate limited;
- invalid/expired/exhausted challenge;
- Parent resolution ambiguous;
- no approved Parent/onboarding result;
- no authorized Student relationship;
- member session expired/revoked;
- profile conflict requiring authenticated resolution;
- provider/dependency unavailable.

Requirements:

- request/correlation IDs across Piner -> Core -> provider where safe;
- provider diagnostics private and secret-redacted;
- no raw OTP/session secrets in logs;
- minimize full phone numbers and child data in diagnostics;
- provider timeout/failure can never create a verified member session;
- if OTP is mandatory for member login, provider health/unavailability must be operationally diagnosable.

## Acceptance Criteria

- Future member authentication uses OTP rather than phone + Student DOB as the credential pair.
- Phone alone cannot authenticate or authorize member state.
- Birth month/year is profile data and is never used as a password/security question.
- First activation may stage birth month/year before OTP, but canonical profile mutation occurs only after Parent authentication and Student authorization.
- A verified phone resolves exactly one canonical Parent before private member state or a member session is issued.
- Shared-phone ambiguity stops in explicit recovery; no heuristic Parent selection occurs.
- Unknown verified phones do not auto-create/merge/link canonical Parent/Student identity.
- PINO owns the member session; approved trusted-session target is 90 absolute days with revocation.
- Member-session secrets are not persisted in plaintext.
- Authenticated Parent accesses only currently related Students; client-supplied Student IDs are validated server-side.
- Returning valid sessions restore the last still-authorized Student without routine OTP/birth prompts.
- Existing canonical birth data is never silently overwritten from pre-auth input.
- OTP provider can be replaced without changing canonical Parent/Student/member-session semantics.
- The anonymous Open Studio coarse-eligibility exception, if present, remains isolated and cannot authorize general member access.

## Non-goals

- Social login.
- Password-based Parent accounts.
- Birth information as fallback authentication/security question.
- Automatic Parent/Student creation or merging from verified phone data.
- Defining the full support/onboarding UX for unknown or ambiguous identities.
- Defining membership Trial duration, Premium lifecycle, Booking eligibility, Journey, Collection, or Practice access behavior.
- Generalizing public Open Studio privacy exceptions to member surfaces.
- Selecting a permanent OTP vendor in product semantics.

## Technical Readiness

`IMPLEMENTING`. The registered handoff has locally integrated the provider-neutral challenge/session foundation, PHONE-only public transport, Zalo OA/token and ZBS delivery adapters, MEMBER Bearer principal, current Guardian authorization, development-only OTP tooling, and privacy-safe anonymous delivery-failure behavior.

Remaining approved implementation work is bounded to authenticated Birth Profile confirmation and consumer active-Student/Piner composition. Production remains separately blocked on provider bootstrap/configuration, Turnstile/rate/cost-abuse controls, exact release audit, and explicit deployment authority. Local implementation status does not assert staging, production, or live-message completion.

## Related

- `../../adr/0019-pino-member-authentication-boundary.md`
- `../current/identity-trial.md`
- `piner-member-experience` proposal during issue #12 reconciliation
- `../../platform-foundations.md`
- `../../feature-governance.md`

## Registry update requirement

Register this feature as `APPROVED / PARTIAL / COMPLETE / IMPLEMENTING` with the existing `READY_FOR_IMPLEMENTATION` handoff. Do not infer staging or production readiness.
