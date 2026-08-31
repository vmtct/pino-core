---
title: Member Authentication Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: member-authentication
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Member Authentication and Student Context spec
parent_spec: docs/features/approved/member-authentication.md
related_adrs:
  - docs/adr/0019-pino-member-authentication-boundary.md
  - docs/adr/0031-parent-authentication-and-session-foundation.md
  - docs/adr/0032-zalo-oa-token-lifecycle.md
  - docs/adr/0034-zalo-zbs-parent-otp-delivery.md
---

# Member Authentication Runtime Handoff v1

## F1R0A release-candidate closure

The V1 public Parent-auth login channel is `PHONE` only. `EMAIL` remains canonical contact vocabulary but is rejected before Parent lookup or delivery. Anonymous supported-PHONE challenge start always returns the bounded accepted handle without exposing Parent/contact existence, delivery attempt, provider result, or OA/token state. Real delivery failure still cancels the persisted challenge as `DELIVERY_FAILED`; later verification maps it into the same bounded unusable-challenge response.

Default development composition uses the explicit local adapter and may include `developmentOtp` in the challenge-start response only when `APP_ENV=development`. The local adapter cannot be constructed for staging or production, and non-development challenge routes reject an injected development-only adapter. Turnstile, operational rate limiting, and cost-abuse controls remain pre-production security hardening, not part of this source closure.

## F1C2A Founder clarification

ADR 0031 and the F1C2A Founder instruction supersede conflicting details in this older broad handoff for the current bounded slice. Active Parent contact ownership is singular, and F1C2A adds no HTTP/cookie/bearer adapter. ADR 0034 and F1C2Z1 supersede the earlier challenge lifetime: newly issued challenges last fifteen minutes with five failed attempts. Provider-neutral delivery, local/test delivery, Parent Session, and current Guardian authorization foundations remain authorized.

## F1C2B transport materialization

F1C2B exposes only this public/member route matrix:

- `POST /v1/parent-auth/challenges` — generic accepted challenge handle for known and unknown contacts;
- `POST /v1/parent-auth/challenges/:challengeId/verify` — bounded verification result containing the opaque Parent Session token once;
- `GET /v1/member/session` — current Parent principal and absolute Session summary;
- `POST /v1/member/session/logout` — replay-safe revocation of the authenticated current Session;
- `GET /v1/member/students` — current authorized Student selector;
- `GET /v1/member/students/:studentId` — current Parent-to-Student authorization proof and the same minimal Student DTO.

Protected routes accept only the strict `Authorization: Bearer <opaque-parent-session-token>` contract. They never accept Parent identity from headers, query, or body, and they do not fall back to Cloudflare Access/Staff identity. Invalid, unknown, expired, and revoked Session secrets map to one consumer-visible authentication failure. Student authorization is re-evaluated from current effective Guardian relationships for each request.

The Student DTO contains only canonical Student ID and display name. F1C2B adds no cookies, refresh tokens, Member Content, Piner, Pass, consumer Open Studio, Parent/Guardian/Student mutation, permission, role, Policy, migration, or binding contract.

Production Parent authentication remains disabled until the governed Zalo adapter has explicit OA bootstrap and runtime configuration. Challenge start and verification also require operational rate/bot protection before production enablement; the five-attempt domain bound is not that operational protection.

## F1C2Z1 production delivery materialization

Zalo ZBS Template Message is the approved production PHONE delivery infrastructure behind `ParentOtpDeliveryPort`. Template `627390` receives exactly one dynamic key, `otp`, containing the unchanged PINO-generated six-digit code. The canonical Parent Auth challenge lifetime is fifteen minutes, aligned with fixed approved template copy. Zalo delivery obtains OA access authority only through ADR 0032, performs one bounded send attempt without ambiguous-outcome retry, and never uses Zalo UID or provider identity as Parent authority. Production remains disabled until OA bootstrap, explicit non-secret/secret runtime configuration, operational rate/bot protection, and release audit are complete.

## Purpose

Implement the first governed Piner-cluster runtime slice: provider-neutral OTP authentication, PINO-owned 90-day member sessions, current Parent→Student authorization, and authenticated month/year Birth Profile confirmation.

Parent-spec authority wins if this handoff conflicts with `docs/features/approved/member-authentication.md` or ADR 0019.

This handoff authorizes **local/canonical implementation work only**. It does not authorize production deployment, remote provider configuration, migration of Piner UI, or removal of the currently implemented phone + child-DOB login path from a live environment.

