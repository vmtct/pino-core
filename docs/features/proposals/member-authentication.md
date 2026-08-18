---
title: Member Authentication and Student Context
feature_id: member-authentication
document_type: FEATURE_SPEC
spec_status: PROPOSED
implementation_status: NOT_STARTED
foundation_review_status: IN_PROGRESS
readiness_status: PROPOSAL_ONLY
canonical_repo: pino-core
authority: Governance reconciliation proposal from Piner issue #12; not implementation authority
surfaces: piner, pino-core, pino-web
related_adrs: 0005
code_modules:
---

# Member Authentication and Student Context

## Intent

Define the future canonical member-authentication boundary for Parents using Piner/member surfaces, including authentication, PINO-owned member session, Parent→Student authorization, active Student context, and first-activation profile completion.

This proposal reconciles two different evidence sets:

1. current-main reconstructed behavior: normalized Vietnamese phone + related Student DOB -> opaque Parent session with 30-day absolute expiry; and
2. pre-Governance Piner product evidence: phone identification -> birth month/year staging -> OTP phone-possession verification -> PINO-owned member session, with returning trusted-device reuse and a longer session target.

Neither evidence set is automatically future authority. This document makes the conflict explicit and keeps the feature at `PROPOSAL_ONLY` until Founder review resolves the target behavior.

## Current-state evidence

Current reconstructed Core behavior (`identity-trial-current`) currently states:

- public registration data is pre-canonical until promotion;
- canonical Parent/Student identities are reused or created through explicit identity resolution;
- guardianship is independently revocable;
- Parent auth v1 verifies normalized Vietnamese phone + related Student DOB;
- successful auth issues an opaque bearer session whose token is stored only as SHA-256 hash;
- sessions expire after 30 absolute non-sliding days and may be revoked;
- shared phone values are allowed;
- current auth succeeds only when phone + DOB resolves to exactly one active Parent through an active guardian relationship.

This remains useful current-behavior evidence but has `RECONSTRUCTED_ONLY` readiness, not future implementation authority.

## Reconciled target direction under review

The legacy Piner branch introduced a different product/security target intended to stop treating child birth data as an authentication secret:

### First activation

Conceptual target:

`phone -> child birth month/year staging -> OTP verification -> canonical Parent resolution -> PINO member session -> authorized Student selection/restore -> commit authorized profile confirmation -> Piner`

### Returning trusted device

`valid PINO member session -> restore authorized active Student -> Piner`

No OTP or birth question should repeat merely because the user reopens the application while the canonical session remains valid.

### Returning logged-out/new/expired device

Conceptual target:

`phone -> OTP verification -> canonical Parent resolution -> PINO member session -> restore/select authorized Student -> Piner`

Birth information is profile data, not a recurring authenticator.

This target is a proposal until Founder review resolves the explicit decisions listed below.

## Behavior

### Phone is an identifier, not authorization

- A normalized phone number may locate candidate Parent contexts.
- Knowing a phone number alone must never authorize general member data or member writes.
- Phone lookup must not disclose Student names, membership, Journey, Thành quả, booking history, or other private account state before authentication, except for separately governed intentionally public/coarse exceptions.

### Authentication factor

If the OTP target is approved:

- OTP verifies current control of the entered phone number;
- provider-specific identity/challenge IDs remain external/transient integration state;
- successful provider verification is exchanged into a PINO-owned member session only after safe canonical Parent resolution;
- OTP provider choice must not become canonical Parent identity.

If Founder instead retains current phone+DOB authentication, that decision must be explicitly approved here with corresponding threat/privacy rationale; the legacy OTP target must not be silently mixed with the current flow.

### Parent and Student authorization

- Authentication resolves an external interaction to exactly one canonical Parent/member principal before private member state is exposed.
- The authenticated Parent may access only Students linked through current canonical active relationships.
- A caller-supplied Student ID never proves ownership.
- Switching the active Student changes learner context only within the authenticated Parent's authorized Student set.
- Revocation/removal of a relationship must take effect server-side even if the client cached a Student choice earlier.

### Shared phone values

Shared phone values remain allowed.

Phone possession does not prove which canonical Parent record should be selected when more than one active Parent candidate remains after authentication.

Ambiguity must enter an explicit recovery/resolution state rather than heuristic selection from name, DOB, birth month/year, or other personal data.

Exact recovery UX is deferred; silent heuristic merging/selection is prohibited.

### PINO-owned member session

