---
title: Member Authentication and Student Context
feature_id: member-authentication
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: NOT_STARTED
foundation_review_status: COMPLETE
readiness_status: APPROVED_NOT_HANDOFF_READY
canonical_repo: pino-core
authority: Founder-approved future member authentication and Student-context contract
surfaces: piner, pino-core, pino-web
related_adrs: docs/adr/0019-pino-member-authentication-boundary.md
code_modules:
---

# Member Authentication and Student Context

## Intent

Define the canonical future member-authentication boundary for Parents using Piner/member surfaces: OTP authentication, PINO-owned member session, Parent→Student authorization, one active Student context at a time, and first-activation birth-profile completion.

This specification is Founder-approved future behavior. It supersedes the pre-Governance Piner proposal on these decisions while preserving current runtime as current-state evidence until an explicit governed implementation/cutover occurs.

Current reconstructed Core behavior still uses phone + related Student DOB and a 30-day session. That is not the approved future target and must not be mistaken for this feature's implementation status.

## Approved experience

### First activation

Approved conceptual flow:

`phone -> stage child birth month/year -> OTP verification -> canonical Parent resolution -> PINO member session -> restore/select authorized Student -> commit authorized birth-profile confirmation -> Piner`

Rules:

- asking birth month/year before OTP is a product-sequencing choice, not authentication;
- staged profile input is private temporary state only;
- no canonical Student profile write occurs before successful OTP verification, canonical Parent resolution, and authorization of the target Student;
- the pre-auth flow must not disclose whether PINO already has matching private Student/profile data, except for the separately approved coarse Public Open Studio routing decision described below.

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
- Phone must not expose Student names, Journey, Thành quả, membership/payment history, booking details, or other private account information before authentication, except for the separately governed intentionally coarse Public Open Studio routing exception.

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

Public Open Studio is a separately governed acquisition trust zone under `public-open-studio-acquisition`.

Approved exception:

- a new lead may submit an eligible commercial-site Open Studio registration using phone only;
- that phone-only submission is acquisition/contact intake, not Member Authentication;
- the public routing boundary may return only a coarse next action such as `PUBLIC_LEAD` or `PINER_AUTH`;
- `PINER_AUTH` may tell the family that PINO Space authentication is required, but it must not expose Parent/Student identity, count, Membership state, Booking history, entitlement details, or other private member data;
- the coarse routing decision does not issue a member session and does not authorize a Student/resource;
- an existing PINO Space/member context must complete OTP -> PINO member session -> current Parent→Student authorization before member Booking/private reads;
- public lead quota may use phone-level acquisition history, but authenticated member entitlement remains canonical Student-based Core policy;
- manual Zalo/contact verification belongs to the public lead workflow and never substitutes for a PINO member session.

This exception is intentionally narrow and must never be generalized into other Piner/member flows.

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
13. Public phone-only Open Studio acquisition may route or create a pre-canonical Registration only under `public-open-studio-acquisition`; it never authorizes private member state.

## UX Implications

- First activation stays compact: phone, child month/year staging, OTP, then authenticated Student resolution.
- Returning trusted sessions enter Piner directly when the last Student remains authorized.
- Routine re-authentication asks phone + OTP only; birth data does not repeat as a credential.
- Multiple Students are displayed only after Parent authentication and canonical Parent resolution.
- The active Student is always visually clear.
- Ambiguous/unknown verified-phone states use calm recovery/onboarding language without leaking whether other family accounts exist.
- Error copy may distinguish delivery/rate-limit/invalid challenge/session expiry after the server maps them to privacy-safe outcomes.
- Commercial Open Studio may redirect an existing PINO Space context into OTP authentication using only the approved coarse route decision.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Canonical owner: `pino-core` Identity/Auth capability.
- Canonical identities: existing Parent, Student, Parent↔Student relationship/guardianship plus PINO member-session security state.
- A Birth Profile representation may be added/refined only as needed to preserve month/year/full-date precision and provenance.
- External references: normalized phone, OTP-provider challenge/subject, device/browser hints, active-Student preference.
- Cross-module consumers such as Membership, Booking, Journey, Collection, Practice, and Explore receive authenticated Parent + authorized Student context through explicit contracts; they do not query Identity persistence directly.
- Current phone+DOB auth remains implementation evidence until cutover; ADR 0019 governs the future target.
- Public Open Studio acquisition remains a separate pre-auth trust zone and does not weaken canonical member identity.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

- unauthenticated Parent/lead before OTP/member-session establishment;
- authenticated Parent/member principal;
- learner using the selected Student context under the Parent session;
- OTP provider/system integration.

#### Trust zones

- public/pre-auth: minimal challenge/profile-staging data plus the explicitly approved Public Open Studio coarse routing/acquisition lane;
- authenticated member: only authorized Parent/Student state;
- private integration: provider credentials/challenge diagnostics.

#### Authorization model

Member authorization is relationship/ownership-based and owning-domain-rule-based, not TOS role permission.

Every protected member read/write performs server-side session validation and Student/resource ownership validation.

Explicit deny cases include:

- missing, invalid, revoked, or expired member session;
- phone supplied but OTP not verified for a protected member operation;
- verified phone with zero approved Parent resolution;
- verified phone with ambiguous Parent resolution;
- requested Student not currently related to authenticated Parent;
- stale relationship removed after session creation;
- pre-auth profile write attempt;
- raw provider token used directly as member-resource authorization;
- public `PUBLIC_LEAD | PINER_AUTH` routing result used as authorization for private data/action.