## Historical current-main mismatch corrected by the release candidate

The pre-greenfield `main` baseline implemented:

- `POST /v1/parent-auth/session` with normalized phone + related Student full DOB;
- session creation directly from that credential pair;
- 30-day absolute session expiry;
- `parent_auth_sessions` with hashed bearer token storage;
- active guardian relationships in canonical Identity data;
- canonical `student_profiles` DOB precision fields.

The current release candidate implements OTP + canonical Parent resolution + PINO-owned 90-day member sessions. Birth data remains profile data, not an authentication factor. Authenticated Birth Profile confirmation and Piner composition remain incomplete broader feature scope, so the feature is `PARTIAL / IMPLEMENTING` rather than production-ready.

Implementation must evolve current-main Identity/Auth; it must not copy pre-Governance Piner runtime code.

## Scope

Implementation agent may implement this slice in `pino-core`:

1. provider-neutral OTP challenge issuance and verification ports;
2. a deterministic **test/local-development OTP adapter only**;
3. additive D1 persistence for OTP challenge/security state and Birth Profile confirmation provenance;
4. issuance/authentication/revocation of new OTP-backed PINO member sessions with 90 absolute-day expiry;
5. safe canonical Parent resolution after successful OTP verification;
6. read contract for the authenticated Parent's currently authorized Students;
7. authenticated month/year Birth Profile confirmation for an authorized Student without using birth data as a credential;
8. stable HTTP contracts under a new `/v1/member-auth/...` namespace;
9. compatibility with already-created legacy bearer sessions during local integration;
10. tests proving privacy, ownership, ambiguity, expiry, revocation, retry safety, and no DOB-as-auth regression.

## Non-goals

Do not implement in this slice:

- production SMS/OTP vendor selection or credentials;
- production deployment or secret configuration;
- self-service creation of Parent/Student/guardianship for an unknown verified phone;
- heuristic shared-phone resolution;
- support-agent ambiguous-identity recovery UI/workflow;
- guardian-management UI;
- Piner production frontend or Household UI;
- Membership, Booking, Journey, Collection, Practice, Campaign, or Content CMS behavior;
- changes to automatic Trial/Experience activation semantics;
- replacing the approved `student_profiles` DOB precision model with another canonical birth model;
- deleting the legacy phone+DOB route during this implementation slice;
- a generic authentication/rules engine;
- a generic rate-limit platform.

## Dependencies and prerequisites

No other new Piner-cluster runtime feature is required before this slice.

Required repository authority:

- `docs/features/approved/member-authentication.md`;
- `docs/adr/0019-pino-member-authentication-boundary.md`;
- current Identity/guardian/session implementation on canonical `main`;
- current structured errors, UUIDv7, audit, and D1 atomic-write foundations.

Implementation must branch from **current canonical `main` after the governance reconciliation PR containing this handoff is merged**, not from `feat/piner-content-cms`, the Piner prototype branch, or another legacy branch.

The approved Zalo ZBS provider configuration and OA bootstrap are **release prerequisites, not local implementation prerequisites**. Local and mocked validation must not require live credentials or messages.

## Module and ownership boundary

Owning capability remains Core Identity/Auth.

Keep the implementation under the existing Identity module unless current-main inspection proves a small `member-auth` sub-boundary materially improves ownership without duplicating Parent/guardian persistence.

Conceptual structure:

```text
src/modules/identity/
  domain/
    member-auth-challenge.ts
    member-session.ts              # may adapt/rename current ParentAuthSession contract
    birth-profile-confirmation.ts
  application/
    member-auth-service.ts
    member-context-service.ts
    birth-profile-service.ts
    otp-provider.ts                # port/interface, not vendor implementation
  infrastructure/d1/
    member-auth-repository.ts
  infrastructure/otp/
    local-otp-provider.ts          # non-production only
```

Adapt exact filenames to repository convention. Do not create a second Parent/Student/guardian source of truth.

Cross-module consumers must use application/domain contracts. They must not query `guardian_relationships`, `parent_contact_identifiers`, challenge tables, or session tables directly merely to authorize a Piner request.

## Canonical model and contracts

### Member Auth Challenge

Canonical Core security object with UUIDv7 identity.

Minimum semantics:

```text
id
normalizedPhone
providerKey
providerChallengeRef
status: PENDING | VERIFIED | EXPIRED | EXHAUSTED | CANCELLED
issuedAt
expiresAt
verifiedAt?
failedAttemptCount
createdRequestId
verifiedRequestId?
```