- The session is a PINO security object separate from OTP/provider session state.
- Server-side member operations derive Parent/member principal from the validated PINO session.
- Client-provided phone, Student ID, booking ID, subscription ID, or provider token is not a substitute for member-session authorization.
- Session tokens/secrets must not be stored in plaintext.
- Sessions must support expiry and revocation.
- Relationship and entitlement checks remain current server-side decisions; a long-lived member session must not freeze stale Student authorization or business entitlements into the token.

### Active Student context

After member authentication:

- resolve the currently authorized Student set server-side;
- restore the last active Student only if that Student remains authorized;
- otherwise require selection from the currently authorized set;
- persist active-Student preference only as bounded presentation/session state, not as ownership truth.

### Student birth profile

The Piner legacy target proposes month/year as the baseline family-facing birth profile rather than requiring an exact day.

If approved:

- preserve data precision explicitly; do not invent a day to fit a full-date schema;
- profile state may carry month/year-only precision and provenance;
- child birth information entered before authentication is staged only and is not committed canonically until the Parent is authenticated and the target Student is authorized;
- a conflict with existing canonical profile data is a post-auth data-quality/profile-update decision, not an authentication shortcut;
- existing canonical data must never be silently overwritten from a pre-auth form.

The relationship between this proposed month/year profile and current full-DOB identity data requires technical/data migration review before implementation.

### Public Open Studio exception

The existing system may contain narrowly approved public Open Studio behavior that exposes a coarse eligibility result from limited public input.

That exception, if retained by its own governed feature, must not be generalized into Piner member authentication. It does not issue a member session or authorize private Student/account data.

## Domain Rules

1. `pino-core` Identity/Auth owns canonical member-session semantics and Parent→Student authorization contracts.
2. Parent and Student identities use canonical Core IDs; phone, DOB, birth month/year, OTP provider IDs, and external tokens are not canonical identity.
3. Authentication and authorization are separate: proving phone possession or satisfying an auth factor does not by itself authorize an arbitrary Student/resource.
4. Shared phone values are valid data; ambiguity must fail closed into explicit resolution rather than heuristic identity selection.
5. One authenticated Parent session may authorize multiple Students, but every learner-specific operation is checked against current canonical relationships.
6. Member sessions expire and can be revoked. Session validity must not freeze stale guardianship, membership, entitlement, or resource ownership.
7. Secret bearer/session material is never persisted in plaintext.
8. Birth profile data is not treated as a password/security question if the OTP target is approved.
9. Pre-auth profile data cannot mutate canonical Student data until Parent authentication and Student authorization succeed.
10. Authentication/provider integration must not leak raw OTP codes, provider tokens, unrelated child data, or sensitive internal diagnostic payloads.
11. Unknown or ambiguous verified identities must not auto-create, auto-merge, or heuristically attach canonical Parent/Student records without a separately approved onboarding/resolution contract.

## UX Implications

- First activation may request only the minimum profile context needed for the active Student setup; it must not disclose whether PINO already has matching private data before authentication.
- A valid trusted member session should return the Parent directly to the last still-authorized Student context.
- Routine returning login should avoid repeatedly asking child birth data if that information is only profile data.
- Error states must distinguish delivery/rate-limit/invalid challenge/identity ambiguity/no Student relation/session expiry without exposing sensitive account existence information pre-auth.
- Multiple Students are selected only after Parent authentication and canonical Parent resolution.
- The active Student must be visually clear after entry.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Canonical owner/module: `pino-core` Identity/Auth capability; exact module boundary to be finalized in technical readiness.
- Canonical entities/IDs: existing canonical Parent, Student, relationship/guardianship identity plus a PINO member-session entity/security record. A new Birth Profile representation may be needed only if current schema cannot preserve required precision/provenance.
- External mappings/presentation identifiers: normalized phone, OTP/provider subject/challenge, browser/device hint, UI active-Student preference.
- Cross-module dependencies and contracts: Identity relationships; member authorization to Membership, Booking/Session, Journey, Collection, Practice, and other owning domains.
- Key gap: current DOB-based auth and proposed OTP/month-year target conflict must be resolved before schema/API authority is finalized.
- Status: `GAP`.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

- unauthenticated prospective/returning Parent before member authentication;
- authenticated Parent/member principal after session creation;
- learner using the active Student context under that Parent/member session;
- system/provider integration for OTP delivery/verification if approved.

#### Trust Zone and Data Exposure

- public/pre-auth boundary: minimal non-sensitive challenge/profile staging only;
- authenticated member/Parent boundary: authorized Student/member data only;
- provider credentials/tokens remain private integration data.

#### Permissions

Member authorization is not modeled as TOS role permission. It is canonical identity/relationship ownership plus owning-domain access rules.

#### Scope

Authorized Student set derived from current canonical Parent↔Student relationships.

#### Context / Ownership Rules