### F3. Lifecycle and Time

Approved conceptual lifecycles:

- OTP challenge: issued -> verified | expired | exhausted/cancelled;
- member session: active -> expired | revoked;
- staged birth input: staged -> committed after authenticated Student authorization | discarded;
- Birth Profile: current canonical profile with explicit confirmed-change provenance.

Approved member-session TTL is 90 absolute days.

OTP challenge TTL, resend cooldown, attempt window, abuse thresholds, token rotation, and profile-conflict resolution timing are technical/security readiness details. They may be stricter than the product target but must not silently convert birth data back into an authenticator or introduce a conflicting member lifecycle.

Public acquisition quota/week/seat-hold timing remains owned by `public-open-studio-acquisition` and the Registration/Session capabilities rather than Member Authentication.

### F4. Mutation Safety, Idempotency, and Concurrency

Required invariants:

- OTP send/verify retries cannot create duplicate canonical sessions/effects incorrectly;
- member-session exchange is retry-safe;
- shared-phone resolution never uses first-match/race behavior;
- profile confirmation/update detects stale/conflicting canonical data rather than silently overwriting it;
- relationship authorization is revalidated for protected operations;
- identity auto-create/merge is not an error-recovery shortcut;
- public coarse routing never mutates member identity/session state merely to classify the next action.

Technical readiness must define D1/write boundaries, challenge/session command idempotency, profile conflict strategy, provider retry semantics, and abuse protections before `READY_FOR_CODEX`.

### F5. Audit and Change Provenance

Material provenance must cover at least:

- member-session revocation and security-sensitive session administration;
- explicit ambiguous-identity recovery/resolution when such workflow exists;
- Student Birth Profile confirmation/change with authenticated actor and prior/new precision/value context as appropriate;
- security-abuse/rate-limit events where operationally useful.

Routine successful login or public coarse route lookup may use privacy-safe security telemetry instead of creating a business audit event for every request.

Audit/logging must never store raw OTP codes, provider bearer tokens, member-session secrets, or unnecessary full phone/child data.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- OTP is the approved member authentication factor;
- phone is not a member credential;
- member session is PINO-owned and revocable;
- protected member reads/writes derive Parent/Student authorization server-side;
- public Open Studio phone-only acquisition is a separately governed pre-auth exception and exposes only coarse routing/public intake state.

#### POLICY

- member-session product target = 90 absolute days;
- public acquisition quota is not owned here.

#### OPERATIONAL_DECISION

- ambiguous/unknown identity recovery requires an explicit trusted workflow; do not guess or auto-link.

#### DEPLOYMENT_CONFIG

- OTP provider selection, credentials, delivery configuration and service bindings are deployment/integration configuration, not canonical Parent identity.

### F7. Errors, Observability, and Operational Failure

Stable failure concepts must distinguish at least:

- authentication required;
- invalid/expired/exhausted OTP challenge;
- ambiguous Parent resolution;
- unknown verified phone / onboarding required;
- member session expired/revoked;
- unauthorized Student/resource;
- stale relationship;
- profile conflict;
- dependency/provider unavailable;
- rate/abuse limit.

Public Open Studio routing errors remain privacy-safe and must not reveal why a phone mapped to an internal member context.

## Acceptance Criteria

- Phone alone never exposes private member/Student state.
- OTP verifies phone possession and successful login issues a PINO-owned member session only after safe Parent resolution.
- Shared-phone ambiguity fails closed without heuristic Student/Parent disclosure.
- Unknown verified phones do not auto-create canonical identity.
- Returning trusted sessions can restore the last still-authorized Student.
- Every learner-specific protected action revalidates current Parent→Student/resource authorization server-side.
- Member session product target is 90 absolute days and revocable.
- Birth month/year is profile data, not a recurring login factor.
- Pre-auth birth input cannot write canonical profile state.
- Public Open Studio may use phone-only acquisition and coarse `PUBLIC_LEAD | PINER_AUTH` routing without treating phone as member authentication.
- Existing PINO Space contexts still require OTP/member-session authorization before member Booking/private reads.

## Non-goals

- Pricing, checkout, invoice, payment, refund, or billing architecture.
- Membership lifecycle provenance.
- Physical Session access/Booking rules.
- public Open Studio acquisition quota/capacity implementation details beyond the authentication boundary;
- Journey progression or Assessment semantics.
- Collection curation/representation gating.
- UI copy/CMS storage.

## Technical Readiness

Approved behavior is implemented only through the subordinate runtime handoff when its governance readiness is consistent with this parent spec.

Technical readiness must map this contract onto current Core Parent/Student/guardian/session persistence and define:

- OTP provider-neutral challenge/session persistence;
- safe Parent resolution and ambiguity handling;
- PINO member-session issuance/revocation/expiry;
- Parent→Student authorization read contract;
- Birth Profile precision/provenance handling;
- D1 uniqueness/idempotency/concurrency rules;
- audit/security telemetry;
- production provider/release prerequisites;
- pino-web/Piner cutover sequencing;
- compatibility and retirement of current phone+DOB/member routes;
- integration boundary with `public-open-studio-acquisition` coarse routing without leaking private state.

Do not reuse legacy Piner/member phone-only runtime or Notion authorization shortcuts as canonical auth.

## Related

- `public-open-studio-acquisition.md`
- `membership-continuity.md`
- `member-session-access.md`
- `../../adr/0019-pino-member-authentication-boundary.md`