Raw OTP values are never persisted.

`providerChallengeRef` is replaceable integration state, not Parent identity.

### OTP provider port

Provider-neutral contract equivalent to:

```ts
interface OtpProvider {
  issue(input: { phone: string; challengeId: string }): Promise<{
    providerKey: string;
    providerChallengeRef: string;
    expiresAt: string;
  }>;

  verify(input: {
    providerChallengeRef: string;
    code: string;
  }): Promise<"VERIFIED" | "INVALID" | "EXPIRED">;
}
```

The exact TypeScript shape may follow repository conventions, but Core must own normalized outcomes and must not expose vendor-specific exceptions as public contracts.

### PINO Member Session

Reuse/evolve the existing `parent_auth_sessions` persistence rather than creating a competing durable session store when safely possible.

New OTP-backed session invariants:

- canonical UUIDv7 session ID;
- exactly one canonical Parent principal;
- opaque random bearer/session secret;
- only SHA-256 hash stored in D1;
- `authMethod = OTP` or equivalent provenance;
- optional/source challenge link for explainability;
- **90 absolute-day** expiry from issuance;
- explicit revocation;
- no sliding extension from ordinary use.

Existing pre-cutover sessions retain their stored expiry and may remain authenticatable during compatibility testing. Do not silently rewrite their expiry to 90 days.

### Authorized Student context

Provide an Identity/Auth application contract equivalent to:

```ts
listAuthorizedStudents(parentId): Promise<AuthorizedStudentSummary[]>
requireAuthorizedStudent(parentId, studentId): Promise<AuthorizedStudentContext>
```

Authorization derives from current canonical state:

- Parent active;
- active guardian relationship;
- Student active.

A request-supplied Student ID is only a lookup target and never proves ownership.

The learner-facing summary should expose only fields required for Student switching/onboarding, not internal guardian/audit rows.

### Birth Profile confirmation

V1 does **not** invent a partial day inside `student_profiles` and does not rewrite the canonical DOB precision fields merely because Piner asks month/year.

For current canonical Students:

- authenticated Parent selects an authorized Student;
- submits birth month + year;
- Core compares month/year to the current canonical birth value/precision;
- match -> append durable confirmation provenance;
- mismatch -> return a stable authenticated profile-conflict result and make no Student birth-data mutation.

Add an immutable/additive confirmation record rather than using birth month/year as a login factor.

Conceptual confirmation record:

```text
id
studentId
parentId
birthYear
birthMonth
source = MEMBER_ACTIVATION
confirmedAt
requestId
```

If implementation discovers that current production data contains conflicting DOB semantics not represented by the canonical `student_profiles` precision fields, **stop** and report rather than inventing a day or broadening this handoff into another platform-wide Birth Profile migration.

## HTTP contract

Implement new member-auth routes rather than changing the meaning of `POST /v1/parent-auth/session` in place.

### Issue challenge

`POST /v1/member-auth/challenges`

Request:

```json
{ "phone": "..." }
```

Response contains only generic challenge metadata such as:

```json
{
  "challengeId": "<uuidv7>",
  "expiresAt": "<iso>",
  "resendAfter": "<iso>"
}
```

Do not reveal whether the phone maps to zero, one, or multiple Parents before OTP verification.

### Verify challenge and exchange member session

`POST /v1/member-auth/challenges/:challengeId/verify`

Request contains the OTP code and no Student/DOB credential.

On successful OTP verification:

- exactly one active Parent resolution -> create OTP-backed member session and return opaque session token + expiry;
- zero Parent resolution -> privacy-safe `ONBOARDING_REQUIRED` outcome, no member session;
- multiple Parent resolution -> privacy-safe `RECOVERY_REQUIRED` outcome, no member session.

Never return candidate Parent/Student identities in zero/ambiguous resolution responses.

### Validate/revoke session

`GET /v1/member-auth/session`

`DELETE /v1/member-auth/session`

Use bearer/session handling compatible with current transport conventions. Authentication must also re-check that the Parent principal remains active; a long-lived session must not keep a disabled Parent effectively authorized.

### Authorized Students

`GET /v1/member-auth/students`

Requires valid member session. Returns only currently authorized active Student summaries.

### Confirm Student birth month/year

`POST /v1/member-auth/students/:studentId/birth-profile-confirmation`

Requires valid member session + current Parent→Student authorization.

Request:

```json
{ "birthMonth": 4, "birthYear": 2018 }
```

A mismatch is an authenticated profile conflict, not authentication failure.