Every protected resource is checked against the authenticated Parent and authorized Student context server-side.

#### UI Visibility

Pre-auth forms and post-auth Student lists are presentation only; server authorization is authoritative.

#### Server Enforcement

- member-session create/exchange;
- member-session validate/revoke;
- authorized Student listing/context restore;
- Student profile read/update;
- all downstream member resource reads/writes.

#### Explicit Deny Cases

- missing/invalid/revoked/expired session;
- phone known but auth factor not verified;
- verified phone with zero canonical Parent resolution and no approved onboarding path;
- verified phone resolving ambiguously to multiple Parent candidates;
- caller supplies Student not related to authenticated Parent;
- stale relationship removed after session issue;
- pre-auth profile submission attempts canonical Student write;
- raw provider token used directly as resource authorization without PINO session exchange.

- Status: `IN_PROGRESS`; target model is clear but factor/resolution details await Founder decision.

### F3. Lifecycle and Time

Potential lifecycles:

- auth challenge: created -> verified | expired | exhausted/cancelled;
- member session: active -> expired | revoked;
- staged profile input: staged -> committed after authenticated authorization | discarded;
- Birth Profile: current canonical value with explicit provenance/history behavior for confirmed changes.

Time semantics needing approval/readiness:

- member session absolute TTL;
- OTP challenge expiry;
- resend cooldown;
- attempt window/rate-limit time basis;
- profile confirmation timestamps;
- PINO-local vs UTC storage/display contract where applicable.

Current main uses 30 absolute non-sliding days. Legacy Piner evidence proposed approximately 90 days on a trusted device. No new duration is approved by this proposal.

- Status: `GAP`.

### F4. Mutation Safety, Idempotency, and Concurrency

Required correctness areas:

- challenge send/verify retries must not create duplicate canonical sessions/effects incorrectly;
- session creation/exchange should tolerate retry safely;
- relationship authorization must be revalidated in protected operations rather than copied into client truth;
- conflicting Birth Profile updates must not silently last-write-win over canonical data without an explicit version/conflict strategy;
- shared-phone ambiguity cannot be resolved through race-prone first-match lookup;
- automatic Parent/Student create/merge is not allowed as a retry fallback.

Technical readiness must define transaction boundaries, challenge/session deduplication/idempotency, profile optimistic/transactional conflict handling, and provider retry semantics.

- Status: `GAP`.

### F5. Audit and Change Provenance

Security/audit events should be minimal and privacy-safe.

Candidate material events requiring technical review include:

- member session issued/revoked;
- ambiguous identity resolution/recovery outcome when a human/system resolves canonical mapping;
- Student Birth Profile confirmed/changed, including actor and prior/new precision/value metadata as appropriate;
- security-relevant rate-limit/abuse events where operationally useful.

Do not store OTP codes, provider bearer tokens, or unnecessary full phone/child data in audit metadata.

Whether successful routine login events belong in append-only domain audit versus security logs should be decided in technical readiness rather than overloading business audit.

- Status: `GAP`.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- phone/provider IDs are not canonical Parent identity;
- authentication is not authorization;
- caller-supplied Student IDs do not prove ownership;
- shared-phone ambiguity fails closed rather than heuristic selection;
- session secrets are not persisted in plaintext;
- pre-auth birth/profile input cannot canonically overwrite Student data;
- downstream member authorization derives from current canonical relationships.

#### `POLICY`

Candidate Identity/Auth policy values, subject to Founder/security approval:

- member-session TTL;
- OTP resend cooldown and attempt/rate thresholds if OTP is approved;
- supported member-auth geography/phone normalization scope where intentionally business-configurable;
- whether a trusted-device/session duration differs by risk/context.

Owning domain: Identity/Auth. These values must be validated and versioned/effective-dated only to the extent needed to explain security/business behavior. They are candidates for policy governance, not automatically generic Policy Center fields.

#### `OPERATIONAL_DECISION`

- explicit support/recovery resolution of an ambiguous Parent identity when such workflow is later approved;
- Parent confirmation of a conflicting Student profile value after authentication.

#### `DEPLOYMENT_CONFIG`

- OTP/SMS provider credentials;
- provider project/tenant identifiers;
- secrets/keys;
- service endpoints and environment bindings.

These remain deployment config and never become business policy.

- Status: `IN_PROGRESS`; exact policy values are unresolved.

### F7. Errors, Observability, and Operational Failure

Stable caller-facing outcomes should distinguish at least these concepts without leaking unnecessary account existence detail:

- authentication required;
- challenge delivery unavailable;
- challenge rate limited;
- invalid/expired/exhausted challenge;
- canonical Parent resolution ambiguous;
- no approved canonical Parent/onboarding result;
- no authorized Student relationship;
- session expired/revoked;
- profile conflict requiring authenticated resolution;
- dependency/provider unavailable.

