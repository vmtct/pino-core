---
title: BO School Students F2 Foundation Review
feature_id: bo-operational-read-plane
feature_code: PLT-BO
document_type: FOUNDATION_REVIEW
spec_status: APPROVED
implementation_status: IMPLEMENTING
canonical_repo: pino-core
authority: F2-specific Platform Foundations Review
parent_spec: docs/features/approved/bo-operational-read-plane-school-students-f2.md
surfaces: pino-team-os
---

# PLT-BO F2 School Students — Platform Foundations Review

Platform Foundations Review

### F1. Domain Authority and Canonical Identity

COMPLETE. F2 composes existing Student Profile, Guardian Relationship, House Membership, Subscription and Enrollment/Class read projections. Canonical IDs and owning domains remain unchanged; PLT-BO owns only manager presentation/read composition.

### F2. Access Control, Actor Context, and Trust Zone

#### Actors
Authorized private BO staff whose verified Access identity has `team.bo.access` plus the child read permissions required by the existing learner endpoints.

#### Trust Zone and Data Exposure
Private BO only. Student profile, active Subscription/Path, House Membership, Class/Enrollment context, Guardian relationship, and active guardian contact identifiers may be shown only inside the authenticated BO surface. For F2, an active Guardian is exactly the owner-domain predicate `status = ACTIVE AND effective_from <= now AND (effective_until_exclusive IS NULL OR now < effective_until_exclusive)`. F2 must not reinterpret `ENDED` relationships, revive scheduled-ended relationships, or modify Guardian command/lifecycle semantics. Public/TOS surfaces and anonymous clients receive none of this projection.

#### Permissions and Scope
Directory/lifecycle reads preserve server-side `student.profile.view` and `membership.subscription.view` checks. F2 v1 uses the current endpoint authorization contract exactly as implemented: these child read permissions must resolve as effective GLOBAL grants because authorization occurs before a learner resource context is available. F2 does not synthesize resource scope in the browser or widen a scoped grant. PATH/CENTER/RUNNING_CLASS-scoped directory or lifecycle reads are explicitly outside F2 v1 until an owning API exposes canonical resource-context authorization.

#### Context / Ownership Rules
The actor comes only from the verified BO identity. Student identity comes from the canonical route/body contract. F2 cannot substitute another learner, guardian, center, Path or Class context to widen an existing scoped grant.

#### Explicit Deny Cases
Missing/invalid BO identity, inactive/unknown User, missing `team.bo.access`, missing either required effective GLOBAL child read permission, invalid Student ID, direct public/TOS access, forged actor/resource selectors, or unregistered route all deny before protected data is returned. A non-GLOBAL child grant is not sufficient for these F2 v1 endpoints.

### F3. Lifecycle and Time

COMPLETE. F2 is read-only and projects current canonical lifecycle state. Directory keyset traversal is intentionally eventual-consistency and does not claim a historical snapshot.

### F4. Mutation Safety, Idempotency, and Concurrency

NOT_APPLICABLE. Students contains no embedded business write controls. Owner operations are deep-links to independently governed surfaces.

### F5. Audit and Change Provenance

COMPLETE. F2 introduces no domain mutation or new audit event. Existing Access and owner-domain audit behavior remains unchanged.

### F6. Policy, Configuration, and Decision Ownership

`INVARIANT`: private BO boundary, verified identity, child server authorization, read-only Students workspace, canonical owner IDs. `POLICY`: none introduced. `OPERATIONAL_DECISION`: none introduced. `DEPLOYMENT_CONFIG`: unchanged.

### F7. Errors, Observability, and Operational Failure

COMPLETE. Existing structured Core errors and request IDs are preserved. Authorization failures fail closed; partial/failed directory traversal is surfaced as an error and must not be presented as a complete directory.

## Foundation acceptance

- Existing child permissions remain server-enforced and navigation never grants access; F2 v1 requires effective GLOBAL child read grants on the current directory/lifecycle endpoints and does not claim scoped-resource support.
- Guardian contact identifiers appear only in the authenticated BO lifecycle projection.
- Missing child permissions and invalid/cross-resource selectors fail closed.
- No embedded write action, new permission, schema, migration, persistence owner, or public exposure is introduced.