Exact response DTO field names may follow existing API conventions, but privacy/authorization semantics above are fixed.

## Persistence and migration

Create the **next available migration number at implementation time** after inspecting current `main`. Do not assume `0008`; legacy `0008_piner_content_registry.sql` has no authority and another canonical feature may claim the next number before implementation begins.

Migration should be additive where practical.

Required persistence capabilities:

1. OTP challenge/security state with canonical UUIDv7 IDs;
2. provider reference/provenance without raw OTP;
3. challenge status/expiry/attempt counters;
4. OTP provenance on newly issued PINO member sessions, preferably by additive columns/linking on existing session storage;
5. immutable/additive Student birth-profile confirmation provenance.

Do not drop existing session rows or rewrite legacy expiry values in this migration.

Do not make raw phone/OTP/provider secrets part of canonical IDs.

Indexes should support:

- challenge lookup by canonical ID;
- recent challenge/rate-limit lookup by normalized phone + issued time;
- active session lookup by token hash;
- current guardian-authorized Student lookup using existing relationship indexes;
- confirmation lookup by Student/Parent when needed.

Migration must pass repository portability verification.

## Access and trust boundary

### Public/pre-auth

Challenge issue/verify endpoints are public trust-zone routes.

Allowed pre-auth data:

- normalized phone necessary for delivery/rate control;
- canonical challenge ID;
- provider integration reference;
- privacy-safe challenge status.

Never expose Parent existence, Student names, Membership, Journey, Booking, or other member data before authenticated Parent resolution.

### Authenticated member

Member session establishes the Parent principal only.

Student/resource authorization remains current relationship + owning-domain authorization.

Explicit deny cases:

- missing/expired/revoked session;
- Parent now disabled;
- Student not currently related to Parent;
- guardian relationship revoked after session issuance;
- inactive Student;
- caller attempts birth confirmation before auth;
- verified phone resolves zero/multiple Parents and caller attempts private member reads;
- provider token/challenge reference supplied as if it were a PINO member session.

### TOS permissions

TOS role/permission scopes are not used for ordinary Parent member authorization in this slice.

## Lifecycle and time

### Challenge

```text
PENDING -> VERIFIED
PENDING -> EXPIRED
PENDING -> EXHAUSTED
PENDING -> CANCELLED
```

No transition reopens a terminal challenge.

Approved v1 security-policy constants for local/canonical implementation:

- challenge maximum lifetime: **15 minutes**;
- resend cooldown for the same normalized phone: **60 seconds**;
- maximum failed verification attempts per challenge: **5**;
- maximum issued challenges per normalized phone in a rolling hour: **5**.

These are Identity/Auth-owned security policy constants, not generic Policy Center values and not deployment secrets. If the eventual production provider has stricter expiry/attempt limits, Core must honor the stricter bound without weakening these protections silently.

### Member session

```text
ACTIVE -> EXPIRED
ACTIVE -> REVOKED
```

New OTP session expiry is 90 absolute days from issuance. Ordinary access does not slide expiry.

### Birth Profile confirmation

Confirmation records are append-only provenance. A mismatch creates no confirmation row and no Student birth-data mutation.

All persisted timestamps are UTC ISO instants unless current repository convention requires another canonical representation. Month/year is a profile value, not an instant/timezone conversion.

## Mutation safety, idempotency, and concurrency

### Challenge issue

Require an idempotency/request key consistent with current transport conventions or add a narrowly scoped equivalent for this command.

- retry of the same command cannot send/create multiple logical challenges;
- an intentional resend uses a new command identity and still obeys cooldown/hourly limits;
- rate-limit check + challenge insertion must be database-authoritative for Core-owned limits.

Provider send occurs outside D1 atomicity. Use an explicit prepared/issued failure model so provider failure cannot leave a challenge that is presented as deliverable/verified. Do not pretend D1 + external SMS is one transaction.

### Challenge verify/session exchange

- terminal/expired/exhausted challenge cannot verify;
- failed-attempt increment and exhaustion must be race-safe;
- successful provider verification may create **at most one canonical member session per challenge**;
- enforce one challenge→issued-session link/uniqueness in persistence;
- a retry after session creation must not create another session; if the original raw token response was lost, return a stable restart/re-auth outcome rather than storing plaintext session secrets to replay them;
- Parent resolution happens after OTP success and must use an exact cardinality check, never first-match behavior.

### Birth confirmation