Exact error codes are technical-readiness work.

Operational requirements:

- request/correlation IDs across Piner -> Core -> provider where safe;
- private provider diagnostics with secrets/tokens redacted;
- no raw OTP values in logs;
- avoid unnecessary full phone numbers/child data in operational logs;
- provider timeout/unavailability must not create a member session from unverified state;
- health/readiness should surface a critical auth-provider dependency if OTP becomes required for login.

- Status: `GAP`.

## Founder Review / Decisions Required

Before this proposal can become `APPROVED`, resolve these product/security choices explicitly:

1. **Authentication factor target** — supersede current phone + Student DOB authentication with OTP phone-possession verification, or retain/modify the current factor model?
2. **Birth profile role** — approve child birth month/year as profile completion data rather than an authentication factor, while preserving exact existing data when known?
3. **Session duration** — retain current 30-day absolute non-sliding session, move toward the legacy ~90-day trusted-device target, or choose another bounded policy?
4. **First activation ordering** — if OTP is approved, retain the product sequence that stages birth month/year before OTP but commits nothing canonically until successful Parent authentication + Student authorization?
5. **Unknown verified phone behavior** — no auto-create/merge is proposed; should MVP stop with a support/onboarding state or support a governed self-service intake?

The proposal recommendation from legacy Piner product evidence is OTP + PINO-owned session, birth month/year as profile data, fail-closed ambiguity, and no automatic identity creation/merge. Governance requires explicit Founder approval before this becomes implementation authority.

## Acceptance Criteria

These criteria describe the proposed target and remain non-authoritative until approval:

- Phone alone cannot authorize member data or writes.
- Authentication resolves to one canonical Parent/member principal before private member state is exposed.
- Authenticated Parent can access only currently related Students.
- Client-supplied Student/resource IDs are always validated against the current member session and canonical relationship.
- Shared-phone ambiguity never triggers heuristic Parent selection.
- Member session expiry/revocation is server-enforced and does not freeze stale relationship/entitlement truth.
- Session secrets are not persisted in plaintext.
- If OTP is approved, provider identity/token does not become canonical Parent identity and raw OTP codes are never logged.
- If birth month/year profile staging is approved, pre-auth values do not mutate canonical Student state; conflicts are handled only after Parent authentication + Student authorization.
- Returning users with a valid member session can restore the last still-authorized Student without repeating routine profile questions.
- Unknown/ambiguous identities do not auto-create/merge canonical records without a separate approved flow.
- Public coarse Open Studio exceptions do not become general member authentication.

## Non-goals

- TOS staff/Founder authentication or authorization.
- Membership/Trial entitlement lifecycle.
- Billing/payment identity.
- Social login/password accounts unless separately proposed later.
- General account recovery implementation in this slice.
- Automatically creating/merging canonical Parent/Student records from a verified phone.
- Treating birth data as a fallback secret question under the proposed OTP target.
- Making provider-specific identity canonical.

## Technical Readiness

Not ready for implementation.

Before `READY_FOR_CODEX`:

- Founder decisions above must be incorporated into an approved spec;
- current Identity/Auth source, schema, migration history, and current Parent Auth API must be audited against the approved target;
- any replacement/supersession of current phone+DOB auth must receive a current ADR if it materially changes the accepted identity/auth boundary;
- the member-session schema/token lifecycle, OTP/provider abstraction if applicable, profile-precision model, idempotency/concurrency plan, stable errors, and migration/cutover plan must be specified;
- a current-main handoff must define compatibility/cutover for existing consumers rather than silently breaking current public/member flows;
- automated tests must cover shared phone ambiguity, unauthorized Student IDs, revoked relationship/session, retry/idempotency, profile conflicts, provider failure, and privacy-safe pre-auth responses.

## Related

- GitHub issue #12 — Governance intake: reconcile pre-governance Piner cluster
- `docs/features/intakes/piner-cluster-issue-12-2026-08-18.md`
- `docs/platform-foundations.md`
- `docs/feature-governance.md`
- `docs/founder-delivery-entry-contract.md`
- `docs/features/current/identity-trial.md`
- `docs/adr/0005-identity-foundation.md`
- Legacy evidence: `feat/piner-content-cms:docs/features/approved/piner-authentication.md`
- Legacy evidence: `feat/piner-content-cms:docs/adr/0014-piner-member-authentication-boundary.md`

## Registry update requirement

Registered as `member-authentication` with `PROPOSAL_ONLY` readiness while Founder/security decisions remain open.
