---
title: Family Program Summary
feature_id: family-program-summary
feature_kind: EXPERIENCE_SLICE
document_type: FEATURE_SPEC
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved cross-app family summary boundary for PINO House learning projections
surfaces: pino-core, toppi, piner
related_adrs: docs/adr/0029-learner-delivery-greenfield-ontology.md, docs/adr/0037-pino-umbrella-canonical-ownership-and-toppi-boundary.md
code_modules: src/modules/family-program-summary
---

# Family Program Summary

## Intent

Allow an authorized external PINO family surface, initially Toppi Parent Portal, to show a compact PINO House learning summary and route the family to Piner without copying PINO learning canonical into the external domain.

The first supported projection is PianoHouse and is derived from canonical `learner-journey` truth.

## Behavior

- A trusted private service caller supplies one canonical PINO `StudentProfileId` obtained from its verified integration mapping.
- Core returns only a bounded learner/family-safe program summary.
- PianoHouse may expose current repertoire title, recognized milestone counts/current milestone, and last-recognized time.
- No global Piano learner Level or fabricated percentage is introduced.
- A missing current supported Journey returns an empty summary rather than invented state.
- The projection is read-only and disposable.
## Domain Rules

1. PINO House remains canonical owner of Piano/Art learning and commercial state.
2. The summary is a projection; it never becomes a second progress, entitlement, Membership, or Journey ledger.
3. External identity is mapping only. Display name, phone, or email matching at read time is forbidden.
4. Only explicitly supported Path adapters may appear. F0 supports PianoHouse only.
5. Family-safe projection omits staff notes, raw Evidence, audit data, auth secrets, operational state and internal definition payloads.
6. A summary card does not grant access to any downstream Piner action.

## UX Implications

Toppi may render a small `Piano House` card only when its authenticated Guardian can access the Toppi learner, a verified PINO identity link exists, and this live projection returns a program. Full detail remains in Piner.

The F0 destination is the Piner surface root. Exact learner-preserving SSO/deep-link handoff is a separate governed authentication/federation slice.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

- Canonical owner: existing Identity, Membership/Catalog/Learning Progress and `learner-journey` contracts in Core.
- This feature owns only the bounded read projection DTO/composition.
- Input identity is canonical `StudentProfileId`; external Toppi learner IDs never become Core IDs.
- Journey is consumed through its application contract, not through cross-module SQL.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors

The initial caller is the Toppi server/BFF over a private Cloudflare service binding.
#### Trust Zone and Data Exposure

This is a private integration read, not a public/member HTTP route. The service binding itself authenticates the calling application boundary. The caller must perform its own current Guardian-to-learner authorization before resolving the verified PINO mapping and calling Core.

Core intentionally exposes only the summary DTO. The private binding does not grant arbitrary Core access.

#### Permissions

No TOS/BO permission applies. This is not staff authorization.

#### Scope

Exactly one canonical PINO Student per call.

#### Context / Ownership Rules

Toppi must resolve the PINO Student from its persisted verified external-identity link only. Caller-supplied browser identifiers cannot directly reach this control plane.

#### UI Visibility

A visible summary card is presentation only and grants no downstream action authority.

#### Server Enforcement

Toppi rechecks its Parent session and Guardian relationship before the service call. Downstream Piner actions independently authenticate/authorize under Piner member contracts.

#### Explicit Deny Cases

Malformed/noncanonical PINO Student ID, inactive/missing Student, public ingress, browser direct access, or use of unverified name/phone/email mapping must fail closed.

### F3. Lifecycle and Time

The summary is evaluated at a Core-generated canonical UTC instant. Only current Journey state appears. Historical completed/stopped progress remains with its owner and is not converted into a current program card.
### F4. Mutation Safety, Idempotency, and Concurrency

Read-only. No business mutation, command receipt, idempotency row, or summary persistence exists. One response must remain coherent for one Student/as-of context.

### F5. Audit and Change Provenance

Ordinary summary reads create no business audit event. Diagnostics may carry request/correlation context but must not log auth/session secrets or private learner payloads.

### F6. Policy, Configuration, and Decision Ownership

#### `INVARIANT`

- projection only; owner canonicals remain unchanged;
- verified identity mapping only;
- PianoHouse-first explicit adapter support;
- no global cross-Path learner level;
- no public Core ingress.

#### `POLICY`

None in F0.

#### `OPERATIONAL_DECISION`

None.

#### `DEPLOYMENT_CONFIG`

Service-binding names and the Piner destination base URL are deployment/presentation configuration, not learning policy.

### F7. Errors, Observability, and Operational Failure

Stable outcomes distinguish invalid Student identity, missing/inactive Student, empty supported Journey, and dependency/invariant failure. The external caller may degrade by hiding this noncritical card, but must never fabricate PINO state.

## Acceptance Criteria

- PianoHouse active Journey returns a bounded family-safe summary from canonical Journey data.
- No active supported Journey returns an empty program list.
- No global Piano Level or frontend-inferred progress percentage exists.
- Summary contains no staff notes, raw Evidence, audit payloads, auth/session material, or sibling data.
- No new persistence or migration is introduced.
- Only a private service entrypoint exposes the projection.
- Toppi consumption requires its authenticated Guardian relationship plus verified identity mapping.

## Non-goals

- Piner SSO or no-second-login handoff.
- Signed learner-context navigation tokens.
- Art/Little Piner adapters before their canonical Journey adapters exist.
- Any PINO learning mutation from Toppi.
- Public Core API exposure.

## Technical Readiness

`LOCAL_INTEGRATED`. Full local repository verification passes; production binding/deployment and independent pre-main review remain separate gates. Current Core main already provides canonical Student identity plus PianoHouse-first `learner-journey` member-safe projection and typed owner-module dependencies. No schema change is required.

## Related

- `learner-journey.md`
- `piner-member-experience.md`
- `piner-home-scene.md`
- `../../canonical-ownership-v1.md`

## Registry update requirement

Register `family-program-summary` and keep implementation/release status synchronized with validation evidence.