- requires authenticated Parent and authorized Student inside the command boundary;
- same idempotency key cannot append duplicate confirmation records;
- mismatch is no-write;
- no read-check-write in the frontend may enforce ownership.

Use existing D1 atomic writer/batch conventions where a set of Core-owned statements must commit together. Do not add a generic distributed-transaction abstraction for the OTP provider.

## Audit and provenance

Required business/security audit/provenance:

- member session revoked;
- Birth Profile confirmation appended;
- future support resolution of ambiguous identity is out of scope and therefore no workflow event is added now.

Required privacy-safe security telemetry/diagnostics:

- challenge issued/delivery failed;
- verify success/invalid/expired/exhausted;
- zero/ambiguous Parent resolution;
- rate-limit hit;
- provider unavailable;
- member session issued/expired/rejected where operationally useful.

Routine login events need not all become durable business audit rows. Use structured operational telemetry where sufficient.

Never log/audit:

- raw OTP code;
- raw member-session bearer secret;
- provider bearer secret;
- unnecessary full child data;
- candidate Parent/Student identities in ambiguous public-auth responses.

## Policy and configuration implications

### `INVARIANT`

- OTP is the member authentication factor;
- phone/provider identity is not canonical Parent identity;
- birth data is not an authenticator;
- shared-phone ambiguity fails closed;
- verified unknown phone does not auto-create identity;
- Student authorization derives from current guardian relationships;
- raw OTP/session secrets are not persisted;
- pre-auth state cannot mutate Student profile.

### `POLICY`

Identity/Auth-owned v1 policy constants:

- member session TTL = 90 absolute days;
- challenge TTL = 15 minutes;
- resend cooldown = 60 seconds;
- max failed verify attempts = 5;
- max challenge issues per phone/hour = 5.

Do not route these through Policy Center in this slice.

### `DEPLOYMENT_CONFIG`

- approved Zalo ZBS deployment enablement and OA bootstrap;
- provider credentials/tenant/project IDs;
- provider endpoints;
- environment-specific provider binding/secret names;
- local fake-provider enablement.

The local fake provider must be impossible to select when `APP_ENV=production`.

## Errors and observability

Add stable Identity/Auth error concepts, mapped through existing structured DomainError conventions. Exact enum spelling may follow repository naming, but callers must be able to distinguish at least:

```text
MEMBER_AUTH_REQUIRED
MEMBER_AUTH_CHALLENGE_INVALID
MEMBER_AUTH_CHALLENGE_EXPIRED
MEMBER_AUTH_CHALLENGE_EXHAUSTED
MEMBER_AUTH_RATE_LIMITED
MEMBER_AUTH_PROVIDER_UNAVAILABLE
MEMBER_AUTH_PARENT_AMBIGUOUS        # privacy-safe response maps to RECOVERY_REQUIRED
MEMBER_AUTH_PARENT_NOT_FOUND        # privacy-safe response maps to ONBOARDING_REQUIRED
MEMBER_AUTH_STUDENT_FORBIDDEN
MEMBER_AUTH_SESSION_EXPIRED_OR_REVOKED
MEMBER_AUTH_BIRTH_PROFILE_CONFLICT
MEMBER_AUTH_RETRY_REQUIRES_NEW_CHALLENGE
```

Do not leak D1/provider errors or candidate counts.

Carry request/correlation ID through Core→provider diagnostics when safe. Redact phone values in logs (for example retain only a bounded suffix or a one-way diagnostic hash if needed).

Transient OTP-provider failure should make OTP actions return provider-unavailable; it should **not** mark the whole Core Worker globally unready when unrelated Core domains remain healthy.

## Required tests

At minimum add/replace tests covering:

1. issuing a challenge stores no raw OTP;
2. pre-auth challenge response does not reveal Parent existence;
3. invalid phone format fails validation without account lookup disclosure;
4. challenge TTL, resend cooldown, hourly issue limit, and max attempts;
5. provider invalid/expired/unavailable outcomes map to stable Core errors;
6. successful OTP + exactly one Parent issues one 90-day PINO member session;
7. session secret is opaque and only its hash is stored;
8. OTP session auth + explicit revocation;
9. session does not slide on use;
10. existing legacy sessions retain existing expiry and can remain valid during compatibility integration;
11. disabled Parent fails protected member authentication even with an unexpired token;
12. zero matching Parent after verified OTP yields onboarding-required and no session;
13. multiple Parents sharing the verified phone yields recovery-required and no session;
14. ambiguous resolution never returns candidate Parent/Student details;
15. challenge replay cannot create a second session;
16. concurrent verification cannot create multiple sessions for one challenge;
17. authorized Student list includes only active Students with active guardian relationships;
18. caller-supplied unrelated Student ID is denied server-side;
19. revoking guardian relationship takes effect without recreating the member session;
20. matching birth month/year appends confirmation provenance;
21. birth mismatch returns profile conflict and leaves the `student_profiles` DOB precision fields unchanged;
22. unauthenticated birth confirmation is denied;
23. repeated birth-confirmation command is idempotent;
24. raw OTP/session/provider secrets never appear in audit rows;
25. existing identity promotion, guardian, Trial/Experience evidence, Open Studio, Booking, Session, and media tests remain green.

For concurrency-sensitive tests, use the repository's D1 Worker test environment and prove the database invariant, not merely application-layer branching.

## Validation commands

Implementation agent must run from a clean current-main-derived branch:

```bash
npm ci
npm run types
npm run migrate:local
npm run verify
```

Additionally exercise the new local fake-OTP HTTP flow end to end:

```text
issue challenge
-> verify with local-only OTP
-> receive member session
-> GET session
-> GET authorized students
-> confirm month/year for authorized Student
-> revoke session
-> verify revoked token fails
```

Run the ambiguity and unknown-phone cases through HTTP or integration tests as well as service tests.

## Rollout and rollback safety

This handoff does **not** authorize production rollout.

Implementation/migration must be additive so current runtime remains recoverable while Piner/member consumers are not yet migrated.

Compatibility requirements:

- do not delete existing `parent_auth_sessions` rows;
- do not rewrite their 30-day expiry;
- do not remove `POST /v1/parent-auth/session` in this slice;
- new Piner/member consumers must use `/v1/member-auth/...` once implemented;
- production cutover later requires an explicit release audit covering provider configuration, abuse controls, consumer compatibility, old-route retirement, and rollback.

A later production cutover should first disable new use of phone+DOB authentication, observe OTP/member-session stability, then retire the legacy POST path only after all live consumers are verified migrated. That cutover is outside this handoff.

## Implementation stop conditions

Stop and report instead of inventing behavior if:

- current `main` after reconciliation materially differs from the inspected Identity/session/guardian schema assumed here;
- another merged feature claims or changes the required migration/session tables in a conflicting way;
- implementing month/year confirmation requires inventing a birth day or destructive rewrite of canonical DOB;
- live Zalo provider access becomes necessary to make local/test implementation work;
- a requested adapter would enable fake OTP in production;
- shared phone cannot be resolved by exact cardinality without a new Founder recovery decision;
- an existing live consumer requires immediate destructive change to `/v1/parent-auth/session`;
- safe challenge issue/verify semantics would require storing raw OTP or raw session tokens;
- D1/provider boundaries tempt a false cross-system transaction guarantee;
- any P0/P1 security or privacy concern remains unresolved.

## Definition of Done

This implementation slice is done when:

- provider-neutral OTP port, local/test adapter, and governed Zalo ZBS production adapter exist;
- additive migration applies cleanly to a fresh local D1 and passes portability checks;
- public challenge flow leaks no private identity information;
- exact-cardinality Parent resolution is enforced;
- OTP-backed PINO sessions expire in 90 absolute days, are revocable, and store only token hashes;
- current Parent/guardian/Student authorization is reusable by downstream Piner features;
- month/year Birth Profile confirmation is authenticated, provenance-preserving, and does not mutate full DOB on mismatch;
- all required security/idempotency/concurrency tests pass;
- existing identity/delivery/membership tests remain green;
- `npm run verify` passes;
- implementation docs record any safe technical deviations without changing approved product behavior;
- no production provider/deployment or Piner frontend work is included;
- no unresolved P0/P1 spec, security, privacy, or correctness drift remains.

After local implementation evidence is recorded, update the feature registry to `IMPLEMENTING` / `LOCAL_INTEGRATED` only according to the governance lifecycle; do not infer production readiness.

## Independent audit

Before this feature can advance toward staging/production readiness, a fresh reviewer/agent who did not author the implementation must compare:

```text
member-authentication APPROVED SPEC + ADR 0019 + THIS HANDOFF
        <->
Identity/Auth CODE + MIGRATION + provider adapter boundary
        <->
TESTS + local integration evidence
```

The audit must explicitly review privacy, shared-phone ambiguity, session-secret storage, Student ownership revalidation, challenge concurrency/rate controls, legacy-session compatibility, and absence of phone+DOB authentication in the **new** member flow.
